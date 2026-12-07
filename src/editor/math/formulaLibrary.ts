import { useCallback, useEffect, useRef, useState } from 'react'

const STORAGE_KEY = 'dadealbit.editor.formulaLibrary'
export const FAVORITE_FORMULA_LIMIT = 24
export const RECENT_FORMULA_LIMIT = 8

type FormulaLibrary = { favorites: string[]; recent: string[] }
const empty: FormulaLibrary = { favorites: [], recent: [] }

function readLibrary(): FormulaLibrary {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    const read = (entries: unknown, limit: number) => Array.isArray(entries)
      ? [...new Set(entries.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())))].slice(0, limit)
      : []
    return { favorites: read(stored?.favorites, FAVORITE_FORMULA_LIMIT), recent: read(stored?.recent, RECENT_FORMULA_LIMIT) }
  } catch {
    return empty
  }
}

export function useFormulaLibrary() {
  const [library, setLibrary] = useState(readLibrary)
  const current = useRef(library)
  const sessionOnly = useRef(false)

  const publish = useCallback((next: FormulaLibrary) => {
    current.current = next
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
