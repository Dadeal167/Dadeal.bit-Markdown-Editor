import { markdownFrontMatter } from '../markdownFrontMatter'
import { parseWikiLink, wikiTitleKey } from '../tiptap/WikiLink'
import { wikiOccurrences } from './documentWorkspace'

export interface GraphDraft { id: string; title: string; label: string; md: string }
export interface GraphNode { id: string; title: string; label: string; draftId?: string; degree: number }
export interface GraphEdge { from: string; to: string }
export interface GraphLink { label: string; fragment: string; count: number; snippet: string; target?: GraphNode }
export interface GraphPoint { x: number; y: number }

function linkSnippet(line: string, offset: number, length: number) {
  const start = Math.max(0, offset - 35)
  const end = Math.min(line.length, offset + length + 55)
  return (start ? '…' : '') + line.slice(start, end).trim() + (end < line.length ? '…' : '')
}

export function buildNoteGraph(drafts: readonly GraphDraft[], currentId: string) {
  const nodes = new Map<string, GraphNode>()
  const byTitle = new Map<string, GraphNode[]>()
  const edges = new Map<string, GraphEdge>()
  const incoming = new Map<string, GraphLink>()
  const outgoing = new Map<string, GraphLink>()
  const current = 'draft:' + currentId

  for (const draft of drafts) {
    const node = { id: 'draft:' + draft.id, title: draft.title, label: draft.label, draftId: draft.id, degree: 0 }
    nodes.set(node.id, node)
    const key = wikiTitleKey(node.title)
    if (key) {
      const peers = byTitle.get(key) ?? []
      peers.push(node)
      byTitle.set(key, peers)
    }
  }
  for (const draft of drafts) {
    const source = nodes.get('draft:' + draft.id)!
    const md = draft.md.slice(markdownFrontMatter(draft.md).length)
    for (const { at, raw } of wikiOccurrences(md)) {
      const link = parseWikiLink(raw)
      if (!link) continue
      const key = wikiTitleKey(link.name)
      const matches = byTitle.get(key)
      let target = !link.name ? source : matches?.length === 1 ? matches[0] : undefined
      if (link.name && !matches) {
        const id = 'ghost:' + key
        target = nodes.get(id)
        if (!target) {
          target = { id, title: link.name, label: link.name, degree: 0 }
          nodes.set(id, target)
        }
      }
      if (target && target !== source) {
        const [from, to] = source.id < target.id ? [source.id, target.id] : [target.id, source.id]
        const edgeKey = JSON.stringify([from, to])
        if (!edges.has(edgeKey)) {
          edges.set(edgeKey, { from, to })
          source.degree++
          target.degree++
        }
      }
      if (source.id === current || target?.id === current) {
        const lineStart = md.lastIndexOf('\n', at - 1) + 1
        const nextLine = md.indexOf('\n', at)
        const snippet = linkSnippet(md.slice(lineStart, nextLine < 0 ? undefined : nextLine), at - lineStart, raw.length)
        if (source.id === current) {
          const id = JSON.stringify([key, link.fragment])
          const existing = outgoing.get(id)
          if (existing) existing.count++
          else outgoing.set(id, { label: link.label, fragment: link.fragment, target, count: 1, snippet })
        } else {
          const existing = incoming.get(source.id)
          if (existing) existing.count++
          else incoming.set(source.id, { label: source.label, fragment: '', target: source, count: 1, snippet })
        }
      }
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], current, incoming: [...incoming.values()], outgoing: [...outgoing.values()] }
}

export function graphNeighbors(edges: readonly GraphEdge[], id: string) {
  const neighbors = new Set([id])
  for (const { from, to } of edges) {
    if (from === id) neighbors.add(to)
    if (to === id) neighbors.add(from)
  }
  return neighbors
}

export function layoutNoteGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const size = Math.max(600, Math.ceil(Math.sqrt(nodes.length) * 165))
  const center = size / 2
  const positions = new Map<string, GraphPoint & { vx: number; vy: number }>()
  const points = nodes.map(({ id }, index) => {
    const angle = index * 2.399963
    const distance = Math.sqrt(index) * 58
    const point = { x: center + Math.cos(angle) * distance, y: center + Math.sin(angle) * distance, vx: 0, vy: 0 }
    positions.set(id, point)
    return point
  })
  const springs = edges.map(({ from, to }) => [positions.get(from)!, positions.get(to)!])
  const reach = 155
  const cellKey = (x: number, y: number) => y * Math.ceil(size / reach + 3) + x
  for (let step = 0; step < 135; step++) {
    const grid = new Map<number, number[]>()
    points.forEach((p, index) => {
      const x = Math.floor(p.x / reach)
      const y = Math.floor(p.y / reach)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const earlier of grid.get(cellKey(x + dx, y + dy)) ?? []) {
            const q = points[earlier]
            const rx = p.x - q.x
            const ry = p.y - q.y
            const distance = Math.max(1, Math.hypot(rx, ry))
            if (distance >= reach) continue
            const force = Math.min(6, (reach - distance) * 0.038) / distance
            p.vx += rx * force
            p.vy += ry * force
            q.vx -= rx * force
            q.vy -= ry * force
          }
        }
      }
      const key = cellKey(x, y)
      const cell = grid.get(key) ?? []
      cell.push(index)
      grid.set(key, cell)
    })
    for (const [p, q] of springs) {
      const dx = q.x - p.x
      const dy = q.y - p.y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const force = (distance - 118) * 0.014 / distance
      p.vx += dx * force
      p.vy += dy * force
      q.vx -= dx * force
      q.vy -= dy * force
    }
    const speed = 1 - step / 150
    for (const p of points) {
      p.vx = (p.vx + (center - p.x) * 0.004) * 0.65
      p.vy = (p.vy + (center - p.y) * 0.004) * 0.65
      p.x = Math.max(48, Math.min(size - 48, p.x + Math.max(-14, Math.min(14, p.vx)) * speed))
      p.y = Math.max(48, Math.min(size - 48, p.y + Math.max(-14, Math.min(14, p.vy)) * speed))
    }
  }
  return { size, positions }
}
