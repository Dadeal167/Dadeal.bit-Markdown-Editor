export interface Live2DLoadOptions {
  maxTextureSize?: number
}

export interface Live2DDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  values?: () => AsyncIterableIterator<FileSystemHandle>
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>
}

export interface RememberedLive2DDirectory {
  handle: Live2DDirectoryHandle
  name: string
}

export interface Live2DPetStorageAPI {
  supportsDirectoryPicker(): boolean
  pickAndRememberDirectory(): Promise<RememberedLive2DDirectory>
  getRememberedDirectory(): Promise<RememberedLive2DDirectory | null>
  clearRememberedDirectory(): Promise<void>
}

export interface Live2DModelInfo {
  modelKey: string
  name: string
  mocVersion: number
  textures: number
  downscaledCount: number
  maxTextureSize: number
  maskCount: number
  maskBuffers: number
  moods: string[]
  accessories: string[]
  activeAccessories: string[]
  motions: string[]
  activeIdleMotion: string
}

export interface Live2DPetCallbacks {
  onProgress?: (msg: string) => void
  onModelLoaded?: (info: Live2DModelInfo) => void
  onMoodChange?: (activeMood: string | null) => void
  onAccessoriesChange?: (activeList: string[]) => void
  onMotionPlay?: (motionName: string) => void
  onIdleMotionChange?: (motionName: string) => void
  onLipLevel?: (level: number) => void
  onTransformChange?: (scale: number, offsetY: number) => void
  onTap?: () => void
  onSpeechEnd?: () => void
}

export interface Live2DPetInstance extends Live2DPetStorageAPI {
  userScale: number
  userOffsetX: number
  userOffsetY: number
  activeMood: string | null
  activeIdleMotion: string
  motionNames: string[]
  isSpeaking: boolean
  loadFromFileList(files: FileList | File[], opts?: Live2DLoadOptions): Promise<Live2DModelInfo>
  loadFromDirectoryHandle(
    dirHandle: Live2DDirectoryHandle,
    opts?: Live2DLoadOptions,
  ): Promise<Live2DModelInfo>
  loadFromManifest(
    manifest: { name: string; base_url: string; files: { path: string; size: number }[] },
    baseOrigin: string,
    opts?: Live2DLoadOptions,
  ): Promise<Live2DModelInfo>
  applyTransform(): void
  setViewTransform(scale?: number, offsetY?: number): void
  resetView(): void
  resize(): void
  setMood(name: string | null): void
  setEmotion(emotionTag: string): string | null
  toggleAccessory(name: string): boolean
  playMotion(motionName: string): boolean
  setIdleMotion(motionName: string): boolean
  pulseTypingKey(key?: string): void
  playAudioBlob(blob: Blob, emotionTag?: string): Promise<void>
  stopAudio(): void
  destroy(): void
}

export interface Live2DPetControllerConstructor extends Live2DPetStorageAPI {
  new (canvas: HTMLCanvasElement, callbacks?: Live2DPetCallbacks): Live2DPetInstance
}

declare global {
  interface Window {
    PIXI?: unknown
    Live2DCubismCore?: unknown
    Live2DPetStorage?: Live2DPetStorageAPI
    Live2DPetController?: Live2DPetControllerConstructor
  }
}

let runtimePromise: Promise<Live2DPetControllerConstructor> | null = null

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-live2d-src="${src}"]`)
    if (existing) {
      if (existing.dataset.loaded === '1') {
        resolve()
        return
      }
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error(`加载脚本失败: ${src}`)), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = src
    script.async = false
    script.dataset.live2dSrc = src
    script.addEventListener('load', () => {
      script.dataset.loaded = '1'
      resolve()
    }, { once: true })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('无法加载桌宠组件，请联网后重试。'))
    }, { once: true })
    document.head.appendChild(script)
  })
}

export function loadLive2DRuntime(): Promise<Live2DPetControllerConstructor> {
  if (window.Live2DPetController) return Promise.resolve(window.Live2DPetController)
  if (runtimePromise) return runtimePromise

  // The production shell can live above releases/<id>/assets/. Resolve relative to this chunk.
  const vendor = import.meta.env.DEV ? './live2d-vendor/' : new URL('../live2d-vendor/', new URL(import.meta.url)).href

  runtimePromise = (async () => {
    await loadScript(`${vendor}live2dcubismcore.min.js`)
    await loadScript(`${vendor}pixi.min.js`)
    await loadScript(`${vendor}cubism4.min.js`)
    await loadScript(`${vendor}live2d-pet.js`)
    if (!window.Live2DPetController) {
      throw new Error('Live2DPetController 初始化失败')
    }
    return window.Live2DPetController
  })().catch((err) => {
    runtimePromise = null
    throw err
  })

  return runtimePromise
}
