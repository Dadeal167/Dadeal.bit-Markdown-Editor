import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { wikiTitleKey } from '../tiptap/WikiLink'
import { buildNoteGraph, graphNeighbors, layoutNoteGraph, type GraphDraft, type GraphLink, type GraphNode, type GraphPoint } from './noteGraph'
import './knowledgeGraph.css'

export type KnowledgeGraphView = 'links' | 'graph'

interface Props {
  drafts: readonly GraphDraft[]
  currentId: string
  initialView: KnowledgeGraphView
  onOpen: (node: GraphNode, fragment?: string) => boolean
  onClose: () => void
}

const initialCamera = { x: 0, y: 0, scale: 1 }
type Camera = typeof initialCamera
type Drag = { pointer: number; start: GraphPoint; camera: Camera; node?: GraphNode; point?: GraphPoint; moved: boolean }

export default function KnowledgeGraphModal({ drafts, currentId, initialView, onOpen, onClose }: Props) {
  const graph = useMemo(() => buildNoteGraph(drafts, currentId), [drafts, currentId])
  const [view, setView] = useState(initialView)
  const [scope, setScope] = useState<'all' | 'nearby'>('all')
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<string>()
  const [camera, setCamera] = useState(initialCamera)
  const [movedPoints, setMovedPoints] = useState<Record<string, GraphPoint>>({})
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag>(null)
  const layout = useMemo(() => view === 'graph' ? layoutNoteGraph(graph.nodes, graph.edges) : null, [graph, view])
  const nearby = useMemo(() => graphNeighbors(graph.edges, graph.current), [graph])
  const related = useMemo(() => hover ? graphNeighbors(graph.edges, hover) : null, [graph, hover])
  const queryKey = wikiTitleKey(query)
  const visibleNodes = graph.nodes.filter((node) =>
    (scope === 'all' || nearby.has(node.id)) && (!queryKey || wikiTitleKey(node.label).includes(queryKey)))
  const visibleIds = new Set(visibleNodes.map(({ id }) => id))

  useEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    return () => modal?.close()
  }, [])

  function open(node: GraphNode, fragment?: string) {
    if (onOpen(node, fragment)) onClose()
    else setNotice('草稿未打开。请检查是否出现同名草稿或浏览器存储错误。')
  }

  function pointAt(clientX: number, clientY: number) {
    const matrix = svg.current?.getScreenCTM()
    return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : { x: clientX, y: clientY }
  }

  function zoom(factor: number, { x, y }: GraphPoint) {
    setCamera((previous) => {
      const scale = Math.min(4, Math.max(0.4, previous.scale * factor))
      const change = scale / previous.scale
      return { x: x - (x - previous.x) * change, y: y - (y - previous.y) * change, scale }
    })
  }

  useEffect(() => {
    const surface = svg.current
    if (!surface) return
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()
      zoom(event.deltaY > 0 ? 0.88 : 1 / 0.88, pointAt(event.clientX, event.clientY))
    }
    surface.addEventListener('wheel', wheel, { passive: false })
    return () => surface.removeEventListener('wheel', wheel)
  }, [view])

  function pointOf(id: string) { return movedPoints[id] ?? layout!.positions.get(id)! }

  function startDrag(event: PointerEvent<SVGElement>, node?: GraphNode) {
    if (event.button !== 0 || drag.current) return
    event.stopPropagation()
    const start = pointAt(event.clientX, event.clientY)
    drag.current = { pointer: event.pointerId, start, camera, node, point: node && pointOf(node.id), moved: false }
    svg.current?.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    const point = pointAt(event.clientX, event.clientY)
    const dx = point.x - active.start.x
    const dy = point.y - active.start.y
    if (!active.moved && Math.hypot(dx, dy) < 4) return
    active.moved = true
    if (active.node && active.point) {
      const { id } = active.node
      const { x, y } = active.point
      setMovedPoints((previous) => ({
        ...previous, [id]: { x: x + dx / active.camera.scale, y: y + dy / active.camera.scale },
      }))
    } else {
      setCamera({ ...active.camera, x: active.camera.x + dx, y: active.camera.y + dy })
    }
  }

  function endDrag(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current
    if (active?.pointer !== event.pointerId) return
    drag.current = null
    if (event.type === 'pointerup' && !active.moved && active.node) open(active.node)
  }

  function rows(title: string, links: GraphLink[], empty: string) {
    return <section className="zh-graph-links">
      <h3>{title} <span>{links.length}</span></h3>
      {links.length ? <ul>{links.map((link, index) =>
        <li key={index}>
          <div className="zh-graph-link-head">
            {link.target
              ? <button type="button" onClick={() => open(link.target!, link.fragment)}>
                {link.target.draftId === undefined ? '新建草稿 · ' : ''}{link.label}
              </button>
              : <strong>{link.label} <span>有同名草稿</span></strong>}
            <span>{link.count} 处引用</span>
          </div>
          <p>{link.snippet}</p>
        </li>,
      )}</ul> : <p>{empty}</p>}
    </section>
  }

  return createPortal(<dialog ref={dialog} data-knowledge-graph className="zh-graph-dialog" aria-labelledby="zh-graph-title"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => {
      if (event.target !== dialog.current) return
      const rect = dialog.current.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <header className="zh-graph-head">
      <div><h2 id="zh-graph-title">草稿知识库</h2>
        <p>{graph.nodes.find((node) => node.id === graph.current)?.label}</p></div>
      <button type="button" onClick={onClose} aria-label="关闭草稿知识库">关闭</button>
    </header>
    <nav className="zh-graph-controls" aria-label="知识库视图">
      <button type="button" aria-pressed={view === 'links'} onClick={() => setView('links')}>反向链接</button>
      <button type="button" aria-pressed={view === 'graph'} onClick={() => setView('graph')}>知识图谱</button>
    </nav>
    {notice && <p className="zh-graph-notice" role="status">{notice}</p>}
    {view === 'links' ? <div className="zh-graph-link-columns">
      {rows('反向链接', graph.incoming, '还没有其他草稿引用这篇文档。')}
      {rows('出链', graph.outgoing, '这篇文档还没有双链。可输入 [[草稿标题]] 添加。')}
    </div> : layout && <>
      <div className="zh-graph-controls zh-graph-filters">
        <label>范围 <select value={scope} onChange={(event) => setScope(event.target.value === 'all' ? 'all' : 'nearby')}>
          <option value="all">全部草稿</option><option value="nearby">当前草稿及相邻节点</option>
        </select></label>
        <input type="search" aria-label="搜索图谱节点" placeholder="按标题筛选" value={query}
          onChange={(event) => setQuery(event.target.value)} />
        <div className="zh-graph-zoom">
          <button type="button" aria-label="缩小图谱" onClick={() => zoom(0.8, { x: layout.size / 2, y: layout.size / 2 })}>−</button>
          <button type="button" aria-label="放大图谱" onClick={() => zoom(1.25, { x: layout.size / 2, y: layout.size / 2 })}>＋</button>
          <button type="button" onClick={() => { setCamera(initialCamera); setMovedPoints({}) }}>重置视图</button>
        </div>
      </div>
      <div className="zh-graph-stage">
        <svg ref={svg} viewBox={`0 0 ${layout.size} ${layout.size}`} role="group" aria-label="草稿关系图"
          onPointerDown={(event) => startDrag(event)} onPointerMove={move}
          onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
          <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
            {graph.edges.filter(({ from, to }) => visibleIds.has(from) && visibleIds.has(to)).map(({ from, to }) => {
              const a = pointOf(from)
              const b = pointOf(to)
              return <line key={JSON.stringify([from, to])} data-graph-edge x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                className={hover === from || hover === to ? 'is-related' : hover ? 'is-dim' : undefined} />
            })}
            {visibleNodes.map((node) => {
              const { x, y } = pointOf(node.id)
              const radius = 12 + Math.min(11, Math.sqrt(node.degree) * 3)
              const ghost = node.draftId === undefined
              const characters = [...node.label]
              return <g key={node.id} data-graph-node data-ghost={ghost || undefined}
                data-current={node.id === graph.current || undefined} className={related && !related.has(node.id) ? 'is-dim' : undefined}
                role="button" tabIndex={0} aria-label={ghost ? '新建草稿 · ' + node.label : node.label}
                transform={`translate(${x} ${y})`}
                onPointerDown={(event) => startDrag(event, node)}
                onMouseEnter={() => setHover(node.id)} onMouseLeave={() => setHover(undefined)}
                onFocus={() => setHover(node.id)} onBlur={() => setHover(undefined)}
                onClick={(event) => { if (event.detail === 0) open(node) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    open(node)
                  }
                }}>
                <title>{node.label}</title>
                <circle className="zh-graph-ring" r={radius + 5} />
                <circle className="zh-graph-dot" r={radius} />
                <text textAnchor="middle" y={radius + 18}>
                  {characters.length > 15 ? characters.slice(0, 15).join('') + '…' : node.label}
                </text>
              </g>
            })}
          </g>
        </svg>
        {!visibleNodes.length && <p className="zh-graph-empty">没有符合条件的节点。</p>}
      </div>
      <p className="zh-graph-legend">空心虚线节点可新建草稿。滚轮缩放，拖动空白处平移。</p>
    </>}
  </dialog>, document.body)
}
