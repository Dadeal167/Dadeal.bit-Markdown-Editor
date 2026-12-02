import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { scholarIndex, type Target } from './scholarIndex'

export interface StatementDependencies {
  target: Target
  direct: Target[]
  prerequisites: Target[]
  missing: string[]
  cyclic: boolean
}

export function statementDependencies(doc: ProseMirrorNode, targetPosition?: number): StatementDependencies[] {
  const index = scholarIndex(doc)
  const direct = new Map<number, Map<number, Target>>()
  const missing = new Map<number, Set<string>>()

  for (const link of index.links.values()) {
    if (link.kind !== 'statement') continue
    const resolved = doc.resolve(link.pos)
    let depth = resolved.depth
    while (depth > 0 && resolved.node(depth).type.name !== 'mathStatement') depth--
    if (depth === 0) continue
    const from = resolved.before(depth)
    if (link.target) {
      const edges = direct.get(from) ?? new Map<number, Target>()
      edges.set(link.target.pos, link.target)
      direct.set(from, edges)
    } else {
      const keys = missing.get(from) ?? new Set<string>()
      keys.add(link.key)
      missing.set(from, keys)
    }
  }

  return [...index.statementNodes.values()].filter((target) => targetPosition === undefined || target.pos === targetPosition).map((target) => {
    const adjacent = [...direct.get(target.pos)?.values() ?? []]
    const found = new Map<number, Target>()
    const stack = [...adjacent]
    while (stack.length) {
      const next = stack.pop()!
      if (found.has(next.pos)) continue
      found.set(next.pos, next)
      for (const dependency of direct.get(next.pos)?.values() ?? []) stack.push(dependency)
    }
    const cyclic = found.delete(target.pos)
    return { target, direct: adjacent, cyclic, missing: [...missing.get(target.pos) ?? []],
      prerequisites: [...found.values()].sort((a, b) => a.pos - b.pos) }
  })
}
