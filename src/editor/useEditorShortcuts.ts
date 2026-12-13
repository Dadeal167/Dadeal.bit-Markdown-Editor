import { useEffect } from 'react'
import {
  SHORTCUT_ACTIONS,
  TOOLBAR_ORB_REVEAL_EVENT,
  TOOLBAR_TOOLS_EVENT,
  loadBindings,
  normalizeEvent,
  shortcuts,
} from './shortcuts'
import type { EditorApi } from './types'

interface UseEditorShortcutsOptions {
  api: EditorApi
  reading: boolean
  shortcutsOpen: boolean
  academicAssistantOpen: boolean
  saveCurrentFile: () => void
  createDocument: () => void
  toggleReading: () => void
  openDocs: () => void
  openSearch: () => void
  openShortcuts: () => void
  openCommandPalette: (documentsFirst?: boolean) => void
}

/** 集中管理全局快捷键绑定、回调注册与键盘事件拦截（修复每次渲染重复注册 32 个闭包的问题） */
export function useEditorShortcuts({
  api,
  reading,
  shortcutsOpen,
  academicAssistantOpen,
  saveCurrentFile,
  createDocument,
  toggleReading,
  openDocs,
  openSearch,
  openShortcuts,
  openCommandPalette,
}: UseEditorShortcutsOptions): void {
  useEffect(() => {
    shortcuts.applyBindings(loadBindings())
  }, [])

  useEffect(() => {
    shortcuts.setHandlers({
      undo: () => api.undo(),
      redo: () => api.redo(),
      bold: () => api.toggleBold(),
      italic: () => api.toggleItalic(),
      clearFormat: () => api.clearFormat(),
      h1: () => api.setHeading(1),
      h2: () => api.setHeading(2),
      h3: () => api.setHeading(3),
      paragraph: () => api.setParagraph(),
      bulletList: () => api.toggleList(),
      orderedList: () => api.toggleOrderedList(),
      quote: () => api.toggleQuote(),
      codeBlock: () => api.toggleCodeBlock(),
      hr: () => api.insertHr(),
      formula: () => api.openMath(),
      table: () => api.openTable(),
      link: () => api.openLink(),
      image: () => api.pickImage(),
      video: () => api.openVideo(),
      save: saveCurrentFile,
      open: () => api.openMarkdownFile(),
      exportPdf: () => api.exportPdf(),
      exportHtml: () => api.exportHtmlFile(),
      newDoc: () => createDocument(),
      docs: openDocs,
      quickOpen: () => openCommandPalette(true),
      markdownInput: () => api.toggleMarkdownInput(),
      outline: () => api.toggleOutline(),
      commandPalette: () => openCommandPalette(),
      fullscreen: () => api.toggleFullscreen(),
      toolbarOrb: () => window.dispatchEvent(new Event(TOOLBAR_ORB_REVEAL_EVENT)),
      tools: () => window.dispatchEvent(new Event(TOOLBAR_TOOLS_EVENT)),
      readingMode: toggleReading,
      shortcuts: openShortcuts,
    })
  }, [api, saveCurrentFile, createDocument, toggleReading, openDocs, openShortcuts, openCommandPalette])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 设置面板自己在录制；其它弹窗开着时也不抢键
      if (shortcutsOpen || academicAssistantOpen || e.isComposing || e.keyCode === 229) return
      const key = normalizeEvent(e)
      const id = key ? shortcuts.match(key) : null
      if (document.querySelector('[data-command-palette][open]')) {
        if (id === 'commandPalette' || id === 'quickOpen') e.preventDefault()
        return
      }
      if (document.querySelector('.zh-modal-mask, [data-slide-deck][open], [data-knowledge-graph][open]')) return
      if (e.target instanceof Element && e.target.closest('[data-flow-math], .zh-editor-context')) return
      if (id === 'commandPalette' || id === 'quickOpen') {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) shortcuts.run(id)
        return
      }
      if (reading && (e.key === 'Escape' || id === 'readingMode')) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) toggleReading()
        return
      }
      if (reading) return
      if (e.target instanceof HTMLElement && e.target.closest('.zh-command-search') && id !== 'tools') return

      // Ctrl+F / Cmd+F：打开我们自己的搜索
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault()
        e.stopPropagation()
        openSearch()
        return
      }

      if (!key) return

      if (id) {
        const action = SHORTCUT_ACTIONS.find((a) => a.id === id)
        const target = e.target as HTMLElement | null
        const inPlainInput = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
        // 在标题框里按 Ctrl+B 不该去加粗正文
        if (action?.group === '编辑' && inPlainInput) return
        e.preventDefault()
        e.stopPropagation()
        if ((id !== 'readingMode' && id !== 'tools') || !e.repeat) shortcuts.run(id)
        return
      }

      // 已被改掉的旧默认键：吞掉，避免 TipTap 内置键位照旧触发
      if (shortcuts.isStaleDefault(key)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [reading, shortcutsOpen, academicAssistantOpen, toggleReading, openSearch])
}
