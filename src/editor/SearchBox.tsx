import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'
import { findMatches, replaceSearchMatches, scrollToMatch, searchableDocument, setSearch, snippetOf } from './search'
import { docLabel, type Doc } from './documents'

interface Props {
  editor: Editor | null
  docs: Doc[]
  currentId: string
  onSwitch(id: string): boolean
  onClose(): void
}

/** 结果列表最多列几条（再多就靠回车/箭头跳，列表只用来"看一眼是哪几处"） */
const MAX_LISTED = 50

/**
 * 搜索框（右上角浮出）：输入即搜、回车下一条、Shift+回车上一条、Esc 关掉。
 *
 * 为什么不用浏览器自带的 Ctrl+F：它找不到"编辑器内部"的块（公式/代码块会跳过），
 * 也没法把命中滚到视野中间。这里用编辑器自己的文档模型搜，全都能找。
 *
 * 下面还挂一个**结果列表**：每条把命中那段原文连同前后文完整显示出来，
 * 点一下就跳过去。只给「3/17」这种序号是看不出哪一处在哪儿的。
 */
export default function SearchBox({ editor, docs, currentId, onSwitch, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [replacing, setReplacing] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [replaceFormulas, setReplaceFormulas] = useState(false)
  const [message, setMessage] = useState('')
  const [allDocs, setAllDocs] = useState(false)
  const deferredQuery = useDeferredValue(query)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const subscribe = useMemo(() => (refresh: () => void) => {
    if (!editor) return () => {}
    editor.on('transaction', refresh)
    return () => { editor.off('transaction', refresh) }
  }, [editor])
  const doc = useSyncExternalStore(subscribe, () => editor ? editor.state.doc : null)
  const matches = useMemo(() => doc && !allDocs ? findMatches(doc, query, undefined, true, undefined, caseSensitive) : [],
    [doc, query, allDocs, caseSensitive])
  const hasReplaceableMatch = useMemo(() => {
    if (!replacing || doc === null) return false
    if (!replaceFormulas) return findMatches(doc, query, 1, false, undefined, caseSensitive).length > 0
    return matches.some((m) => m.kind === 'text' ? m.text !== replacement : !m.equivalent)
  }, [doc, query, replacing, replaceFormulas, caseSensitive, matches, replacement])
  const total = matches.length
  const safe = total ? Math.min(current, total - 1) : 0
  const documentResults = useMemo(() => {
    const keyword = deferredQuery.trim()
    if (!allDocs || !editor || !keyword) return []
    const results = []
    for (const item of docs) {
      const label = docLabel(item)
      const titleMatch = caseSensitive
        ? label.includes(keyword)
        : label.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
      const body = item.id === currentId ? doc : searchableDocument(editor, item)
      const bodyMatches = body ? findMatches(body, keyword, 1, true, undefined, caseSensitive) : []
      if (titleMatch || bodyMatches.length) results.push({ id: item.id, label, match: bodyMatches[0] })
    }
    return results
  }, [allDocs, editor, deferredQuery, docs, currentId, doc, caseSensitive])

  // 打开时清空并聚焦（每次打开都是新的一次搜索）
  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [editor])

  // 关键词或当前项变了：同步给插件（重画高亮）并把当前命中滚进视野
  useEffect(() => {
    if (!editor) return
    setSearch(editor, { query: allDocs ? '' : query, current: safe, caseSensitive })
    if (!allDocs) scrollToMatch(editor, matches[safe])
  }, [editor, query, safe, matches, allDocs, caseSensitive])

  /* 当前那条在列表里跟着滚 —— 用回车翻的时候，列表得自己跟上，
     否则翻到第 20 条时列表还停在开头，看不出跳到哪了 */
  useEffect(() => {
    if (!total) return
    const box = listRef.current
    const item = box?.querySelector<HTMLElement>(`[data-idx="${safe}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }, [safe, total])

  // 懒加载面板关闭时卸载，同步撤掉正文中的搜索高亮。
  useEffect(() => () => {
    if (editor && !editor.isDestroyed) setSearch(editor, { query: '', current: 0, caseSensitive: false })
  }, [editor])

  const go = (delta: number) => {
    if (!total) return
    setCurrent((c) => (Math.min(c, total - 1) + delta + total) % total)
  }

  const replace = (all: boolean) => {
    if (!editor || editor.isDestroyed) return
    const targets = all
      ? findMatches(editor.state.doc, query, Infinity, replaceFormulas, undefined, caseSensitive)
      : findMatches(editor.state.doc, query, undefined, true, undefined, caseSensitive).slice(safe, safe + 1)
    const count = replaceSearchMatches(editor, targets, query, replacement, {
      includeFormulas: replaceFormulas,
      caseSensitive,
    })
    setMessage(count ? `已替换 ${count} 处，可撤销。` : replaceFormulas ? '无可替换内容（替换后公式不能为空）。' : '无可替换的文字。')
  }

  const currentMatch = matches[safe]
  const canReplace = Boolean(currentMatch && (
    currentMatch.kind === 'text'
      ? currentMatch.text !== replacement
      : replaceFormulas && !currentMatch.equivalent && currentMatch.text !== replacement
  ))
  const openResult = (result: typeof documentResults[number]) => {
    if (!onSwitch(result.id)) return
    if (result.match) {
      setAllDocs(false)
      setCurrent(0)
    } else onClose()
  }

  return (
    <div className="zh-search" role="search" onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }}>
      <div className="zh-search__row">
        <input
          ref={inputRef}
          className="zh-search__input"
          type="text"
          value={query}
          placeholder={allDocs ? '搜索标题、正文或公式' : '搜索当前文档（Enter 跳至下一项）'}
          aria-label="搜索文档内容"
          onChange={(e) => {
            setQuery(e.target.value)
            setCurrent(0)
            setMessage('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (allDocs && documentResults[0] && deferredQuery === query) openResult(documentResults[0])
              else if (!allDocs) go(e.shiftKey ? -1 : 1)
            }
          }}
        />
        <span className="zh-search__count" aria-live="polite">
          {query.trim() && (allDocs
            ? deferredQuery === query && `${documentResults.length} 篇`
            : total ? `${safe + 1}/${total}` : '无匹配结果')}
        </span>
        {/* 这三个按钮都要 preventDefault 掉 mousedown：不然点一下焦点就跑到按钮上，
            接着想改关键词还得再点回输入框。preventDefault 不影响 onClick。 */}
        {!allDocs && <><button
          type="button"
          className="zh-search__btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => go(-1)}
          disabled={!total}
          title="上一条（Shift+回车）"
        >
          ↑
        </button>
        <button
          type="button"
          className="zh-search__btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => go(1)}
          disabled={!total}
          title="下一条（回车）"
        >
          ↓
        </button></>}
        <button type="button" className="zh-search__btn" onClick={onClose} title="关闭（Esc）" aria-label="关闭搜索">
          ✕
        </button>
      </div>

      <div className="zh-search__replace">
        <div className="zh-search__row">
          <button type="button" className="zh-search__action" aria-pressed={allDocs} onClick={() => {
            setAllDocs(!allDocs)
            setReplacing(false)
            setCurrent(0)
            setMessage('')
            inputRef.current?.focus()
          }}>全部文档</button>
          <button type="button" className="zh-search__action" aria-pressed={caseSensitive}
            title="区分大小写（区分数学符号 X 与 x）"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setCaseSensitive((value) => !value)
              setCurrent(0)
              setMessage('')
            }}>Aa</button>
          {!allDocs && <button type="button" className="zh-search__action" aria-expanded={replacing}
            onClick={() => { setReplacing(!replacing); setMessage('') }}>替换文字</button>}
          {!allDocs && replacing && <button type="button" className="zh-search__action" aria-pressed={replaceFormulas}
            title="开启后「替换当前 / 全部替换」会同步替换公式内的 LaTeX 源码"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setReplaceFormulas((value) => !value); setMessage('') }}>含公式</button>}
        </div>
        {replacing && (
          <>
            <div className="zh-search__row">
              <input className="zh-search__input zh-search__replacement" type="text" aria-label="替换为" placeholder="替换为（留空则删除）"
                value={replacement} onChange={(event) => { setReplacement(event.target.value); setMessage('') }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && canReplace) {
                    event.preventDefault()
                    replace(false)
                  }
                }} />
              <button type="button" className="zh-search__action" disabled={!canReplace} onClick={() => replace(false)}>替换当前</button>
              <button type="button" className="zh-search__action" disabled={!hasReplaceableMatch} onClick={() => replace(true)}>
                {replaceFormulas ? '全部替换（含公式）' : '全部替换文字'}
              </button>
            </div>
            {(message || (!replaceFormulas && currentMatch?.kind === 'formula')) && (
              <div className="zh-search__feedback" role="status">{message || '请在正文中编辑公式，或开启「含公式」批量替换。'}</div>
            )}
          </>
        )}
      </div>

      {/* 结果列表：每条显示命中处的原文，点一下跳过去 */}
      {allDocs && query.trim() && deferredQuery === query && documentResults.length > 0 && (
        <div className="zh-search__list" role="group" aria-label="跨文档搜索结果">
          {documentResults.map((result) => (
            <button key={result.id} type="button" className="zh-search__item zh-search__doc"
              onClick={() => openResult(result)}>
              <strong>{result.label}</strong>
              {result.match && <span className="zh-search__text">
                {result.match.before}<mark className="zh-search__hit">{result.match.text}</mark>{result.match.after}
              </span>}
            </button>
          ))}
        </div>
      )}
      {!allDocs && query.trim() && total > 0 && (
        <div className="zh-search__list" ref={listRef} role="listbox" aria-label="搜索结果">
          {matches.slice(0, MAX_LISTED).map((m, i) => (
            <button
              key={`${m.from}-${i}`}
              type="button"
              data-idx={i}
              role="option"
              aria-selected={i === safe}
              className={`zh-search__item${i === safe ? ' zh-search__item--current' : ''}`}
              /* 用 mousedown 而不是 click：click 会先把焦点从搜索框拿走，
                 再点就没法继续在输入框里改关键词了 */
              onMouseDown={(e) => {
                e.preventDefault()
                setCurrent(i)
              }}
              onClick={() => setCurrent(i)}
              title={snippetOf(m)}
            >
              <span className="zh-search__idx">{i + 1}</span>
              <span className="zh-search__text">
                {m.before}
                <mark className="zh-search__hit">{m.text}</mark>
                {m.after}
              </span>
            </button>
          ))}
          {total > MAX_LISTED && (
            <div className="zh-search__more">还有 {total - MAX_LISTED} 处。按 Enter 定位后续结果。</div>
          )}
        </div>
      )}
    </div>
  )
}
