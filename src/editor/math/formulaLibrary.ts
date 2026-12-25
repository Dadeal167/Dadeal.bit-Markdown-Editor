import { useCallback, useEffect, useRef, useState } from 'react'
import katex from 'katex'
import { invalidateGlobalMacroCache, setGlobalMacroProvider, type MathMacros } from './documentMacros'

const STORAGE_KEY = 'dadealbit.editor.formulaLibrary'
export const FAVORITE_FORMULA_LIMIT = 48
export const RECENT_FORMULA_LIMIT = 10
export const GLOBAL_MACRO_LIMIT = 36

export interface PersonalMacro {
  /** e.g. "\\R" or "\\dd" */
  name: string
  /** e.g. "\\mathbb{R}" or "\\left\\|#1\\right\\|" */
  expansion: string
  /** Optional short label */
  note?: string
}

export const PRESET_PERSONAL_MACROS: readonly PersonalMacro[] = [
  { name: '\\R', expansion: '\\mathbb{R}', note: '实数集' },
  { name: '\\N', expansion: '\\mathbb{N}', note: '自然数集' },
  { name: '\\Z', expansion: '\\mathbb{Z}', note: '整数集' },
  { name: '\\C', expansion: '\\mathbb{C}', note: '复数集' },
  { name: '\\E', expansion: '\\mathbb{E}', note: '期望' },
  { name: '\\dd', expansion: '\\mathrm{d}', note: '微分算子 d' },
  { name: '\\norm', expansion: '\\left\\|#1\\right\\|', note: '范数' },
  { name: '\\inner', expansion: '\\left\\langle #1, #2 \\right\\rangle', note: '内积' },
]

export type FormulaLibrary = {
  favorites: string[]
  recent: string[]
  aliases: Record<string, string>
  macros: PersonalMacro[]
}

const empty: FormulaLibrary = { favorites: [], recent: [], aliases: {}, macros: [] }

export const MACRO_NAME_RE = /^\\[A-Za-z]{1,24}$/

export function normalizeMacroName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return trimmed.startsWith('\\') ? trimmed : `\\${trimmed}`
}

export function validatePersonalMacro(name: string, expansion: string): string | null {
  const cleanName = normalizeMacroName(name)
  const cleanExp = expansion.trim()
  if (!MACRO_NAME_RE.test(cleanName)) return '宏名称需为反斜杠加英文字母，例如 \\R 或 \\dd。'
  if (!cleanExp || cleanExp.length > 240) return '展开式不能为空，且长度不超过 240 字符。'
  if (cleanExp.includes(cleanName)) return '展开式不能递归引用自身。'
  const argMatches = [...cleanExp.matchAll(/#([1-9])/g)].map((m) => Number(m[1]))
  const argCount = argMatches.length ? Math.max(...argMatches) : 0
  const testCall = cleanName + Array.from({ length: argCount }, (_, i) => `{x_${i + 1}}`).join('')
  try {
    katex.renderToString(testCall, {
      macros: { [cleanName]: cleanExp },
      throwOnError: true,
      trust: false,
      strict: false,
    })
    return null
  } catch (err) {
    return err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '').slice(0, 140) : '宏定义语法有误。'
  }
}

function readMacrosList(raw: unknown): PersonalMacro[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PersonalMacro[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? normalizeMacroName(rec.name) : ''
    const expansion = typeof rec.expansion === 'string' ? rec.expansion.trim() : ''
    if (!MACRO_NAME_RE.test(name) || !expansion || seen.has(name)) continue
    seen.add(name)
    out.push({
      name,
      expansion: expansion.slice(0, 240),
      note: typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim().slice(0, 32) : undefined,
    })
    if (out.length >= GLOBAL_MACRO_LIMIT) break
  }
  return out
}

function readAliases(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 48)
  }
  return out
}

export function readLibrary(): FormulaLibrary {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    const read = (entries: unknown, limit: number) => Array.isArray(entries)
      ? [...new Set(entries.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())))].slice(0, limit)
      : []
    return {
      favorites: read(stored?.favorites, FAVORITE_FORMULA_LIMIT),
      recent: read(stored?.recent, RECENT_FORMULA_LIMIT),
      aliases: readAliases(stored?.aliases),
      macros: readMacrosList(stored?.macros),
    }
  } catch {
    return empty
  }
}

export function compilePersonalMacros(list: readonly PersonalMacro[]): MathMacros {
  if (!list.length) return Object.freeze({})
  const map: Record<string, string> = {}
  for (const item of list) {
    if (MACRO_NAME_RE.test(item.name) && item.expansion.trim()) {
      map[item.name] = item.expansion.trim()
    }
  }
  return Object.keys(map).length ? Object.freeze(map) : Object.freeze({})
}

export function readGlobalPersonalMacros(): MathMacros {
  return compilePersonalMacros(readLibrary().macros)
}

export function personalMacrosToCodeBlock(list: readonly PersonalMacro[]): string {
  return list
    .map((m) => {
      const argMatches = [...m.expansion.matchAll(/#([1-9])/g)].map((x) => Number(x[1]))
      const n = argMatches.length ? Math.max(...argMatches) : 0
      return n > 0 ? `\\newcommand{${m.name}}[${n}]{${m.expansion}}` : `\\newcommand{${m.name}}{${m.expansion}}`
    })
    .join('\n')
}

// Register personal cross-document macros as the base layer for documentMacros()
setGlobalMacroProvider(readGlobalPersonalMacros)

export function useFormulaLibrary() {
  const [library, setLibrary] = useState(readLibrary)
  const current = useRef(library)
  const sessionOnly = useRef(false)

  const publish = useCallback((next: FormulaLibrary) => {
    current.current = next
    invalidateGlobalMacroCache()
    setLibrary(next)
  }, [])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === STORAGE_KEY || event.key === null) && !sessionOnly.current) {
        publish(readLibrary())
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [publish])

  const updateLibrary = (change: (latest: FormulaLibrary) => FormulaLibrary) => {
    const commit = () => {
      if (!sessionOnly.current) {
        const next = change(readLibrary())
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
          publish(next)
          return
        } catch {
          sessionOnly.current = true
        }
      }
      publish(change(current.current))
    }

    // Tabs share the same key. Serialize read–modify–write when Web Locks is available.
    if (navigator.locks) void navigator.locks.request(STORAGE_KEY, commit).catch(commit)
    else commit()
  }

  return { library, updateLibrary }
}
