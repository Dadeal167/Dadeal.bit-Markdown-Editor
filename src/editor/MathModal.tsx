import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { friendlyMathHint } from './editorActions'
import { renderKatex } from './tiptap/MathNode'
import { FORMULA_TEMPLATES, SYMBOL_CATEGORIES } from './math/symbolData'
import SymbolPicker from './math/SymbolPicker'
import { repairLatex, rendersOk } from './math/latexRepair'
import { EMPTY_MACROS, type MathMacros } from './math/documentMacros'
import { expandDocumentMacros } from './math/expandDocumentMacros'
import {
  compilePersonalMacros,
  FAVORITE_FORMULA_LIMIT,
  GLOBAL_MACRO_LIMIT,
  normalizeMacroName,
  PRESET_PERSONAL_MACROS,
  RECENT_FORMULA_LIMIT,
  useFormulaLibrary,
  validatePersonalMacro,
} from './math/formulaLibrary'
import { commandStart, suggestFor, type LatexSuggestion } from './math/latexSuggest'
import { applyLatexBracketKey } from './math/latexBrackets'
import { spokenFormula } from './math/spokenFormula'
import FormulaOcrModal from './math/FormulaOcrModal'
import { useEscapeClose } from './useEscapeClose'

/* ============ 功能行的数据（颜色 / 字体 / 字号 / 环境） ============ */

const COLORS: { label: string; latex: string; css: string }[] = [
  { label: '蓝色 Blue', latex: 'blue', css: '#1a73e8' },
  { label: '棕色 Brown', latex: 'brown', css: '#8b4513' },
  { label: '灰色 Gray', latex: 'gray', css: '#808080' },
  { label: '绿色 Green', latex: 'green', css: '#188038' },
  { label: '橙色 Orange', latex: 'orange', css: '#e8710a' },
  { label: '桃色 Peach', latex: '#ffcc99', css: '#ffcc99' },
  { label: '紫色 Purple', latex: 'purple', css: '#9334e6' },
  { label: '红色 Red', latex: 'red', css: '#d93025' },
  { label: '黄褐色 Tan', latex: 'tan', css: '#d2b48c' },
  { label: '紫罗兰 Violet', latex: 'violet', css: '#7b1fa2' },
  { label: '黄色 Yellow', latex: 'yellow', css: '#f9ab00' },
]

function portableFormula(latex: string, display: boolean, macros: MathMacros): string {
  if (!latex) return ''
  const expanded = expandDocumentMacros(latex, macros)
  return !expanded.unresolved && rendersOk(expanded.latex, display) ? expanded.latex : ''
}

/** 字体：都映射到 KaTeX 支持的命令（已实测） */
const FONTS: { label: string; sample: string; open: string }[] = [
  { label: '常规 Roman', sample: '\\mathrm{ABC}', open: '\\mathrm{' },
  { label: '加粗 Boldface', sample: '\\mathbf{ABC}', open: '\\mathbf{' },
  { label: '斜体 Italics', sample: '\\mathit{ABC}', open: '\\mathit{' },
  { label: '下划线 Underline', sample: '\\underline{ABC}', open: '\\underline{' },
  { label: '无衬线体 Sansserif', sample: '\\mathsf{ABC}', open: '\\mathsf{' },
  { label: '黑板报体 Blackboard', sample: '\\mathbb{ABC}', open: '\\mathbb{' },
  { label: '手写体 Calligraphy', sample: '\\mathcal{ABC}', open: '\\mathcal{' },
  { label: '德文尖角体 Fraktur', sample: '\\mathfrak{ABC}', open: '\\mathfrak{' },
]

const SIZES: { label: string; open: string }[] = [
  { label: '微小 tiny', open: '\\tiny{' },
  { label: '超小 scriptsize', open: '\\scriptsize{' },
  { label: '小 small', open: '\\small{' },
  { label: '正常 normal', open: '\\normalsize{' },
  { label: '大 large', open: '\\large{' },
  { label: '超大 Large', open: '\\Large{' },
  { label: '特大 LARGE', open: '\\LARGE{' },
  { label: '巨大 huge', open: '\\huge{' },
  { label: '巨无霸 Huge', open: '\\Huge{' },
]

/** 环境：eqnarray / align / split 这些 KaTeX 不支持，统一映射到 aligned（已实测） */
const ENVIRONMENTS: { label: string; env: string | null; note?: string }[] = [
  { label: '无环境 none', env: null },
  { label: '对齐 aligned', env: 'aligned' },
  { label: '居中多行 gathered', env: 'gathered' },
  { label: '分段 cases', env: 'cases' },
  { label: '数组 array', env: 'array' },
  { label: '矩阵 matrix', env: 'matrix' },
  { label: '圆括号矩阵 pmatrix', env: 'pmatrix' },
  { label: '方括号矩阵 bmatrix', env: 'bmatrix' },
  { label: '行列式 vmatrix', env: 'vmatrix' },
  { label: '花括号矩阵 Bmatrix', env: 'Bmatrix' },
  { label: '小矩阵 smallmatrix', env: 'smallmatrix' },
  { label: 'align 环境（用 aligned 代替）', env: 'aligned', note: 'KaTeX 不支持 align，已用 aligned 代替' },
  { label: 'eqnarray 环境（用 aligned 代替）', env: 'aligned', note: 'KaTeX 不支持 eqnarray，已用 aligned 代替' },
  { label: 'split 环境（用 aligned 代替）', env: 'aligned', note: 'KaTeX 不支持 split，已用 aligned 代替' },
]

type Dropdown = 'color' | 'font' | 'size' | 'env' | null

interface Props {
  open: boolean
  initialLatex: string
  initialCaret?: number
  initialDisplay: boolean
  startWithOcr?: boolean
  macros?: MathMacros
  onClose(): void
  onConfirm(latex: string, display: boolean): void
  onPlot?(latex: string, display: boolean, caret?: number): void
}

export default function MathModal({ open, initialLatex, initialCaret, initialDisplay, startWithOcr, macros = EMPTY_MACROS, onClose, onConfirm, onPlot }: Props) {
  const [display, setDisplay] = useState(initialDisplay)
  const [tex, setTex] = useState(initialLatex)
  const [openCat, setOpenCat] = useState<string | null>(null)
  const [dropdown, setDropdown] = useState<Dropdown>(null)
  const [inputFontSize, setInputFontSize] = useState(16)
  const [lastColor, setLastColor] = useState('#d93025')
  const [fullscreen, setFullscreen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [libraryTab, setLibraryTab] = useState<'favorites' | 'macros'>('favorites')
  const [favQuery, setFavQuery] = useState('')
  const [favAlias, setFavAlias] = useState('')
  const [macroName, setMacroName] = useState('')
  const [macroExp, setMacroExp] = useState('')
  const [macroNote, setMacroNote] = useState('')
  const [macroErr, setMacroErr] = useState('')
  const [ocrOpen, setOcrOpen] = useState(false)
  const [ocrSeedImage, setOcrSeedImage] = useState<Blob | null>(null)
  useEscapeClose(open && !ocrOpen, onClose)
  const { library, updateLibrary } = useFormulaLibrary()
  const effectiveMacros = useMemo<MathMacros>(() => {
    const personal = compilePersonalMacros(library.macros)
    if (!Object.keys(personal).length) return macros
    if (macros === EMPTY_MACROS) return personal
    return { ...personal, ...macros }
  }, [library.macros, macros])
  const taRef = useRef<HTMLTextAreaElement>(null)

  /* ---------- TeX 命令自动补全 ---------- */
  const [caret, setCaret] = useState(0)
  const [acIndex, setAcIndex] = useState(0)
  const [acDismissed, setAcDismissed] = useState(false)
  const [hasOpened, setHasOpened] = useState(open)
  useEffect(() => {
    if (open && !hasOpened) setHasOpened(true)
  }, [open, hasOpened])
  const spoken = useMemo(() => spokenFormula(tex), [tex])
  const applySpoken = () => {
    if (!spoken) return
    setTex(spoken)
    setCaret(spoken.length)
    setAcDismissed(true)
    requestAnimationFrame(() => {
      taRef.current?.focus()
      taRef.current?.setSelectionRange(spoken.length, spoken.length)
    })
  }
  const suggestions = useMemo(() => {
    if (acDismissed) return []
    const base = suggestFor(tex, caret)
    const start = commandStart(tex, caret)
    if (start < 0 || !library.macros.length) return base
    const typed = tex.slice(start, caret).toLowerCase()
    const custom: LatexSuggestion[] = library.macros
      .filter((m) => m.name.toLowerCase().startsWith(typed))
      .map((m) => ({
        cmd: m.name.replace(/^\\/, ''),
        latex: m.expansion.includes('#1') ? `${m.name}{}` : m.name,
        label: m.note ? `个人宏 · ${m.note}` : `个人宏 → ${m.expansion}`,
        face: m.expansion.includes('#1') ? m.name : m.expansion,
      }))
    const seen = new Set(custom.map((c) => c.latex))
    return [...custom, ...base.filter((b) => !seen.has(b.latex))].slice(0, 8)
  }, [tex, caret, acDismissed, library.macros])

  /** 候选列表变短时把选中项拉回范围内（点符号按钮会改 tex，列表跟着变短） */
  useEffect(() => {
    if (acIndex >= suggestions.length && acIndex !== 0) setAcIndex(0)
  }, [suggestions.length, acIndex])

  const acceptSuggestion = useCallback(
    (s: LatexSuggestion) => {
      const start = commandStart(tex, caret)
      if (start < 0) return
      const next = tex.slice(0, start) + s.latex + tex.slice(caret)
      // 有空的 {} 就把光标放进去，没有就停在末尾
      const brace = s.latex.indexOf('{}')
      const pos = brace >= 0 ? start + brace + 1 : start + s.latex.length
      setTex(next)
      setAcDismissed(true)
      setAcIndex(0)
      setCaret(pos)
      requestAnimationFrame(() => {
        const ta = taRef.current
        ta?.focus()
        ta?.setSelectionRange(pos, pos)
      })
    },
    [tex, caret],
  )

  /** 所有符号按钮的图形在首次打开弹窗时再一次性渲染，避免阻塞应用冷启动 */
  const faces = useMemo(() => {
    const map = new Map<string, string>()
    if (!hasOpened) return map
    for (const cat of SYMBOL_CATEGORIES) {
      for (const sec of cat.sections) {
        for (const item of sec.items) {
          if (!map.has(item.face)) map.set(item.face, renderKatex(item.face, false))
        }
      }
    }
    return map
  }, [hasOpened])

  /** 功能行下拉里的小示例图形（同上，首次打开时惰性生成） */
  const optionFaces = useMemo(() => {
    const map = new Map<string, string>()
    if (!hasOpened) return map
    for (const f of FONTS) map.set(f.sample, renderKatex(f.sample, false))
    for (const s of SIZES) map.set(s.open, renderKatex(`${s.open}abc}`, false))
    for (const e of ENVIRONMENTS) {
      if (!e.env) continue
      map.set(
        e.env,
        renderKatex(
          e.env === 'cases'
            ? '\\begin{cases}x,&a>0\\end{cases}'
            : e.env === 'array'
              ? '\\begin{array}{cc}a&b\\end{array}'
              : e.env.includes('matrix')
                ? `\\begin{${e.env}}a&b\\\\c&d\\end{${e.env}}`
                : `\\begin{${e.env}}a=b\\end{${e.env}}`,
          false,
        ),
      )
    }
    return map
  }, [hasOpened])

  /* ---------- 每次打开重置状态并聚焦输入框 ---------- */
  useLayoutEffect(() => {
    if (!open) return
    setTex(initialLatex)
    setDisplay(initialDisplay)
    setOpenCat(null)
    setDropdown(null)
    setFullscreen(false)
    setLibraryOpen(false)
    setOcrOpen(Boolean(startWithOcr))
    setOcrSeedImage(null)
    const position = initialCaret ?? initialLatex.length
    setCaret(position)
    setAcIndex(0)
    setAcDismissed(true)
    if (initialCaret !== undefined || startWithOcr) return
    const frame = requestAnimationFrame(() => {
      const ta = taRef.current
      if (!ta || ta.closest('[role="dialog"]')?.contains(document.activeElement)) return
      ta.focus()
      ta.setSelectionRange(position, position)
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const templateFocused = useRef(false)
  useLayoutEffect(() => {
    if (!open) templateFocused.current = false
    const input = taRef.current
    if (!open || initialCaret === undefined || tex !== initialLatex || !input || templateFocused.current) return
    templateFocused.current = true
    input.focus({ preventScroll: true })
    input.setSelectionRange(initialCaret, initialCaret)
  }, [open, initialLatex, initialCaret, tex])

  const update = useCallback((next: string) => {
    setTex(next)
  }, [])

  /** 在光标处插入（textarea 的选区会被替换） */
  const insertLatex = useCallback(
    (latex: string) => {
      const ta = taRef.current
      const start = ta?.selectionStart ?? tex.length
      const end = ta?.selectionEnd ?? tex.length
      const next = tex.slice(0, start) + latex + tex.slice(end)
      update(next)
      const brace = latex.indexOf('{}')
      const pos = brace >= 0 ? start + brace + 1 : start + latex.length
      setCaret(pos)
      setAcDismissed(true)
      requestAnimationFrame(() => {
        ta?.focus()
        ta?.setSelectionRange(pos, pos)
      })
    },
    [tex, update],
  )

  /** 用 open…close 包住选区；没选中就包住整条公式（与 latexLive 一致），空输入框则把光标放进空壳里 */
  const wrapSelection = useCallback(
    (open: string, close = '}') => {
      const ta = taRef.current
      const start = ta?.selectionStart ?? 0
      const end = ta?.selectionEnd ?? tex.length
      const selected = tex.slice(start, end)

      if (selected) {
        const next = tex.slice(0, start) + open + selected + close + tex.slice(end)
        update(next)
        requestAnimationFrame(() => {
          ta?.focus()
          const pos = start + open.length + selected.length
          ta?.setSelectionRange(pos, pos)
        })
        return
      }

      if (!tex.trim()) {
        const next = `${open}${close}`
        update(next)
        requestAnimationFrame(() => {
          ta?.focus()
          ta?.setSelectionRange(open.length, open.length)
        })
        return
      }

      const next = `${open}${tex}${close}`
      update(next)
      requestAnimationFrame(() => {
        ta?.focus()
        ta?.setSelectionRange(next.length, next.length)
      })
    },
    [tex, update],
  )

  /** 环境：整体套壳 / 去壳 */
  const applyEnvironment = useCallback(
    (env: string | null) => {
      const stripped = tex
        .replace(/^\s*\\begin\{[a-zA-Z*]+\}(\[[^\]]*\])?/, '')
        .replace(/\\end\{[a-zA-Z*]+\}\s*$/, '')
      update(env ? `\\begin{${env}}${stripped}\\end{${env}}` : stripped)
      requestAnimationFrame(() => taRef.current?.focus())
    },
    [tex, update],
  )

  const formula = spoken ?? tex
  const repaired = useMemo(() => open ? repairLatex(formula, display, effectiveMacros) : formula, [open, formula, display, effectiveMacros])
  const hasRepair = repaired !== formula
  const resolvedLatex = repaired.trim()
  const favoriteLatex = open && libraryOpen ? portableFormula(resolvedLatex, display, effectiveMacros) : ''
  const matchesFavorite = (latex: string) => latex === resolvedLatex || latex === favoriteLatex
  const isFavorite = library.favorites.some(matchesFavorite)
  const favoritesFull = !isFavorite && library.favorites.length >= FAVORITE_FORMULA_LIMIT
  const changeFavorite = () => {
    updateLibrary((latest) => {
      if (isFavorite) {
        const nextAliases = { ...latest.aliases }
        for (const k of latest.favorites) {
          if (matchesFavorite(k)) delete nextAliases[k]
        }
        return { ...latest, favorites: latest.favorites.filter((latex) => !matchesFavorite(latex)), aliases: nextAliases }
      }
      if (!favoriteLatex || latest.favorites.some(matchesFavorite) || latest.favorites.length >= FAVORITE_FORMULA_LIMIT) return latest
      const nextAliases = favAlias.trim() ? { ...latest.aliases, [favoriteLatex]: favAlias.trim().slice(0, 48) } : latest.aliases
      return { ...latest, favorites: [favoriteLatex, ...latest.favorites], aliases: nextAliases }
    })
    if (!isFavorite) setFavAlias('')
  }
  const addPersonalMacro = () => {
    const cleanName = normalizeMacroName(macroName)
    const cleanExp = macroExp.trim()
    const err = validatePersonalMacro(cleanName, cleanExp)
    if (err) {
      setMacroErr(err)
      return
    }
    setMacroErr('')
    updateLibrary((latest) => {
      const rest = latest.macros.filter((m) => m.name !== cleanName)
      const next = [{ name: cleanName, expansion: cleanExp, note: macroNote.trim() || undefined }, ...rest].slice(0, GLOBAL_MACRO_LIMIT)
      return { ...latest, macros: next }
    })
    setMacroName('')
    setMacroExp('')
    setMacroNote('')
  }
  const removePersonalMacro = (name: string) => {
    updateLibrary((latest) => ({ ...latest, macros: latest.macros.filter((m) => m.name !== name) }))
  }
  const loadPresetMacros = () => {
    setMacroErr('')
    updateLibrary((latest) => {
      const existing = new Set(latest.macros.map((m) => m.name))
      const added = PRESET_PERSONAL_MACROS.filter((p) => !existing.has(p.name))
      return { ...latest, macros: [...latest.macros, ...added].slice(0, GLOBAL_MACRO_LIMIT) }
    })
  }
  const filteredFavorites = useMemo(() => {
    const q = favQuery.trim().toLowerCase()
    if (!q) return library.favorites
    return library.favorites.filter((latex) => {
      const alias = (library.aliases[latex] || '').toLowerCase()
      return latex.toLowerCase().includes(q) || alias.includes(q)
    })
  }, [library.favorites, library.aliases, favQuery])
  const hint = !open ? null : spoken ? '按 Enter 采用中文转写，或直接确认插入公式。' : hasRepair
    ? '已预览修复结果，确认时会采用这版公式。'
    : friendlyMathHint(tex) ?? (!rendersOk(tex, display, effectiveMacros) ? '这条公式暂时无法解析。检查命令、括号或环境是否完整。' : null)

  const previewHtml = useMemo(() => {
    if (!tex.trim()) return '<span class="zh-formula__empty">输入公式后在这里实时预览</span>'
    try {
      return renderKatex(repaired, display, effectiveMacros)
    } catch {
      return '<span class="zh-formula__error">公式暂无法解析，请检查</span>'
    }
  }, [tex, repaired, display, effectiveMacros])

  if (!open) return null

  return (
    <div className="zh-modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`zh-modal zh-modal--math${fullscreen ? ' zh-modal--math-full' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="公式编辑器"
        style={{ ['--mf-size' as string]: `${inputFontSize}px` }}
      >
        {/* 顶栏：标题 + 公式排版（行内/行间）+ 全屏 */}
        <div className="zh-mathhead">
          <span className="zh-mathhead__title">公式编辑器</span>
          <span className="zh-mathhead__mode">公式排版</span>
          <button
            type="button"
            className={`zh-mathmode__btn${!display ? ' zh-mathmode__btn--active' : ''}`}
            title="行内公式（紧凑：跟文字排在同一行里）"
            onClick={() => setDisplay(false)}
          >
            行内
          </button>
          <button
            type="button"
            className={`zh-mathmode__btn${display ? ' zh-mathmode__btn--active' : ''}`}
            title="行间公式（独占一行）"
            onClick={() => setDisplay(true)}
          >
            行间
          </button>
          <button
            type="button"
            className="zh-mathclose"
            title={fullscreen ? '退出全屏' : '全屏编辑'}
            onClick={() => setFullscreen((v) => !v)}
          >
            {fullscreen ? '⤡' : '⤢'}
          </button>
          <button type="button" className="zh-mathclose" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        {/* 分类行 */}
        <div className="zh-mathcats">
          {SYMBOL_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              className={`zh-mathcat${openCat === cat.key ? ' zh-mathcat--active' : ''}`}
              onClick={() => {
                setOpenCat((cur) => (cur === cat.key ? null : cat.key))
                setDropdown(null)
              }}
            >
              {cat.label}
              <span className="zh-mathcat__caret">▾</span>
            </button>
          ))}
          <button type="button" className={`zh-mathcat zh-mathcat--search${openCat === 'search' ? ' zh-mathcat--active' : ''}`}
            aria-expanded={openCat === 'search'} onClick={() => {
              setOpenCat((current) => current === 'search' ? null : 'search')
              setDropdown(null)
            }}>找符号</button>
          <button type="button" className={`zh-mathcat${libraryOpen ? ' zh-mathcat--active' : ''}`}
            aria-expanded={libraryOpen} aria-controls="zh-formula-library" onClick={() => {
              setLibraryOpen(!libraryOpen)
              setOpenCat(null)
              setDropdown(null)
            }}>公式库</button>
          <button type="button" className="zh-mathcat"
            onClick={() => {
              setOcrSeedImage(null)
              setOcrOpen(true)
              setOpenCat(null)
              setDropdown(null)
            }}>截图识公式</button>
        </div>

        {libraryOpen && <div id="zh-formula-library" className="zh-formula-library">
          <div className="zh-formula-library__tabs" role="tablist" aria-label="公式库分类">
            <button
              type="button"
              role="tab"
              aria-selected={libraryTab === 'favorites'}
              className={`zh-opt${libraryTab === 'favorites' ? ' zh-opt--active' : ''}`}
              onClick={() => setLibraryTab('favorites')}
            >
              常用收藏与模板（{library.favorites.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={libraryTab === 'macros'}
              className={`zh-opt${libraryTab === 'macros' ? ' zh-opt--active' : ''}`}
              data-formula-macros-tab
              onClick={() => setLibraryTab('macros')}
            >
              跨文档宏 \macro（{library.macros.length}）
            </button>
            {libraryTab === 'favorites' && library.favorites.length > 0 && (
              <input
                type="search"
                className="zh-formula-library__input"
                placeholder="搜别名或公式…"
                aria-label="搜索收藏公式"
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
              />
            )}
          </div>

          {libraryTab === 'favorites' ? (
            <>
              <div className="zh-formula-library__row">
                <span>模板</span>
                {FORMULA_TEMPLATES.map(({ shortLabel, latex }) => (
                  <button key={shortLabel} type="button" className="zh-opt" onClick={() => insertLatex(latex)}>{shortLabel}</button>
                ))}
              </div>
              <div className="zh-formula-library__row">
                <span>收藏</span>
                {!isFavorite && (
                  <input
                    type="text"
                    className="zh-formula-library__input"
                    placeholder="可选别名（如 柯西不等式）"
                    aria-label="收藏公式别名"
                    maxLength={48}
                    value={favAlias}
                    onChange={(e) => setFavAlias(e.target.value)}
                  />
                )}
                <button type="button" className="zh-opt" data-formula-fav-toggle disabled={!isFavorite && (!favoriteLatex || favoritesFull)}
                  aria-pressed={isFavorite} onClick={changeFavorite}>
                  {isFavorite ? '取消当前收藏' : favoritesFull ? '收藏已满' : '收藏当前公式'}
                </button>
                {filteredFavorites.map((latex) => {
                  const alias = library.aliases[latex]
                  return (
                    <button key={latex} type="button" className="zh-opt zh-formula-library__formula" title={alias ? `${alias}：${latex}` : latex}
                      aria-label={`插入收藏公式 ${alias || latex}`} onClick={() => insertLatex(latex)}>
                      {alias ? <strong>{alias}</strong> : <code>{latex}</code>}
                    </button>
                  )
                })}
              </div>
              <div className="zh-formula-library__row">
                <span>最近</span>
                {library.recent.length === 0 && <span>确认插入后显示</span>}
                {library.recent.map((latex) => (
                  <button key={latex} type="button" className="zh-opt zh-formula-library__formula" title={latex}
                    aria-label={`插入最近公式 ${latex}`} onClick={() => insertLatex(latex)}><code>{latex}</code></button>
                ))}
              </div>
            </>
          ) : (
            <div className="zh-formula-macros" data-formula-macros-panel>
              <div className="zh-formula-library__row">
                <input
                  type="text"
                  className="zh-formula-library__input zh-formula-library__input--sm"
                  placeholder="\R"
                  aria-label="宏命令名"
                  data-macro-name-input
                  value={macroName}
                  onChange={(e) => { setMacroName(e.target.value); setMacroErr('') }}
                />
                <input
                  type="text"
                  className="zh-formula-library__input"
                  placeholder="展开式（如 \mathbb{R} 或 \left\|#1\right\|）"
                  aria-label="宏展开式"
                  data-macro-exp-input
                  value={macroExp}
                  onChange={(e) => { setMacroExp(e.target.value); setMacroErr('') }}
                />
                <input
                  type="text"
                  className="zh-formula-library__input zh-formula-library__input--sm"
                  placeholder="备注"
                  aria-label="宏备注"
                  maxLength={24}
                  value={macroNote}
                  onChange={(e) => setMacroNote(e.target.value)}
                />
                <button type="button" className="zh-opt" data-macro-add-btn onClick={addPersonalMacro}>添加宏</button>
                <button type="button" className="zh-opt" data-macro-preset-btn onClick={loadPresetMacros}>载入数理常用宏</button>
              </div>
              {macroErr && <div className="zh-formula-library__err" role="alert">{macroErr}</div>}
              <div className="zh-formula-library__row">
                {library.macros.length === 0 ? (
                  <span>暂无跨文档宏；添加后在全部文档自动生效，导出 Word / PDF / 知乎 / 掘金时自动展开。</span>
                ) : (
                  library.macros.map((m) => (
                    <span key={m.name} className="zh-formula-macro-chip" data-macro-chip>
                      <button
                        type="button"
                        className="zh-opt"
                        title={`${m.name} → ${m.expansion}${m.note ? `（${m.note}）` : ''}`}
                        onClick={() => insertLatex(m.expansion.includes('#1') ? `${m.name}{}` : m.name)}
                      >
                        <code>{m.name}</code>
                        {m.note ? ` · ${m.note}` : ''}
                      </button>
                      <button
                        type="button"
                        className="zh-formula-macro-del"
                        aria-label={`删除宏 ${m.name}`}
                        onClick={() => removePersonalMacro(m.name)}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          )}
        </div>}

        {/* 输入区 + 实时预览（分类面板浮在它们上面） */}
        <div className="zh-mathbody">
          <div className="zh-mathpane">
            <div className="zh-mathpane__label">输入 LaTeX 或中文公式描述</div>
            <div className="zh-mathsource-wrap">
              <textarea
                ref={taRef}
                className="zh-mathsource"
                value={tex}
                spellCheck={false}
                aria-label="输入 LaTeX 或中文公式描述"
                placeholder="例如：从 0 到 1 对 x 平方积分"
                onPaste={(e) => {
                  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
                  const file = item?.getAsFile()
                  if (!file) return
                  e.preventDefault()
                  setOcrSeedImage(file)
                  setOcrOpen(true)
                }}
                onChange={(e) => {
                  update(e.target.value)
                  setCaret(e.target.selectionStart ?? 0)
                  setAcDismissed(false)
                  setAcIndex(0)
                }}
                onKeyUp={(e) => {
                  const ta = e.target as HTMLTextAreaElement
                  setCaret(ta.selectionStart ?? 0)
                }}
                onClick={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (spoken && e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    applySpoken()
                    return
                  }
                  if (suggestions.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setAcIndex((i) => (i + 1) % suggestions.length)
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setAcIndex((i) => (i - 1 + suggestions.length) % suggestions.length)
                      return
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault()
                      // 列表可能刚变短（点了分类面板里的符号、或改了 tex），acIndex 可能越界 —— 兜一下，
                      // 否则 s 是 undefined，下面取 s.latex 直接抛 TypeError（这一下插入就失灵了）
                      const s = suggestions[acIndex] ?? suggestions[0]
                      if (s) acceptSuggestion(s)
                      return
                    }
                    if (e.key === 'Escape') {
                      // 只收起补全，不要把弹窗关掉
                      e.preventDefault()
                      e.stopPropagation()
                      setAcDismissed(true)
                      return
                    }
                  }
                  const ta = e.currentTarget
                  const bracket = applyLatexBracketKey(e, tex, ta.selectionStart ?? tex.length, ta.selectionEnd ?? tex.length)
                  if (bracket) {
                    e.preventDefault()
                    flushSync(() => {
                      update(bracket.value)
                      setCaret(bracket.selectionStart)
                    })
                    ta.setSelectionRange(bracket.selectionStart, bracket.selectionEnd)
                  }
                }}
              />
              {spoken && (
                <button type="button" className="zh-spoken-candidate" onClick={applySpoken}>
                  采用转写 <code>{spoken}</code>
                </button>
              )}
              {suggestions.length > 0 && (
                <div className="zh-autocomplete" role="listbox">
                  <div className="zh-autocomplete__hint">补全（↑↓ 选择，Enter 插入）</div>
                  {suggestions.map((s, i) => (
                    <button
                      key={s.cmd}
                      type="button"
                      className={`zh-autocomplete__item${i === acIndex ? ' zh-autocomplete__item--on' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => acceptSuggestion(s)}
                      role="option"
                      aria-selected={i === acIndex}
                    >
                      <span
                        className="zh-autocomplete__face"
                        dangerouslySetInnerHTML={{ __html: faces.get(s.face) ?? renderKatex(s.face, false) }}
                      />
                      <span className="zh-autocomplete__cmd">\{s.cmd}</span>
                      <span className="zh-autocomplete__label">{s.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="zh-mathpane zh-mathpane--preview">
            <div className="zh-mathpane__label">公式实时预览中…</div>
            <div className="zh-formula__preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
          </div>

          <SymbolPicker category={openCat} faces={faces} onPick={insertLatex} onClose={() => setOpenCat(null)} />
        </div>

        {/* 防呆提示 */}
        <div className={`zh-mathhint${hint && !hasRepair ? ' zh-mathhint--warn' : ''}`} role="status">
          <span>{hint ?? '按类别浏览符号，或按名称搜索。'}</span>
          {hasRepair && (
            <button type="button" className="zh-pill zh-pill--primary" onClick={() => {
              update(repaired)
              setCaret(repaired.length)
              setAcDismissed(true)
              requestAnimationFrame(() => {
                taRef.current?.focus()
                taRef.current?.setSelectionRange(repaired.length, repaired.length)
              })
            }}>应用修复</button>
          )}
        </div>

        {/* 功能行 */}
        <div className="zh-mathoptions">
          <div className="zh-optbar">
            <button
              type="button"
              className={`zh-opt${dropdown === 'color' ? ' zh-opt--active' : ''}`}
              onClick={() => setDropdown((d) => (d === 'color' ? null : 'color'))}
            >
              <span className="zh-opt__dot" style={{ background: lastColor }} />
              颜色 <span className="zh-opt__caret">▾</span>
            </button>
            <button
              type="button"
              className={`zh-opt${dropdown === 'font' ? ' zh-opt--active' : ''}`}
              onClick={() => setDropdown((d) => (d === 'font' ? null : 'font'))}
            >
              <span className="zh-opt__glyph">A</span>字体 <span className="zh-opt__caret">▾</span>
            </button>
            <button
              type="button"
              className={`zh-opt${dropdown === 'size' ? ' zh-opt--active' : ''}`}
              onClick={() => setDropdown((d) => (d === 'size' ? null : 'size'))}
            >
              <span className="zh-opt__glyph">T↓</span>字号 <span className="zh-opt__caret">▾</span>
            </button>
            <button
              type="button"
              className={`zh-opt${dropdown === 'env' ? ' zh-opt--active' : ''}`}
              onClick={() => setDropdown((d) => (d === 'env' ? null : 'env'))}
            >
              <span className="zh-opt__glyph">{'{}'}</span>环境 <span className="zh-opt__caret">▾</span>
            </button>
            <button
              type="button"
              className="zh-opt zh-opt--danger"
              onClick={() => {
                update('')
                requestAnimationFrame(() => taRef.current?.focus())
              }}
            >
              🗑 清空
            </button>
          </div>

          <div className="zh-optbar zh-optbar--right">
            <button
              type="button"
              className="zh-opt zh-opt--stepper"
              onClick={() => setInputFontSize((s) => Math.max(12, s - 2))}
              title="输入框字号变小"
            >
              −
            </button>
            <span className="zh-opt__num">{inputFontSize}</span>
            <button
              type="button"
              className="zh-opt zh-opt--stepper"
              onClick={() => setInputFontSize((s) => Math.min(28, s + 2))}
              title="输入框字号变大"
            >
              ＋
            </button>
          </div>

          {/* 下拉菜单 */}
          {dropdown && (
            <div className={`zh-optmenu zh-optmenu--${dropdown}`}>
              {dropdown === 'color' &&
                COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    className="zh-optmenu__item"
                    onClick={() => {
                      wrapSelection(`\\color{${c.latex}}{`)
                      setLastColor(c.css)
                      setDropdown(null)
                    }}
                  >
                    <span style={{ color: c.css }}>{c.label}</span>
                  </button>
                ))}
              {dropdown === 'color' && (
                <label className="zh-optmenu__item zh-optmenu__item--custom">
                  <span style={{ color: '#666' }}>RGB 自定义 Custom</span>
                  <input
                    type="color"
                    defaultValue="#3366ff"
                    onPaste={(e) => {
                  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
                  const file = item?.getAsFile()
                  if (!file) return
                  e.preventDefault()
                  setOcrSeedImage(file)
                  setOcrOpen(true)
                }}
                onChange={(e) => {
                      wrapSelection(`\\color{${e.target.value}}{`)
                      setLastColor(e.target.value)
                      setDropdown(null)
                    }}
                  />
                </label>
              )}
              {dropdown === 'font' &&
                FONTS.map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    className="zh-optmenu__item zh-optmenu__item--preview"
                    onClick={() => {
                      wrapSelection(f.open)
                      setDropdown(null)
                    }}
                  >
                    <span dangerouslySetInnerHTML={{ __html: optionFaces.get(f.sample) ?? '' }} />
                    <span className="zh-optmenu__text">{f.label}</span>
                  </button>
                ))}
              {dropdown === 'size' &&
                SIZES.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="zh-optmenu__item zh-optmenu__item--preview"
                    onClick={() => {
                      wrapSelection(s.open)
                      setDropdown(null)
                    }}
                  >
                    <span dangerouslySetInnerHTML={{ __html: optionFaces.get(s.open) ?? '' }} />
                    <span className="zh-optmenu__text">{s.label}</span>
                  </button>
                ))}
              {dropdown === 'env' &&
                ENVIRONMENTS.map((e) => (
                  <button
                    key={e.label}
                    type="button"
                    className="zh-optmenu__item zh-optmenu__item--preview"
                    title={e.note}
                    onClick={() => {
                      applyEnvironment(e.env)
                      setDropdown(null)
                    }}
                  >
                    {e.env && (
                      <span dangerouslySetInnerHTML={{ __html: optionFaces.get(e.env) ?? '' }} />
                    )}
                    <span className="zh-optmenu__text">{e.label}</span>
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* 底部操作 */}
        <div className="zh-mathfooter">
          {onPlot && <button type="button" className="zh-btn-plain zh-mathfooter__plot" disabled={!resolvedLatex}
            onClick={() => onPlot(resolvedLatex, display, resolvedLatex === tex ? taRef.current?.selectionStart : undefined)}>生成坐标图</button>}
          <button type="button" className="zh-btn-plain zh-btn-cancel" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="zh-btn-solid zh-btn-confirm"
            disabled={!tex.trim()}
            onClick={() => {
              onConfirm(resolvedLatex, display)
              const entry = portableFormula(resolvedLatex, display, effectiveMacros)
              if (entry) updateLibrary((latest) => ({
                ...latest, recent: [entry, ...latest.recent.filter((latex) => latex !== entry && latex !== resolvedLatex)].slice(0, RECENT_FORMULA_LIMIT),
              }))
              onClose()
            }}
          >
            确认
          </button>
        </div>
      </div>
      <FormulaOcrModal
        open={ocrOpen}
        initialImage={ocrSeedImage}
        onClose={() => {
          setOcrOpen(false)
          setOcrSeedImage(null)
        }}
        onApply={(recognized, mode) => {
          setOcrOpen(false)
          setOcrSeedImage(null)
          if (mode === 'fill') {
            update(recognized)
            requestAnimationFrame(() => taRef.current?.focus())
          } else {
            const wantDisplay = mode === 'block'
            onConfirm(recognized, wantDisplay)
            const entry = portableFormula(recognized, wantDisplay, macros)
            if (entry) updateLibrary((latest) => ({
              ...latest, recent: [entry, ...latest.recent.filter((l) => l !== entry && l !== recognized)].slice(0, RECENT_FORMULA_LIMIT),
            }))
            onClose()
          }
        }}
      />
    </div>
  )
}
