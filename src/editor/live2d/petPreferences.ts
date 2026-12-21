import { useEffect, useState } from 'react'
import type { Live2DModelInfo } from './loadLive2DRuntime'

const LOCK_KEY = 'dadealbit-pet-locked-v1'
export const UNLOCK_KEYS = 'Ctrl + Alt + U'

function readPref(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

function writePref(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch { /* Retain the active setting in memory if storage is unavailable. */ }
}

export function usePetLock(onUnlock: () => void) {
  const [locked, setLocked] = useState(() => readPref(LOCK_KEY) === '1')
  useEffect(() => {
    if (!locked) return
    const unlock = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || !event.ctrlKey || !event.altKey ||
          event.metaKey || event.shiftKey || event.code !== 'KeyU' ||
          event.getModifierState('AltGraph')) return
      event.preventDefault()
      event.stopPropagation()
      writePref(LOCK_KEY, null)
      setLocked(false)
      onUnlock()
    }
    window.addEventListener('keydown', unlock, true)
    return () => window.removeEventListener('keydown', unlock, true)
  }, [locked, onUnlock])

  function lock() {
    writePref(LOCK_KEY, '1')
    setLocked(true)
  }

  return { locked, lock }
}

function moodKey(info: Live2DModelInfo) {
  return 'dadealbit-pet-mood-v1:' + info.modelKey
}

// null keeps the original automatic choice. An empty string selects a neutral face.
export function readDefaultMood(info: Live2DModelInfo) {
  const saved = readPref(moodKey(info))
  return saved && !info.moods.includes(saved) ? null : saved
}

export function saveDefaultMood(info: Live2DModelInfo, mood: string | null) {
  writePref(moodKey(info), mood)
}
