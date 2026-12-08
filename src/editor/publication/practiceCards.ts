import type { Editor } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { buildExportBody, getMarkdown } from '../editorActions'
import { MACRO_LANGUAGE } from '../math/documentMacros'
import { editionBlockKind, type EditionBlockKind } from './editions'
import { parseQuiz, QUIZ_LANGUAGE } from './interactiveHandout'

interface CardContent {
  label: string
  question: PMNode[]
  boxes: Record<Exclude<EditionBlockKind, 'question'>, PMNode[]>
  key?: string
}

export interface PracticeCard {
  id: string
  label: string
  questionHtml: string
  hintHtml: string
  answerHtml: string
  questionMarkdown: string
}

export interface PracticeReview extends Omit<PracticeCard, 'questionMarkdown'> {
  id: string
  source: string
  due: number
  stage: number
}

export type ReviewAction = 'add' | 'again' | 'remembered'
const day = 86_400_000
const interval = [1, 3, 7, 14, 30, 60]

export function scheduleReview(card: PracticeReview, action: ReviewAction, previous?: PracticeReview, now = Date.now()): PracticeReview {
  if (action === 'add') return previous ?? { ...card, stage: 0, due: now }
  const existing = previous ?? card
  if (existing.due > now) return existing
  if (action === 'again') return { ...existing, stage: 0, due: now + 10 * 60_000 }
  const stage = Math.min(existing.stage, interval.length - 1)
  return { ...existing, stage: Math.min(stage + 1, interval.length - 1), due: now + interval[stage] * day }
}

const practiceHeading = /^(?:例题|习题|练习题|题目|第[\d一二三四五六七八九十百]+题)(?:$|[\s\d.．、:：\-])/u
const isQuiz = (node: PMNode) => node.type.name === 'codeBlock' && node.attrs.language === QUIZ_LANGUAGE
const isExample = (node: PMNode) => node.type.name === 'mathStatement' && node.attrs.kind === 'EXAMPLE'
const makeBoxes = (): CardContent['boxes'] => ({ hint: [], answer: [], solution: [] })

export function buildPracticeCards(editor: Editor, doc: PMNode) {
  const content: CardContent[] = []
  const macros: PMNode[] = []
  doc.forEach((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === MACRO_LANGUAGE) macros.push(node)
  })
  const paragraph = (text: string) => doc.type.schema.nodes.paragraph.create(null, doc.type.schema.text(text))
  const fragment = (nodes: PMNode[]) => doc.type.create(doc.attrs, Fragment.fromArray([...macros, ...nodes]))
  const render = (nodes: PMNode[]) => nodes.length ? buildExportBody(editor, 'document', undefined, fragment(nodes)) : ''

  function split(child: PMNode, boxes: CardContent['boxes']): PMNode[] {
    if (child.type.name === 'editionBlock') {
      const kind = editionBlockKind(child.attrs.kind)
      const question: PMNode[] = []
      if (kind === 'question') child.forEach((part) => question.push(...split(part, boxes)))
      else child.forEach((part) => boxes[kind].push(part))
      return question
    }
    if (isQuiz(child)) {
      const quiz = parseQuiz(child.textContent)
      return quiz ? [paragraph(quiz.question)] : []
    }
    if (isExample(child)) return []
    if (child.isLeaf || child.type.spec.code) return [child]
    const nodes: PMNode[] = []
    child.forEach((nested) => nodes.push(...split(nested, boxes)))
    const next = Fragment.fromArray(nodes)
    if (child.content.eq(next)) return [child]
    return child.type.validContent(next) ? [child.copy(next)] : []
  }

  function readSiblings(parent: PMNode) {
    let current: CardContent | undefined
    let section = false
    parent.forEach((node) => {
      if (node.type.name === 'heading') {
        section = practiceHeading.test(node.textContent.trim())
        current = section ? { label: node.textContent.trim(), question: [], boxes: makeBoxes() } : undefined
        if (current) content.push(current)
      } else if (node.type.name === 'editionBlock' && editionBlockKind(node.attrs.kind) === 'question') {
        section = false
        const boxes = makeBoxes()
        current = { label: '', question: split(node, boxes), boxes }
        content.push(current)
      } else if (isExample(node)) {
        section = false
        const example = { label: String(node.attrs.title ?? '').trim(), question: [] as PMNode[], boxes: makeBoxes(),
          key: typeof node.attrs.key === 'string' ? node.attrs.key : undefined }
        node.forEach((child) => example.question.push(...split(child, example.boxes)))
        content.push(example)
        current = example
      } else if (isQuiz(node)) {
        section = false
        const quiz = parseQuiz(node.textContent)
        current = quiz ? { label: '', question: [paragraph(quiz.question)], boxes: makeBoxes() } : undefined
        if (current && quiz) {
          if (quiz.hint) current.boxes.hint = [paragraph(quiz.hint)]
          current.boxes.answer = [paragraph(quiz.answers.join(' / '))]
          content.push(current)
        }
      } else if (current && (section || node.type.name === 'editionBlock')) {
        current.question.push(...split(node, current.boxes))
      } else {
        current = undefined
        if (!node.isLeaf && !node.type.spec.code && node.type.name !== 'editionBlock' && node.type.name !== 'mathStatement') {
          readSiblings(node)
        }
      }
    })
  }

  function fingerprint(text: string) {
    let hash = 2166136261
    for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619)
    return (hash >>> 0).toString(36)
  }

  readSiblings(doc)
  const macroMarkdown = macros.length ? getMarkdown(editor, fragment([])).trim() : ''
  const seen = new Map<string, number>()
  const cards = content.filter((item) => item.question.length > 0).map(({ label, question, boxes, key }, index): PracticeCard => {
    const source = getMarkdown(editor, fragment(question)).trim()
    const markdown = macroMarkdown && source.startsWith(macroMarkdown + '\n') ? source.slice(macroMarkdown.length).trim() : source
    const base = key ? 'example:' + key : 'question:' + fingerprint(label + '\n' + markdown)
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return {
      id: base + ':' + count,
      label: label || '第 ' + (index + 1) + ' 题',
      questionHtml: render(question),
      hintHtml: render(boxes.hint),
      answerHtml: (boxes.answer.length ? '<p><strong>答案</strong></p>' + render(boxes.answer) : '')
        + (boxes.solution.length ? '<p><strong>解析</strong></p>' + render(boxes.solution) : ''),
      questionMarkdown: markdown,
    }
  })
  return { cards, macroMarkdown }
}
