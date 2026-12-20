import type { KeyboardEvent } from 'react'

const PAIRS: Record<string, string> = {
  '{': '}',
  '(': ')',
  '[': ']',
}
const CLOSERS = new Set(Object.values(PAIRS))
const AUTO_CLOSE_FOLLOW = /^$|[\s)}\],.;:!?^_+-=]/

function isEscaped(text: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes += 1
  return slashes % 2 === 1
}

export interface BracketEdit {
  value: string
  selectionStart: number
  selectionEnd: number
}

/**
 * LaTeX 源码框智能括号配对：
 * - 选中文本后输入 { / ( / [：直接包裹选区（如 x+1 → {x+1}），保留内部选中方便继续编辑。
 * - 无选区且光标后为空白/右括号/标点时输入 { / ( / [：自动补齐右括号并将光标置于中间。
 * - 光标紧贴同类右括号时输入 } / ) / ]：直接跳过不重复插入。
 * - 光标在空括号对（如 {}）中间按 Backspace：一次成对删除。
 * - 奇数反斜杠转义（如 \{）不自动配对，避免生成无效的 \{}。
 */
export function applyLatexBracketKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  start: number,
  end: number,
): BracketEdit | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229) {
    return null
  }
  const key = event.key

  // 1. 开括号：有选区则包裹，无选区则按需自动补全闭括号
  if (key in PAIRS) {
    const close = PAIRS[key]
    if (start !== end) {
      if (isEscaped(value, start)) return null
      const wrapped = value.slice(0, start) + key + value.slice(start, end) + close + value.slice(end)
      return { value: wrapped, selectionStart: start + 1, selectionEnd: end + 1 }
    }
    if (isEscaped(value, start)) return null
    const nextChar = value[start] ?? ''
    if (!AUTO_CLOSE_FOLLOW.test(nextChar)) return null
    const next = value.slice(0, start) + key + close + value.slice(end)
    return { value: next, selectionStart: start + 1, selectionEnd: start + 1 }
  }

  // 2. 闭括号：光标紧贴同类闭括号时跳过
  if (CLOSERS.has(key) && start === end && value[start] === key && !isEscaped(value, start)) {
    return { value, selectionStart: start + 1, selectionEnd: start + 1 }
  }

  // 3. Backspace：删除空括号对
  if (key === 'Backspace' && start === end && start > 0) {
    const prev = value[start - 1]
    const next = value[start]
    if (prev in PAIRS && PAIRS[prev] === next && !isEscaped(value, start - 1)) {
      return {
        value: value.slice(0, start - 1) + value.slice(start + 1),
        selectionStart: start - 1,
        selectionEnd: start - 1,
      }
    }
  }

  return null
}
