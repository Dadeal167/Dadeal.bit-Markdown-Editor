import type { Editor } from '@tiptap/core'
import { useEffect, useState } from 'react'
import { useMediaQuery } from './useMediaQuery'
import './mobileMathBar.css'

const templates = [
  { label: '分数', latex: '\\frac{}{}' },
  { label: '根号', latex: '\\sqrt{}' },
  { label: '上标', latex: '^{}' },
  { label: '下标', latex: '_{}' },
  { label: '括号', latex: '\\left(\\right)', caret: 6 },
]

interface Props {
  editor: Editor; onChoose(latex: string, caret: number): void
}

export default function MobileMathBar(props: Props) {
  const mobile = useMediaQuery('screen and (pointer: coarse) and (hover: none) and (max-width: 900px)')
  return mobile ? <TouchMathBar {...props} /> : null
}

function TouchMathBar({ editor, onChoose }: Props) {
  const [focused, setFocused] = useState(editor.isFocused)
  const [keyboardInset, setKeyboardInset] = useState(0)
  useEffect(() => {
    const focus = () => setFocused(true)
    const blur = () => setFocused(false)
    editor.on('focus', focus)
    editor.on('blur', blur)
    setFocused(editor.isFocused)
    return () => { editor.off('focus', focus); editor.off('blur', blur) }
  }, [editor])

  useEffect(() => {
    const viewport = window.visualViewport
    if (!focused || !viewport) return
    const update = () => {
      setKeyboardInset(viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [focused])

  if (!focused) return null
  return <div className="zh-mobile-math-bar" role="group" aria-label="公式快捷键"
    style={keyboardInset > 80 ? { bottom: keyboardInset } : undefined}>
    {templates.map(({ label, latex, caret }) => <button key={label} type="button"
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onChoose(latex, caret ?? latex.indexOf('{') + 1)}>{label}</button>)}
  </div>
}
