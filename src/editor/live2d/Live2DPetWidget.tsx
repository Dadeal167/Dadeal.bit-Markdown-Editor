import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  loadLive2DRuntime,
  type Live2DDirectoryHandle,
  type Live2DModelInfo,
  type Live2DPetInstance,
  type RememberedLive2DDirectory,
} from './loadLive2DRuntime'
import { companionRequest } from './companion'
import { isAssistantConfigured, translateTextToSpokenJapanese } from '../ai/academicAssistant'
import './live2dPet.css'

export interface Live2DPetHandle {
  speakText(text: string, preset?: string): void
  celebrateSave(): void
  onEditorKeyDown(key: string): void
  onAssistantStatus(status: 'generating' | 'ready' | 'error' | 'stopped', mode?: 'polish' | 'check' | 'ask'): void
}

interface PresetItem {
  id: string
  label: string
  language: string
  emotion: string
  default_target_f0: number
  default_index_rate: number
  sample_text: string
}

interface SampleItem {
  id: string
  title: string
  emotion: string
  preset: string
  text: string
  url: string
}

interface RvcModelItem {
  name: string
  model_path: string
  index_path: string
}

interface DockLayout {
  right: number
  bottom: number
  width: number
  height: number
}

interface Props {
  open: boolean
  drawerOpen: boolean
  drawerPortalHost: HTMLElement | null
  onToggleDrawer(): void
  onCloseDrawer(): void
  onDropTextToAsk?(text: string): void
  onClose(): void
}

const DEFAULT_COMPANION_URL = 'http://127.0.0.1:8765'
const LAYOUT_STORAGE_KEY = 'dadealbit-pet-dock-layout-v2'
const PREFS_STORAGE_KEY = 'dadealbit-pet-prefs-v2'

const DEFAULT_DOCK: DockLayout = { right: 18, bottom: 62, width: 340, height: 455 }

// Remember user's imported Live2D model within the current page session so closing
// and reopening "桌宠" brings the character back directly without a second click.
let sessionModelSource:
  | { kind: 'handle'; handle: Live2DDirectoryHandle; name: string }
  | { kind: 'files'; files: File[] }
  | null = null

function cleanLocalPath(raw: string): string {
  let s = raw.trim()
  while (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'")) {
    s = s.slice(1, -1).trim()
  }
  return s
}

function toJapanesePreset(id: string): string {
  if (id.endsWith('_ja')) return id
  if (id === 'sajiao') return 'sajiao_ja'
  if (id === 'excited') return 'excited_ja'
  if (id === 'gentle') return 'gentle_ja'
  return 'genki_ja'
}

function loadDockLayout(): DockLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (!raw) return DEFAULT_DOCK
    const parsed = JSON.parse(raw) as Partial<DockLayout>
    return {
      right: Math.max(8, Math.min(window.innerWidth - 240, Number(parsed.right ?? DEFAULT_DOCK.right))),
      bottom: Math.max(54, Math.min(window.innerHeight - 240, Number(parsed.bottom ?? DEFAULT_DOCK.bottom))),
      width: Math.max(240, Math.min(560, Number(parsed.width ?? DEFAULT_DOCK.width))),
      height: Math.max(280, Math.min(720, Number(parsed.height ?? DEFAULT_DOCK.height))),
    }
  } catch {
    return DEFAULT_DOCK
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return {}
    return (JSON.parse(raw) ?? {}) as {
      companionUrl?: string
      maxTex?: number
      saveCelebrate?: boolean
      typingReact?: boolean
      voiceEnabled?: boolean
      autoTranslateJa?: boolean
    }
  } catch {
    return {}
  }
}

async function collectDroppedEntries(entry: FileSystemEntry, prefix = ''): Promise<File[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject))
    Object.defineProperty(file, 'webkitRelativePath', { value: prefix + file.name, configurable: true })
    return [file]
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const all: File[] = []
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!batch.length) return all
      for (const child of batch) all.push(...await collectDroppedEntries(child, prefix + entry.name + '/'))
    }
  }
  return []
}

const Live2DPetWidget = forwardRef<Live2DPetHandle, Props>(function Live2DPetWidget(
  { open, drawerOpen, drawerPortalHost, onToggleDrawer, onCloseDrawer, onDropTextToAsk, onClose },
  ref,
) {
  const [initialPrefs] = useState(loadPrefs)
  const offlineFile = import.meta.env.MODE === 'production' || window.location.protocol === 'file:'
  const [engineError, setEngineError] = useState(offlineFile
    ? '离线单文件不含 Live2D 引擎。请用在线版导入模型，或开启语音并连接本地语音伴侣。' : '')
  const [engineReady, setEngineReady] = useState(false)
  const speechAbort = useRef<AbortController | null>(null)
  const sound = useRef<HTMLAudioElement | null>(null)
  const connection = useRef<AbortController | null>(null)
  const drag = useRef<AbortController | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const petRef = useRef<Live2DPetInstance | null>(null)
  const bubbleTimerRef = useRef<number | null>(null)
  const lastFilesRef = useRef<FileList | File[] | null>(null)
  const lastDirHandleRef = useRef<Live2DDirectoryHandle | null>(null)
  const samplesRef = useRef<SampleItem[]>([])
  const queueTokenRef = useRef(0)

  const [dock, setDock] = useState<DockLayout>(() => loadDockLayout())
  const [draggingDock, setDraggingDock] = useState(false)
  const [dragMode, setDragMode] = useState<'none' | 'folder' | 'text'>('none')
  const [loadingMsg, setLoadingMsg] = useState('')
  const [autoRestoring, setAutoRestoring] = useState(() => sessionModelSource !== null)
  const [modelInfo, setModelInfo] = useState<Live2DModelInfo | null>(null)
  const [rememberedDir, setRememberedDir] = useState<RememberedLive2DDirectory | null>(null)
  const [activeMood, setActiveMood] = useState<string | null>(null)
  const [activeAccessories, setActiveAccessories] = useState<string[]>([])
  const [activeIdleMotion, setActiveIdleMotion] = useState<string>('')
  const [lipLevel, setLipLevel] = useState(0)
  const [speakingNow, setSpeakingNow] = useState(false)

  const [bubble, setBubble] = useState<{ text: string; meta: string; visible: boolean }>({
    text: '',
    meta: '',
    visible: false,
  })

  const [maxTex, setMaxTex] = useState(initialPrefs.maxTex ?? 2048)
  const maxTexRef = useRef(maxTex)
  useEffect(() => { maxTexRef.current = maxTex }, [maxTex])
  const [scale, setScale] = useState(1.0)
  const [offsetY, setOffsetY] = useState(0)
  const [saveCelebrate, setSaveCelebrate] = useState(initialPrefs.saveCelebrate ?? true)
  const [typingReact, setTypingReact] = useState(initialPrefs.typingReact ?? true)
  const [voiceEnabled, setVoiceEnabled] = useState(initialPrefs.voiceEnabled ?? true)
  const voiceEnabledRef = useRef(voiceEnabled)
  useEffect(() => { voiceEnabledRef.current = voiceEnabled }, [voiceEnabled])
  const [autoTranslateJa, setAutoTranslateJa] = useState(initialPrefs.autoTranslateJa ?? true)
  const autoTranslateJaRef = useRef(autoTranslateJa)
  useEffect(() => { autoTranslateJaRef.current = autoTranslateJa }, [autoTranslateJa])

  // Companion server state
  const [companionUrl, setCompanionUrl] = useState(
    initialPrefs.companionUrl || DEFAULT_COMPANION_URL,
  )
  const [companionOnline, setCompanionOnline] = useState<boolean | null>(false)
  const [companionGpu, setCompanionGpu] = useState('')
  const [cacheStats, setCacheStats] = useState<{ files: number; mb: number } | null>(null)

  const [presets, setPresets] = useState<PresetItem[]>([])
  const [samples, setSamples] = useState<SampleItem[]>([])
  const [scanDir, setScanDir] = useState('')
  const [scanStatus, setScanStatus] = useState('')
  const [rvcModels, setRvcModels] = useState<RvcModelItem[]>([])
  const [selectedModelPath, setSelectedModelPath] = useState('')

  const [ttsText, setTtsText] = useState('今天也一起写点东西吧。')
  const [ttsPreset, setTtsPreset] = useState('genki_ja')
  const ttsBackend = 'qwen'
  const [ttsInstruct, setTtsInstruct] = useState('')
  const [ttsIndexRate, setTtsIndexRate] = useState(0.55)
  const [ttsTargetF0, setTtsTargetF0] = useState(375)
  const [synthesizing, setSynthesizing] = useState(false)
  const [synthStatus, setSynthStatus] = useState(
    '连接本地伴侣后，长文会自动分句并预取下一句。',
  )

  const request = useCallback((path: string, init?: RequestInit) =>
    companionRequest(companionUrl, path, {
      ...init, signal: AbortSignal.any([init?.signal, connection.current?.signal,
        AbortSignal.timeout(path === '/api/tts' ? 180000 : 10000)].filter((s): s is AbortSignal => !!s)),
    }), [companionUrl])

  // Persist user preferences
  useEffect(() => {
    try {
      localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({ companionUrl, maxTex, saveCelebrate, typingReact, voiceEnabled, autoTranslateJa }),
      )
    } catch {
      // Ignore storage quota errors
    }
  }, [companionUrl, maxTex, saveCelebrate, typingReact, voiceEnabled, autoTranslateJa])

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(dock))
    } catch {
      // Ignore storage quota errors
    }
  }, [dock])

  const showBubble = useCallback((text: string, meta = '', durationMs = 7000) => {
    setBubble({ text, meta, visible: true })
    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    if (durationMs > 0) {
      bubbleTimerRef.current = window.setTimeout(() => {
        setBubble((prev) => ({ ...prev, visible: false }))
      }, durationMs)
    }
  }, [])

  const stopSpeechAndQueue = useCallback(() => {
    queueTokenRef.current += 1
    speechAbort.current?.abort()
    speechAbort.current = null
    sound.current?.pause()
    sound.current = null
    petRef.current?.stopAudio()
    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    setBubble(prev => ({ ...prev, visible: false }))
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
    }
    setSynthesizing(false)
    setSpeakingNow(false)
  }, [])

  // Voice remains available when the single-file editor has no Cubism scripts.
  const playVoice = useCallback(async (blob: Blob, emotion: string, signal: AbortSignal) => {
    if (signal.aborted) return
    setSpeakingNow(true)
    try {
      if (petRef.current) {
        await petRef.current.playAudioBlob(blob, emotion)
        return
      }
      const src = URL.createObjectURL(blob)
      const audio = new Audio(src)
      sound.current = audio
      try {
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve()
          audio.onerror = () => reject(new Error('音频无法播放'))
          signal.addEventListener('abort', () => resolve(), { once: true })
          void audio.play().catch(reject)
        })
      } finally {
        URL.revokeObjectURL(src)
        if (sound.current === audio) sound.current = null
      }
    } finally {
      setSpeakingNow(false)
    }
  }, [])

  const playSample = useCallback(
    async (sample: SampleItem) => {
      if (!voiceEnabledRef.current) {
        petRef.current?.setEmotion(sample.emotion)
        showBubble(sample.text, '静音模式 · 仅表情互动', 4500)
        return
      }
      stopSpeechAndQueue()
      speechAbort.current = new AbortController()
      const { signal } = speechAbort.current
      try {
        showBubble(sample.text, `即时样本 · ${sample.title}`, 10000)
        const resp = await request(sample.url, { signal })
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const blob = await resp.blob()
        await playVoice(blob, sample.emotion, signal)
      } catch (e) {
        if (signal.aborted) return
        const msg = e instanceof Error ? e.message : String(e)
        showBubble(`播放失败：${msg}`, '错误', 4000)
      }
    },
    [request, playVoice, showBubble, stopSpeechAndQueue],
  )

  const requestSingleSentenceAudio = useCallback(
    async (sentence: string, preset: string, instruct: string, signal: AbortSignal) => {
      const chosen = rvcModels.find((m) => m.model_path === selectedModelPath)
      const payload = {
        text: sentence,
        preset,
        instruct,
        backend: ttsBackend,
        model_path: chosen?.model_path || '',
        index_path: chosen?.index_path || '',
        index_rate: ttsIndexRate,
        target_f0: ttsTargetF0,
        pitch: 'auto',
        use_cache: true,
      }
      const resp = await request('/api/tts', { signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return {
        blob: await resp.blob(),
        cacheHit: resp.headers.get('X-Cache-Hit') === '1',
        pitchShift: Number(resp.headers.get('X-Pitch-Shift') || '0'),
        timingMs: Number(resp.headers.get('X-Timing-Ms') || '0'),
        emotion: resp.headers.get('X-Emotion') || 'happy',
      }
    },
    [request, rvcModels, selectedModelPath, ttsBackend, ttsIndexRate, ttsTargetF0],
  )

  const synthAndSpeak = useCallback(
    async (override?: { text?: string; preset?: string; instruct?: string }) => {
      const rawText = (override?.text ?? ttsText).trim()
      if (!rawText) return
      stopSpeechAndQueue()
      const token = queueTokenRef.current

      const preset = override?.preset ?? ttsPreset
      const presetMeta = presets.find((p) => p.id === preset)
      const fallbackEmotion = presetMeta?.emotion ?? 'happy'
      const instruct = override?.instruct ?? ttsInstruct.trim()

      if (!voiceEnabledRef.current) {
        petRef.current?.setEmotion(fallbackEmotion)
        showBubble('语音功能已在设置中关闭，可在「AI 助手 → 桌宠与语音」重新开启。', '语音已关闭', 4500)
        return
      }

      speechAbort.current = new AbortController()
      const { signal } = speechAbort.current

      let spokenText = rawText
      let effectivePreset = preset
      let translatedTag = ''
      const alreadyJapanese = /[\u3040-\u30ff]/.test(rawText)
      if (autoTranslateJaRef.current && !alreadyJapanese) {
        if (isAssistantConfigured()) {
          setSynthesizing(true)
          setSynthStatus('正在自动转为自然日语…')
          petRef.current?.setEmotion('gentle')
          showBubble('（正在转为自然日语…）', '自动转日语', 0)
          try {
            const jaText = await translateTextToSpokenJapanese(rawText, signal)
            if (queueTokenRef.current !== token || signal.aborted) return
            if (jaText) {
              spokenText = jaText
              effectivePreset = toJapanesePreset(preset)
              translatedTag = '日译 · '
            }
          } catch {
            if (queueTokenRef.current !== token || signal.aborted) return
            setSynthStatus('自动转日语失败，已改用原文朗读…')
          }
        } else {
          setSynthStatus('未填写 AI Key，按原文朗读（填入 DeepSeek 等 Key 后自动转日语）')
        }
      }

      if (!companionOnline) {
        setSynthesizing(false)
        const lang = /[\u3040-\u30ff]/.test(spokenText) ? 'ja' : 'zh'
        const speech = window.speechSynthesis
        // Chromium may populate the local voice list asynchronously on first use.
        if (speech && !speech.getVoices().length) {
          await new Promise<void>(resolve => {
            const ready = () => {
              clearTimeout(timer)
              speech.removeEventListener('voiceschanged', ready)
              resolve()
            }
            const timer = window.setTimeout(ready, 1000)
            speech.addEventListener('voiceschanged', ready)
          })
          if (queueTokenRef.current !== token) return
        }
        const voice = speech?.getVoices().find(v => v.localService && v.lang.startsWith(lang))
        if (!voice) {
          setSynthStatus('未找到匹配的本机语音，请连接本地伴侣。')
          showBubble(spokenText, '未找到本机语音，请在设置中连接本地伴侣。')
          return
        }
        petRef.current?.setEmotion(fallbackEmotion)
        showBubble(spokenText, `${translatedTag}浏览器本机语音`)
        const utterance = new SpeechSynthesisUtterance(spokenText)
        utterance.voice = voice
        utterance.lang = voice.lang
        utterance.onerror = () => {
          if (queueTokenRef.current === token) showBubble('本机朗读失败，请检查语音设置。')
        }
        window.speechSynthesis.speak(utterance)
        return
      }

      setSynthesizing(true)
      setSynthStatus(`${translatedTag}正在智能分句并合成…`)
      petRef.current?.setEmotion('gentle')
      showBubble(translatedTag ? spokenText : '（正在准备声音…）', `${translatedTag}${ttsBackend} → RVC`, 0)

      try {
        // Step 1: Split long Markdown/multi-sentence text cleanly on companion backend
        let sentences = [spokenText]
        if (spokenText.length > 42 || spokenText.includes('\n')) {
          try {
            const splitResp = await request('/api/split-sentences', { signal,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: spokenText, max_chars: 78 }),
            })
            if (splitResp.ok) {
              const splitData = (await splitResp.json()) as { sentences?: string[] }
              if (splitData.sentences?.length) sentences = splitData.sentences
            }
          } catch {
            // Fall back to single chunk if split endpoint unavailable
          }
        }
        if (queueTokenRef.current !== token) return

        // Step 2: Pipelined playback — pre-fetch sentence i+1 while sentence i is playing!
        let nextPromise: ReturnType<typeof requestSingleSentenceAudio> | null =
          requestSingleSentenceAudio(sentences[0], effectivePreset, instruct, signal)

        for (let i = 0; i < sentences.length; i++) {
          if (queueTokenRef.current !== token || !nextPromise) break
          const current = await nextPromise
          if (queueTokenRef.current !== token) break

          // Immediately kick off synthesis of sentence i+1 while sentence i plays
          nextPromise =
            i + 1 < sentences.length
              ? requestSingleSentenceAudio(sentences[i + 1], effectivePreset, instruct, signal)
              : null
          // Prefetch can reject before playback ends. The next await still surfaces the error.
          void nextPromise?.catch(() => undefined)

          const queueTag = sentences.length > 1 ? `[${i + 1}/${sentences.length}] ` : ''
          const metaStr =
            `${translatedTag}${queueTag}${current.cacheHit ? '缓存秒播' : `${(current.timingMs / 1000).toFixed(1)}s 实时合成`}` +
            ` · 移调 ${current.pitchShift >= 0 ? '+' : ''}${current.pitchShift}st`
          setSynthStatus(`朗读中：${metaStr}`)
          showBubble(sentences[i], metaStr, 12000)

          await playVoice(current.blob, current.emotion || fallbackEmotion, signal)
        }

        if (queueTokenRef.current === token) {
          setSynthStatus(`完成（${translatedTag}共 ${sentences.length} 句）`)
        }
      } catch (err) {
        if (queueTokenRef.current === token) {
          const msg = err instanceof Error ? err.message : String(err)
          setSynthStatus(`合成失败：${msg}`)
          showBubble(`合成失败：${msg}`, '错误', 5500)
        }
      } finally {
        if (queueTokenRef.current === token) {
          setSynthesizing(false)
        }
      }
    },
    [
      request,
      playVoice,
      companionOnline,
      presets,
      requestSingleSentenceAudio,
      showBubble,
      stopSpeechAndQueue,
      ttsBackend,
      ttsInstruct,
      ttsPreset,
      ttsText,
    ],
  )

  const playSampleById = useCallback(
    (id: string, fallbackText: string, fallbackPreset: string, fallbackEmotion = 'happy') => {
      if (!voiceEnabledRef.current) {
        petRef.current?.setEmotion(fallbackEmotion)
        showBubble(fallbackText, '静音模式', 4000)
        return
      }
      const hit = samplesRef.current.find((s) => s.id === id)
      if (hit && companionOnline) {
        void playSample(hit)
      } else {
        void synthAndSpeak({ text: fallbackText, preset: fallbackPreset })
      }
    },
    [companionOnline, playSample, showBubble, synthAndSpeak],
  )

  useImperativeHandle(
    ref,
    () => ({
      speakText(text: string, preset?: string) {
        const cleaned = text.trim()
        if (!cleaned) return
        if (!voiceEnabledRef.current) {
          petRef.current?.setEmotion('gentle')
          showBubble('语音功能已在设置中关闭，可在「AI 助手 → 桌宠与语音」重新开启。', '语音已关闭', 4500)
          return
        }
        const autoPreset = preset || (/[\u3040-\u30ff]/.test(cleaned) ? 'genki_ja' : 'genki')
        setTtsText(cleaned)
        setTtsPreset(autoPreset)
        void synthAndSpeak({ text: cleaned, preset: autoPreset })
      },
      celebrateSave() {
        if (!saveCelebrate) return
        playSampleById('ja_save', '文档已保存，休息一下吧～', 'genki', 'happy')
      },
      onEditorKeyDown(key: string) {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !typingReact || !petRef.current) return
        petRef.current.pulseTypingKey(key)
      },
      onAssistantStatus(status, mode) {
        if (status === 'generating') {
          petRef.current?.setEmotion('gentle')
          if (!petRef.current?.isSpeaking) {
            const msg = mode === 'ask'
              ? '正在思考你的问题…'
              : mode === 'check'
                ? '正在核查推导步骤…'
                : '正在整理润色建议…'
            showBubble(msg, 'AI 助手联动', 0)
          }
        } else if (status === 'ready') {
          petRef.current?.setEmotion('happy')
          if (!petRef.current?.isSpeaking) {
            const msg = mode === 'ask'
              ? '回答整理好啦，看看右侧面板吧～'
              : mode === 'check'
                ? '推导诊断整理好啦！'
                : '润色建议已生成，可以逐条查看～'
            showBubble(msg, 'AI 助手联动', 4500)
          }
        } else if (status === 'error') {
          petRef.current?.setEmotion('pout')
          if (!petRef.current?.isSpeaking) {
            showBubble('AI 请求出了点小状况，请检查配置或稍后重试。', 'AI 助手联动', 4500)
          }
        } else {
          petRef.current?.setEmotion('gentle')
          if (!petRef.current?.isSpeaking) {
            showBubble('已停止本次 AI 生成。', 'AI 助手联动', 2500)
          }
        }
      },
    }),
    [playSampleById, saveCelebrate, showBubble, synthAndSpeak, typingReact],
  )

  // Companion server refresh & model scanning
  const scanModels = useCallback(
    async (dirOverride?: string, showFeedback = false) => {
      try {
        const q = cleanLocalPath(dirOverride ?? scanDir)
        const url = q
          ? `/api/models?scan_dir=${encodeURIComponent(q)}`
          : `/api/models`
        const res = await (await request(url)).json()
        if (!q && res.scan_dir) setScanDir(res.scan_dir)
        const list: RvcModelItem[] = Array.isArray(res.models) ? res.models : []
        setRvcModels(list)
        if (list.length) {
          const cur = (res.current_model || '').toLowerCase()
          const matched = list.find((m) => m.model_path.toLowerCase() === cur)
          const chosen = matched || list[0]
          setSelectedModelPath(chosen.model_path)
          if (showFeedback && !matched) {
            void request('/api/models/select', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model_path: chosen.model_path, index_path: chosen.index_path }),
            }).catch(() => undefined)
          }
          if (showFeedback) {
            setScanStatus(`已扫描到 ${list.length} 个模型：${chosen.name}${chosen.index_path ? ' (+index)' : ''}`)
          }
        } else {
          setSelectedModelPath('')
          if (showFeedback) {
            setScanStatus(res.dir_exists === false ? '该目录不存在，请检查路径是否正确。' : '目录内未找到 .pth 模型文件。')
          }
        }
        return list
      } catch {
        if (showFeedback) {
          setScanStatus('扫描失败，请确认本地伴侣服务（127.0.0.1:8765）已启动。')
        }
        return []
      }
    },
    [request, scanDir],
  )

  const disconnect = useCallback(() => {
    connection.current?.abort()
    stopSpeechAndQueue()
    setCompanionOnline(false)
    setPresets([])
    setSamples([])
    samplesRef.current = []
    setRvcModels([])
    setSelectedModelPath('')
    setScanStatus('')
    setCacheStats(null)
  }, [stopSpeechAndQueue])

  const handleVoiceToggle = useCallback(
    (enabled: boolean) => {
      setVoiceEnabled(enabled)
      if (!enabled) {
        stopSpeechAndQueue()
        setLipLevel(0)
      }
    },
    [stopSpeechAndQueue],
  )

  const refreshCompanion = useCallback(async (overrideScanDir?: string) => {
    const cleanedOverride = overrideScanDir ? cleanLocalPath(overrideScanDir) : ''
    disconnect()
    const controller = new AbortController()
    connection.current = controller
    setCompanionOnline(null)
    try {
      const health = await (await request('/api/health')).json()
      if (controller.signal.aborted) return
      if (!health.ok) throw new Error('伴侣未就绪')
      setCompanionGpu(health.gpu ? String(health.gpu).replace('NVIDIA GeForce ', '') : 'CPU')
      if (typeof health.cache_files === 'number') {
        setCacheStats({ files: health.cache_files, mb: Number(health.cache_mb || 0) })
      }

      let directory = cleanedOverride
      if (cleanedOverride) {
        try {
          await request('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scan_dir: cleanedOverride }),
          })
        } catch {
          // ignore config save errors on older companion
        }
      } else {
        try {
          const cfg = await (await request('/api/config')).json()
          if (cfg.scan_dir) directory = cfg.scan_dir
        } catch {
          // Older companion without /api/config
        }
      }

      if (controller.signal.aborted) return
      const pRes = await (await request('/api/presets')).json()
      if (controller.signal.aborted) return
      setPresets(Array.isArray(pRes.presets) ? pRes.presets : [])

      const sRes = await (await request('/api/samples')).json()
      if (controller.signal.aborted) return
      const sList: SampleItem[] = Array.isArray(sRes.samples) ? sRes.samples : []
      setSamples(sList)
      samplesRef.current = sList

      if (directory) setScanDir(directory)
      await scanModels(directory, Boolean(cleanedOverride))
      if (!controller.signal.aborted) setCompanionOnline(true)
    } catch {
      if (!controller.signal.aborted) {
        disconnect()
        if (cleanedOverride) setScanStatus('无法连接本地伴侣，请确认服务已启动（127.0.0.1:8765）。')
        showBubble('无法连接本地伴侣，请检查服务及本机地址。')
      }
    }
  }, [disconnect, request, scanModels, showBubble])

  const handleScanDirectory = useCallback(async () => {
    const cleaned = cleanLocalPath(scanDir)
    setScanDir(cleaned)
    setScanStatus('正在扫描目录…')
    if (!companionOnline) {
      await refreshCompanion(cleaned)
      return
    }
    try {
      if (cleaned) {
        await request('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scan_dir: cleaned }),
        })
      }
    } catch {
      // ignore
    }
    await scanModels(cleaned, true)
  }, [companionOnline, refreshCompanion, request, scanDir, scanModels])

  const onSample = useRef(playSample)
  useEffect(() => { onSample.current = playSample }, [playSample])

  // Lazy-initialize Cubism 5 + Pixi controller when widget is opened
  useEffect(() => {
    if (!open) return
    let cancelled = false

    void (async () => {
      try {
        if (!offlineFile && !petRef.current && canvasRef.current) {
          setLoadingMsg('正在初始化 Live2D Cubism 5 引擎…')
          const Controller = await loadLive2DRuntime()
          if (cancelled || !canvasRef.current) return
          const instance = new Controller(canvasRef.current, {
            onProgress(msg) {
              if (!cancelled) setLoadingMsg(msg)
            },
            onModelLoaded(info) {
              if (cancelled) return
              setModelInfo(info)
              setActiveAccessories(info.activeAccessories)
              setActiveIdleMotion(info.activeIdleMotion || '')
              petRef.current?.setViewTransform(1.0, 0)
              setScale(1.0)
              setOffsetY(0)
              petRef.current?.setEmotion('gentle')
              showBubble(
                '模型已就绪！选中正文拖到我身上就能向 AI 提问哦～',
                `已加载 ${info.name}（Cubism ${info.mocVersion} · ${info.maskCount}遮罩/${info.maskBuffers}缓冲 · ${info.moods.length}表情）`,
                5500,
              )
            },
            onMoodChange(mood) {
              if (!cancelled) setActiveMood(mood)
            },
            onAccessoriesChange(list) {
              if (!cancelled) setActiveAccessories(list)
            },
            onIdleMotionChange(motionName) {
              if (!cancelled) setActiveIdleMotion(motionName)
            },
            onLipLevel(level) {
              if (!cancelled) setLipLevel(level)
            },
            onTransformChange(nextScale, nextOffsetY) {
              if (!cancelled) {
                setScale(Number(nextScale.toFixed(2)))
                setOffsetY(Math.round(nextOffsetY))
              }
            },
            onTap() {
              const list = samplesRef.current
              if (voiceEnabledRef.current && list.length) {
                const pick = list[Math.floor(Math.random() * list.length)]
                void onSample.current(pick)
              } else {
                petRef.current?.setEmotion('excited')
                showBubble('你好呀，需要帮忙吗？', '点击互动', 3500)
              }
            },
            onSpeechEnd() {
              window.setTimeout(() => {
                if (petRef.current && !petRef.current.isSpeaking) {
                  petRef.current.setEmotion('gentle')
                }
              }, 900)
            },
          })
          petRef.current = instance
          setEngineReady(true)
          setLoadingMsg('')

          // 1. Auto-restore model immediately when reopened in the same page session (zero extra click!)
          let restored = false
          if (sessionModelSource) {
            setAutoRestoring(true)
            try {
              if (sessionModelSource.kind === 'handle') {
                lastDirHandleRef.current = sessionModelSource.handle
                lastFilesRef.current = null
                await instance.loadFromDirectoryHandle(sessionModelSource.handle, {
                  maxTextureSize: maxTexRef.current,
                })
                restored = true
              } else if (sessionModelSource.files.length) {
                lastFilesRef.current = sessionModelSource.files
                lastDirHandleRef.current = null
                await instance.loadFromFileList(sessionModelSource.files, {
                  maxTextureSize: maxTexRef.current,
                })
                restored = true
              }
            } catch {
              sessionModelSource = null
            } finally {
              if (!cancelled) setAutoRestoring(false)
            }
          }

          // 2. Check IndexedDB for remembered local folder handle; if permission is already granted, auto-load directly!
          try {
            const remembered = await instance.getRememberedDirectory()
            if (!cancelled && remembered) {
              setRememberedDir(remembered)
              if (!restored && typeof remembered.handle.queryPermission === 'function') {
                const perm = await remembered.handle.queryPermission({ mode: 'read' })
                if (!cancelled && perm === 'granted') {
                  setAutoRestoring(true)
                  try {
                    sessionModelSource = { kind: 'handle', handle: remembered.handle, name: remembered.name }
                    lastDirHandleRef.current = remembered.handle
                    lastFilesRef.current = null
                    await instance.loadFromDirectoryHandle(remembered.handle, {
                      maxTextureSize: maxTexRef.current,
                    })
                  } catch {
                    // Fall back to manual button if directory moved
                  } finally {
                    if (!cancelled) setAutoRestoring(false)
                  }
                }
              }
            }
          } catch {
            // IndexedDB unavailable
          }
        }
      } catch {
        if (!cancelled) {
          setLoadingMsg('')
          setEngineError('Live2D 引擎不可用，请检查网络与 WebGL 后重新打开。仍可使用语音朗读。')
        }
      }
    })()

    return () => {
      cancelled = true
      drag.current?.abort()
      connection.current?.abort()
      stopSpeechAndQueue()
      if (petRef.current) {
        petRef.current.destroy()
        petRef.current = null
      }
      setModelInfo(null)
    }
  }, [open, offlineFile, showBubble, stopSpeechAndQueue])

  // Keep Pixi canvas synced when dock size changes
  useEffect(() => {
    if (!petRef.current) return
    const id = requestAnimationFrame(() => petRef.current?.resize())
    return () => cancelAnimationFrame(id)
  }, [dock.width, dock.height])

  const loadLocalFolder = useCallback(
    async (files: FileList | File[], texCap = maxTex) => {
      if (!petRef.current) return
      try {
        const list = Array.from(files)
        lastFilesRef.current = list
        lastDirHandleRef.current = null
        sessionModelSource = { kind: 'files', files: list }
        await petRef.current.loadFromFileList(list, { maxTextureSize: texCap })
      } catch (err) {
        setLoadingMsg('')
        showBubble(
          `加载本地 Live2D 失败：${err instanceof Error ? err.message : String(err)}`,
          '错误',
          6000,
        )
      }
    },
    [maxTex, showBubble],
  )

  const pickPersistentFolder = useCallback(async () => {
    if (!petRef.current) return
    if (petRef.current.supportsDirectoryPicker()) {
      try {
        const picked = await petRef.current.pickAndRememberDirectory()
        setRememberedDir(picked)
        lastDirHandleRef.current = picked.handle
        lastFilesRef.current = null
        sessionModelSource = { kind: 'handle', handle: picked.handle, name: picked.name }
        await petRef.current.loadFromDirectoryHandle(picked.handle, { maxTextureSize: maxTex })
      } catch (err) {
        // User canceled directory picker -> ignore AbortError
        if (err instanceof DOMException && err.name === 'AbortError') return
        setLoadingMsg('')
        showBubble(
          `读取本地目录失败：${err instanceof Error ? err.message : String(err)}`,
          '错误',
          5000,
        )
      }
    } else {
      fileInputRef.current?.click()
    }
  }, [maxTex, showBubble])

  const restoreRememberedFolder = useCallback(
    async (texCap = maxTex) => {
      if (!petRef.current || !rememberedDir) return
      try {
        lastDirHandleRef.current = rememberedDir.handle
        lastFilesRef.current = null
        sessionModelSource = { kind: 'handle', handle: rememberedDir.handle, name: rememberedDir.name }
        await petRef.current.loadFromDirectoryHandle(rememberedDir.handle, {
          maxTextureSize: texCap,
        })
      } catch (err) {
        setLoadingMsg('')
        showBubble(
          `恢复上次目录失败：${err instanceof Error ? err.message : String(err)}`,
          '错误',
          5500,
        )
      }
    },
    [maxTex, rememberedDir, showBubble],
  )

  const handleDrop = useCallback(
    async (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      e.stopPropagation()
      setDragMode('none')

      // Check for dropped file/folder entries first (Local Live2D model folder import)
      const items = Array.from(e.dataTransfer.items || [])
      const hasFileItem = items.some((item) => item.kind === 'file')
      if (hasFileItem) {
        if (!petRef.current) return
        const entries = items.map((item) => item.webkitGetAsEntry?.())
        try {
          const collected: File[] = []
          for (const entry of entries) if (entry) collected.push(...await collectDroppedEntries(entry))
          if (collected.length) await loadLocalFolder(collected)
          else showBubble('请选择包含 model3.json 的完整文件夹。')
        } catch {
          showBubble('无法读取目录，请检查文件权限。')
        }
        return
      }

      // Otherwise treat dragged selected text from the editor as a Drag-to-Ask AI question!
      const droppedText = (e.dataTransfer.getData('text/plain') || '').trim()
      if (droppedText && onDropTextToAsk) {
        petRef.current?.setEmotion('excited')
        showBubble('收到选中内容啦！请在右侧输入想问的问题～', '拖入提问', 4500)
        onDropTextToAsk(droppedText)
      }
    },
    [loadLocalFolder, onDropTextToAsk, showBubble],
  )

  // Whole-dock drag-to-move handler
  const startDockMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      e.stopPropagation()
      setDraggingDock(true)
      const startX = e.clientX
      const startY = e.clientY
      const startRight = dock.right
      const startBottom = dock.bottom

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX
        const dy = ev.clientY - startY
        setDock((prev) => ({
          ...prev,
          right: Math.max(8, Math.min(window.innerWidth - prev.width - 8, startRight - dx)),
          bottom: Math.max(54, Math.min(window.innerHeight - prev.height - 50, startBottom - dy)),
        }))
      }
      const onUp = () => {
        setDraggingDock(false)
        drag.current?.abort()
      }
      drag.current?.abort()
      drag.current = new AbortController()
      const { signal } = drag.current
      window.addEventListener('pointermove', onMove, { signal })
      window.addEventListener('pointerup', onUp, { signal })
      window.addEventListener('pointercancel', onUp, { signal })
    },
    [dock.bottom, dock.right],
  )

  // Top-left corner resize handler
  const startDockResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      e.stopPropagation()
      setDraggingDock(true)
      const startX = e.clientX
      const startY = e.clientY
      const startW = dock.width
      const startH = dock.height

      const onMove = (ev: PointerEvent) => {
        const dx = startX - ev.clientX
        const dy = startY - ev.clientY
        setDock((prev) => ({
          ...prev,
          width: Math.max(240, Math.min(540, startW + dx)),
          height: Math.max(280, Math.min(700, startH + dy)),
        }))
      }
      const onUp = () => {
        setDraggingDock(false)
        drag.current?.abort()
      }
      drag.current?.abort()
      drag.current = new AbortController()
      const { signal } = drag.current
      window.addEventListener('pointermove', onMove, { signal })
      window.addEventListener('pointerup', onUp, { signal })
      window.addEventListener('pointercancel', onUp, { signal })
    },
    [dock.height, dock.width],
  )

  if (!open) return null

  const effectiveRight = drawerOpen ? Math.max(dock.right, 464) : dock.right

  const settingsContent = (
    <div className="db-pet-panel" data-pet-settings-panel>
      {/* 1. Live2D Model & Editor Companion Options */}
      <div className="db-pet-card">
        <div className="db-pet-card__title">
          <span>1. 本地 Live2D 模型（自备导入）</span>
          <div style={{ display: 'flex', gap: 5 }}>
            <button
              type="button"
              className="db-pet-btn"
              disabled={!engineReady}
              onClick={() => void pickPersistentFolder()}
            >
              导入模型
            </button>
            <button
              type="button"
              className="db-pet-btn"
              onClick={() => {
                setDock(DEFAULT_DOCK)
                petRef.current?.setViewTransform(1.0, 0)
                setScale(1.0)
                setOffsetY(0)
              }}
            >
              重置位置
            </button>
            <button
              type="button"
              className="db-pet-btn"
              title="隐藏 Live2D 桌宠浮窗"
              onClick={() => {
                onCloseDrawer()
                onClose()
              }}
            >
              隐藏桌宠
            </button>
          </div>
        </div>
        {modelInfo ? (
          <div className="db-pet-hint" data-pet-model-info>
            已加载：{modelInfo.name}（MOC3 v{modelInfo.mocVersion} · {modelInfo.textures}{' '}
            贴图{modelInfo.downscaledCount ? ` · 降采样 ${modelInfo.downscaledCount} 张` : ''}{' '}
            · {modelInfo.maskCount} 遮罩/{modelInfo.maskBuffers} 缓冲 ·{' '}
            {modelInfo.moods.length} 表情）
          </div>
        ) : (
          <div className="db-pet-hint">
            支持导入任意含 <code>model3.json</code> 的本地文件夹（Cubism 4/5），文件仅在浏览器本地读取。
          </div>
        )}
        <div className="db-pet-row">
          <div className="db-pet-field">
            <label htmlFor="pet-field-1">超大贴图降采样</label>
            <select
              id="pet-field-1"
              value={maxTex}
              onChange={(e) => {
                const next = Number(e.target.value)
                setMaxTex(next)
                if (lastDirHandleRef.current) void restoreRememberedFolder(next)
                else if (lastFilesRef.current) void loadLocalFolder(lastFilesRef.current, next)
              }}
            >
              <option value={2048}>2048px（推荐省显存）</option>
              <option value={4096}>4096px（高清）</option>
              <option value={1024}>1024px（极速）</option>
              <option value={0}>原图不缩放</option>
            </select>
          </div>
          <div className="db-pet-field">
            <label htmlFor="pet-field-2">缩放倍率 ({scale.toFixed(2)}x)</label>
            <input
              id="pet-field-2"
              type="range"
              min={0.5}
              max={2.4}
              step={0.05}
              value={scale}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                setScale(v)
                petRef.current?.setViewTransform(v, undefined)
              }}
            />
          </div>
        </div>
        <div className="db-pet-field">
          <label htmlFor="pet-field-3">上下位置微调 ({offsetY}px)</label>
          <input
            id="pet-field-3"
            type="range"
            min={-260}
            max={260}
            step={5}
            value={offsetY}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              setOffsetY(v)
              petRef.current?.setViewTransform(undefined, v)
            }}
          />
        </div>
        <div className="db-pet-toggle-row">
          <label>
            <input
              type="checkbox"
              checked={saveCelebrate}
              onChange={(e) => setSaveCelebrate(e.target.checked)}
            />
            保存文档时互动反馈
          </label>
          <label>
            <input
              type="checkbox"
              checked={typingReact}
              onChange={(e) => setTypingReact(e.target.checked)}
            />
            打字按键陪伴反馈
          </label>
        </div>
      </div>

      {/* 2. Expressions, Motions & Accessories */}
      <div className="db-pet-card">
        <div className="db-pet-card__title">
          <span>2. 表情、动作与部件开关（自动扫描目录）</span>
          <button
            type="button"
            className="db-pet-btn"
            onClick={() => petRef.current?.setMood(null)}
          >
            还原表情
          </button>
        </div>
        <div className="db-pet-field">
          <label>快捷互动</label>
          <div className="db-pet-chips">
            <button
              type="button"
              className="db-pet-btn db-pet-btn--soft"
              onClick={() => playSampleById('ja_excited', '元气满满，继续加油！', 'excited', 'excited')}
            >
              元气
            </button>
            <button
              type="button"
              className="db-pet-btn"
              onClick={() => playSampleById('ja_sajiao', '休息一下，陪我聊聊嘛～', 'sajiao', 'shy')}
            >
              撒娇
            </button>
            <button
              type="button"
              className="db-pet-btn"
              onClick={() => playSampleById('ja_pout', '注意劳逸结合，别太累啦！', 'pout_ja', 'pout')}
            >
              傲娇
            </button>
            {voiceEnabled && (
              <>
                <div className="db-pet-lip" title="实时语音口型电平">
                  <span style={{ width: `${Math.min(100, Math.round(lipLevel * 100))}%` }} />
                </div>
                <button
                  type="button"
                  className="db-pet-btn"
                  title="停止播放并清空队列"
                  onClick={stopSpeechAndQueue}
                >
                  停止朗读
                </button>
              </>
            )}
          </div>
        </div>
        <div className="db-pet-field">
          <label>面部表情</label>
          <div className="db-pet-chips">
            {modelInfo?.moods.length ? (
              modelInfo.moods.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`db-pet-chip${activeMood === name ? ' is-active' : ''}`}
                  title={name}
                  onClick={() => petRef.current?.setMood(activeMood === name ? null : name)}
                >
                  {name.replace(/^星愿-|^表情-/, '')}
                </button>
              ))
            ) : (
              <span className="db-pet-hint">导入 Live2D 模型后自动列出</span>
            )}
          </div>
        </div>
        {Boolean(modelInfo?.motions?.length) && (
          <div className="db-pet-field">
            <label>动作（点选播放 / 切换待机循环）</label>
            <div className="db-pet-chips">
              {modelInfo!.motions.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`db-pet-chip${activeIdleMotion === m ? ' is-active' : ''}`}
                  onClick={() => {
                    if (/showcase/i.test(m)) {
                      petRef.current?.playMotion(m)
                      showBubble(`正在播放展示动作：${m}`, '动作预览', 4000)
                    } else {
                      petRef.current?.setIdleMotion(m)
                      setActiveIdleMotion(m)
                    }
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="db-pet-field">
          <label>部件开关（装饰部件默认已显示，点亮即切换隐藏/显示）</label>
          <div className="db-pet-chips">
            {modelInfo?.accessories.length ? (
              modelInfo.accessories.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`db-pet-chip${activeAccessories.includes(name) ? ' is-active' : ''}`}
                  onClick={() => petRef.current?.toggleAccessory(name)}
                >
                  {name}
                </button>
              ))
            ) : (
              <span className="db-pet-hint">导入 Live2D 模型后自动列出</span>
            )}
          </div>
        </div>
      </div>

      {/* 3. Voice Master Toggle */}
      <div className="db-pet-card">
        <label className="db-pet-voice-switch">
          <span className="db-pet-voice-switch__left">
            <input
              type="checkbox"
              data-pet-voice-toggle
              checked={voiceEnabled}
              onChange={(e) => handleVoiceToggle(e.target.checked)}
            />
            <span>启用语音朗读与本地语音伴侣</span>
          </span>
          <span className={`db-pet-voice-badge${voiceEnabled ? ' is-on' : ''}`}>
            {voiceEnabled ? '已开启' : '已静音'}
          </span>
        </label>
        <div className="db-pet-hint" data-pet-voice-hint>
          {voiceEnabled
            ? '可使用浏览器本机语音，或连接本地 Qwen3-TTS + RVC 伴侣服务朗读正文。'
            : '语音功能已关闭。桌宠保持静音，仅保留模型互动、AI 表情联动与文字气泡反馈。'}
        </div>
        {voiceEnabled && (
          <div className="db-pet-toggle-row">
            <label>
              <input
                type="checkbox"
                data-pet-auto-ja-toggle
                checked={autoTranslateJa}
                onChange={(e) => setAutoTranslateJa(e.target.checked)}
              />
              朗读前自动转为自然日语（复用 AI 服务商 Key）
            </label>
          </div>
        )}
      </div>

      {voiceEnabled && (
        <>
          {/* 4. Local Voice Samples */}
          <div className="db-pet-card">
            <div className="db-pet-card__title">
              <span>3. 本地语音样本</span>
            </div>
            <div className="db-pet-samples">
              {samples.length ? (
                samples.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="db-pet-btn db-pet-sample-btn"
                    title={s.text}
                    onClick={() => void playSample(s)}
                  >
                    <span>{s.title}</span>
                    <small>{s.preset}</small>
                  </button>
                ))
              ) : (
                <span className="db-pet-hint">连接本地语音伴侣后自动读取本地样本</span>
              )}
            </div>
          </div>

          {/* 5. Real-time Qwen3-TTS -> RVC Synthesis (Sentence Queue) */}
          <div className="db-pet-card">
            <div className="db-pet-card__title">
              <span>4. 实时合成（支持长段自动分句队列）</span>
            </div>
            <div className="db-pet-field">
              <label htmlFor="pet-field-4">输入台词（选中正文点悬浮条“朗读”也能直接触发）</label>
              <textarea
                id="pet-field-4"
                rows={2}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
              />
            </div>
            <div className="db-pet-row">
              <div className="db-pet-field">
                <label htmlFor="pet-field-5">语气预设</label>
                <select
                  id="pet-field-5"
                  value={ttsPreset}
                  onChange={(e) => {
                    const next = e.target.value
                    setTtsPreset(next)
                    const meta = presets.find((p) => p.id === next)
                    if (meta) {
                      setTtsIndexRate(meta.default_index_rate)
                      setTtsTargetF0(meta.default_target_f0)
                    }
                  }}
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="db-pet-field">
                <label>语音引擎</label>
                <span className="db-pet-hint">
                  {companionOnline ? '本机 Qwen3-TTS + RVC' : '浏览器本机语音'}
                </span>
              </div>
            </div>
            <div className="db-pet-field">
              <label htmlFor="pet-field-6">自定义语气描述（留空用上方预设）</label>
              <input
                id="pet-field-6"
                type="text"
                value={ttsInstruct}
                placeholder="语速稍慢，语气自然，句间略作停顿"
                onChange={(e) => setTtsInstruct(e.target.value)}
              />
            </div>
            <div className="db-pet-row">
              <div className="db-pet-field">
                <label htmlFor="pet-field-7">Index 比例</label>
                <input
                  id="pet-field-7"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ttsIndexRate}
                  onChange={(e) => setTtsIndexRate(parseFloat(e.target.value) || 0.55)}
                />
              </div>
              <div className="db-pet-field">
                <label htmlFor="pet-field-8">自动校准 F0 (Hz)</label>
                <input
                  id="pet-field-8"
                  type="number"
                  min={150}
                  max={600}
                  step={5}
                  value={ttsTargetF0}
                  onChange={(e) => setTtsTargetF0(parseFloat(e.target.value) || 375)}
                />
              </div>
            </div>
            <button
              type="button"
              className="db-pet-btn db-pet-btn--primary"
              data-pet-synth-btn
              disabled={synthesizing}
              onClick={() => void synthAndSpeak()}
            >
              {synthesizing ? '正在合成朗读中…' : '开始朗读'}
            </button>
            <div className="db-pet-hint" data-pet-synth-status>
              {synthStatus}
            </div>
          </div>

          {/* 6. Companion API, RVC Model & Cache/VRAM */}
          <div className="db-pet-card">
            <div className="db-pet-card__title">
              <span>5. 本地伴侣接口与用户 RVC 模型</span>
              <button
                type="button"
                className="db-pet-btn"
                disabled={companionOnline === null}
                onClick={() => void refreshCompanion()}
              >
                {companionOnline ? '刷新' : '连接本地伴侣'}
              </button>
            </div>
            <div
              className={`db-pet-status${
                companionOnline === true
                  ? ' is-online'
                  : companionOnline === false
                    ? ' is-offline'
                    : ''
              }`}
              role="status"
              data-pet-companion-status
            >
              <span className="db-pet-status__dot" />
              <span>
                {companionOnline === true
                  ? `本地伴侣已连 (${companionGpu})`
                  : companionOnline === false
                    ? '未连接本地伴侣，优先使用浏览器本机语音。'
                    : '检测本地伴侣服务中…'}
              </span>
            </div>
            <div className="db-pet-field">
              <label htmlFor="pet-field-9">本地伴侣服务地址</label>
              <input
                id="pet-field-9"
                type="text"
                value={companionUrl}
                onChange={(e) => {
                  disconnect()
                  setCompanionUrl(e.target.value)
                }}
              />
            </div>
            <div className="db-pet-field">
              <label htmlFor="pet-field-10">本机 RVC 模型目录</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  id="pet-field-10"
                  type="text"
                  style={{ flex: 1 }}
                  placeholder="粘贴本机 .pth / .index 所在目录（自动去引号，按回车扫描）"
                  value={scanDir}
                  onChange={(e) => setScanDir(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void handleScanDirectory()
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={companionOnline === null}
                  className="db-pet-btn"
                  onClick={() => void handleScanDirectory()}
                >
                  扫描模型
                </button>
              </div>
              {scanStatus && (
                <div className="db-pet-hint" role="status" data-pet-scan-status>
                  {scanStatus}
                </div>
              )}
            </div>
            <div className="db-pet-field">
              <label htmlFor="pet-field-11">用户自备 RVC 模型（.pth + .index）</label>
              <select
                id="pet-field-11"
                value={selectedModelPath}
                onChange={(e) => {
                  const nextPath = e.target.value
                  setSelectedModelPath(nextPath)
                  const chosen = rvcModels.find((m) => m.model_path === nextPath)
                  if (chosen) {
                    void request('/api/models/select', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        model_path: chosen.model_path,
                        index_path: chosen.index_path,
                      }),
                    }).catch(() => undefined)
                  }
                }}
              >
                {rvcModels.length ? (
                  rvcModels.map((m) => (
                    <option key={m.model_path} value={m.model_path}>
                      {m.name}
                      {m.index_path ? ' (+index)' : ''}
                    </option>
                  ))
                ) : (
                  <option value="">未扫描到 .pth 模型</option>
                )}
              </select>
            </div>
            {companionOnline && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span className="db-pet-hint">
                  缓存：{cacheStats ? `${cacheStats.files} 条 / ${cacheStats.mb.toFixed(1)} MB` : '—'}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="db-pet-btn"
                    onClick={() => {
                      void request('/api/cache/clear', { method: 'POST' })
                        .then(() => refreshCompanion())
                        .then(() => showBubble('音频缓存已清空～', '缓存管理', 3000))
                        .catch(() => showBubble('伴侣操作失败'))
                    }}
                  >
                    清缓存
                  </button>
                  <button
                    type="button"
                    className="db-pet-btn"
                    onClick={() => {
                      void request('/api/worker/unload', { method: 'POST' })
                        .then(() => refreshCompanion())
                        .then(() => showBubble('已释放 Qwen3-TTS 显存与内存', '显存管理', 3500))
                        .catch(() => showBubble('伴侣操作失败'))
                    }}
                  >
                    释放显存
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )

  return (
    <>
      {createPortal(
        <>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: 'none' }}
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => {
              if (e.target.files?.length) {
                void loadLocalFolder(e.target.files)
              }
            }}
          />

          {/* Floating Draggable & Resizable Live2D Pet Dock */}
          <aside
            className={`db-pet-dock${draggingDock ? ' is-dragging' : ''}`}
            style={{
              right: `clamp(${drawerOpen ? 464 : 8}px, ${effectiveRight}px, 100vw - ${dock.width + 8}px)`,
              bottom: `clamp(54px, ${dock.bottom}px, 100dvh - ${dock.height + 8}px)`,
              width: `${dock.width}px`,
              height: `${dock.height}px`,
            }}
            data-settings={drawerOpen}
            aria-label="Live2D 桌宠"
          >
            <div role="status" aria-hidden={!bubble.visible} className={`db-pet-bubble${bubble.visible ? ' is-visible' : ''}`}>
              <span>{bubble.text}</span>
              {bubble.meta && <span className="db-pet-bubble__meta">{bubble.meta}</span>}
            </div>

            <div
              className={`db-pet-stage${modelInfo ? ' is-loaded' : ''}${dragMode === 'folder' ? ' is-dragover' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const types = Array.from(e.dataTransfer.types || [])
                const isFiles = types.includes('Files')
                if (isFiles) {
                  setDragMode('folder')
                } else if (types.includes('text/plain') || types.includes('text/html')) {
                  e.dataTransfer.dropEffect = 'copy'
                  setDragMode('text')
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragMode('none')
                }
              }}
              onDrop={(e) => void handleDrop(e)}
            >
              <div
                className="db-pet-resize-grip"
                title="拖拽缩放桌宠窗口大小"
                onPointerDown={startDockResize}
              >
                ⤡
              </div>
              <div className={`db-pet-top-actions${!modelInfo || speakingNow || synthesizing ? ' is-pinned' : ''}`}>
                {voiceEnabled && (speakingNow || synthesizing) && (
                  <button
                    type="button"
                    className="db-pet-top-btn"
                    title="停止播放并清空队列"
                    onClick={stopSpeechAndQueue}
                  >
                    停
                  </button>
                )}
                <button
                  type="button"
                  className="db-pet-top-btn"
                  aria-expanded={drawerOpen}
                  data-pet-drawer-toggle
                  title="打开统一 AI 助手与桌宠设置"
                  onClick={onToggleDrawer}
                >
                  设置
                </button>
                <div
                  className="db-pet-move-handle"
                  title="拖拽移动桌宠在屏幕上的位置"
                  onPointerDown={startDockMove}
                >
                  ⋮⋮ 移动
                </div>
              </div>

              {dragMode === 'text' && (
                <div className="db-pet-drop-pill" data-pet-drop-pill>
                  松开即可向 AI 提问
                </div>
              )}

              <canvas ref={canvasRef} className="db-pet-canvas" />

              {!modelInfo && !autoRestoring && (
                <div className="db-pet-empty">
                  <h3>Live2D 桌宠（本地自备模型）</h3>
                  {engineError ? (
                    <p role="status">{engineError}</p>
                  ) : (
                    <>
                      <p>请拖入或选择你自己的 Live2D 模型文件夹（含 model3.json）。模型仅在本机读取。</p>
                      <div className="db-pet-empty__actions">
                        {rememberedDir && (
                          <button
                            type="button"
                            className="db-pet-btn db-pet-btn--primary"
                            data-pet-restore-dir
                            onClick={() => void restoreRememberedFolder()}
                          >
                            恢复上次 ({rememberedDir.name})
                          </button>
                        )}
                        <button
                          type="button"
                          className={`db-pet-btn${rememberedDir ? '' : ' db-pet-btn--primary'}`}
                          disabled={!engineReady}
                          onClick={() => void pickPersistentFolder()}
                        >
                          导入本地文件夹
                        </button>
                      </div>
                    </>
                  )}
                  <p className="db-pet-hint">
                    {!voiceEnabled
                      ? '语音功能已关闭（静音模式） · 选中正文拖到这里可直接问 AI'
                      : companionOnline
                        ? '本地语音伴侣已连接 · 选中正文拖到这里可直接问 AI'
                        : '选中正文拖到这里可直接向 AI 提问，可在设置里配置 Key 或关闭语音。'}
                  </p>
                </div>
              )}

              {loadingMsg && <div className="db-pet-loading">{loadingMsg}</div>}
            </div>
          </aside>
        </>,
        document.body,
      )}
      {drawerOpen && drawerPortalHost ? createPortal(settingsContent, drawerPortalHost) : null}
    </>
  )
})

export default Live2DPetWidget
