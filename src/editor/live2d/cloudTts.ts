export type CloudTtsProviderId = 'siliconflow' | 'openai' | 'fish' | 'custom'
export type CloudTtsProtocol = 'openai-speech' | 'fish-tts'

export interface CloudTtsVoiceSuggestion {
  value: string
  label: string
}

export interface CloudTtsPreset {
  id: CloudTtsProviderId
  label: string
  shortLabel: string
  protocol: CloudTtsProtocol
  endpoint: string
  defaultModel: string
  defaultVoice: string
  voiceLabel: string
  voicePlaceholder: string
  voiceSuggestions?: readonly CloudTtsVoiceSuggestion[]
  keyHint: string
  note: string
}

export interface CloudTtsConfig {
  provider: CloudTtsProviderId
  endpoint: string
  model: string
  voice: string
  speed: number
  apiKey: string
}

export interface CloudTtsResult {
  blob: Blob
  timingMs: number
}

const CLOUD_TTS_PREFS_KEY = 'dadealbit-pet-cloud-tts-v1'
const CLOUD_TTS_KEY_SESSION = 'dadealbit-pet-cloud-tts-key-v1'
const MAX_TTS_INPUT_CHARS = 800
const MAX_AUDIO_BYTES = 18 * 1024 * 1024

export const CLOUD_TTS_PRESETS: readonly CloudTtsPreset[] = [
  {
    id: 'siliconflow',
    label: '硅基流动（CosyVoice2 / FishSpeech）',
    shortLabel: '硅基流动',
    protocol: 'openai-speech',
    endpoint: 'https://api.siliconflow.cn/v1/audio/speech',
    defaultModel: 'FunAudioLLM/CosyVoice2-0.5B',
    defaultVoice: 'FunAudioLLM/CosyVoice2-0.5B:anna',
    voiceLabel: '音色（官方预设或自定义 speech: URI）',
    voicePlaceholder: 'FunAudioLLM/CosyVoice2-0.5B:anna',
    voiceSuggestions: [
      { value: 'FunAudioLLM/CosyVoice2-0.5B:anna', label: 'Anna · 温和' },
      { value: 'FunAudioLLM/CosyVoice2-0.5B:claire', label: 'Claire · 轻快' },
      { value: 'FunAudioLLM/CosyVoice2-0.5B:bella', label: 'Bella · 活泼' },
      { value: 'FunAudioLLM/CosyVoice2-0.5B:diana', label: 'Diana · 知性' },
    ],
    keyHint: 'sk-...',
    note: '国内直连，支持中日英自然朗读，可点选官方音色或粘贴自定义克隆音色 URI。',
  },
  {
    id: 'openai',
    label: 'OpenAI（gpt-4o-mini-tts）',
    shortLabel: 'OpenAI',
    protocol: 'openai-speech',
    endpoint: 'https://api.openai.com/v1/audio/speech',
    defaultModel: 'gpt-4o-mini-tts',
    defaultVoice: 'coral',
    voiceLabel: '音色（Voice）',
    voicePlaceholder: 'coral / nova / shimmer / alloy',
    voiceSuggestions: [
      { value: 'coral', label: 'Coral · 活泼' },
      { value: 'nova', label: 'Nova · 温柔' },
      { value: 'shimmer', label: 'Shimmer · 清甜' },
      { value: 'alloy', label: 'Alloy · 沉稳' },
    ],
    keyHint: 'sk-...',
    note: '支持语气描述（instructions），多语种自然朗读。',
  },
  {
    id: 'fish',
    label: 'Fish Audio（二次元 / 克隆声线）',
    shortLabel: 'Fish Audio',
    protocol: 'fish-tts',
    endpoint: 'https://api.fish.audio/v1/tts',
    defaultModel: 'speech-1.6',
    defaultVoice: '',
    voiceLabel: '角色声线 ID（reference_id）',
    voicePlaceholder: '粘贴 Fish Audio 角色模型的 reference_id（留空用默认声线）',
    keyHint: '粘贴 Fish Audio API Key',
    note: '适合二次元与日语声线，复制模型页面中的 reference_id 填入即可。',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容 /v1/audio/speech',
    shortLabel: '自定义兼容',
    protocol: 'openai-speech',
    endpoint: 'http://127.0.0.1:8880/v1/audio/speech',
    defaultModel: 'tts-1',
    defaultVoice: 'alloy',
    voiceLabel: '音色（Voice）',
    voicePlaceholder: 'alloy 或服务端自定义音色名',
    keyHint: '本机 127.0.0.1 可留空；远程 HTTPS 接口填 API Key',
    note: '兼容 Kokoro-FastAPI、GPT-SoVITS 兼容网关、One-API 等任意 /v1/audio/speech 服务。',
  },
] as const

export function cloudTtsPresetFor(provider: CloudTtsProviderId): CloudTtsPreset {
  return CLOUD_TTS_PRESETS.find((item) => item.id === provider) ?? CLOUD_TTS_PRESETS[0]
}

export function defaultCloudTtsConfig(provider: CloudTtsProviderId = 'siliconflow'): CloudTtsConfig {
  const preset = cloudTtsPresetFor(provider)
  return {
    provider: preset.id,
    endpoint: preset.endpoint,
    model: preset.defaultModel,
    voice: preset.defaultVoice,
    speed: 1.0,
    apiKey: '',
  }
}

export function isLocalTtsEndpoint(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
}

export function validateCloudTtsEndpoint(rawUrl: string): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed) throw new Error('请填写云端语音接口地址。')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('接口地址格式不正确，请使用完整 URL。')
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error('接口地址不能包含用户名、密码或片段。')
  }
  const local = isLocalTtsEndpoint(parsed)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new Error('云端语音接口仅允许 HTTPS 地址，或本机 http://127.0.0.1 / localhost。')
  }
  return parsed
}

export function isCloudTtsReady(config: CloudTtsConfig): boolean {
  try {
    const url = validateCloudTtsEndpoint(config.endpoint)
    return isLocalTtsEndpoint(url) || config.apiKey.trim().length > 0
  } catch {
    return false
  }
}

export function loadCloudTtsConfig(): CloudTtsConfig {
  const fallback = defaultCloudTtsConfig('siliconflow')
  let saved: Partial<Omit<CloudTtsConfig, 'apiKey'>> = {}
  try {
    const raw = localStorage.getItem(CLOUD_TTS_PREFS_KEY)
    if (raw) saved = (JSON.parse(raw) ?? {}) as Partial<Omit<CloudTtsConfig, 'apiKey'>>
  } catch {
    saved = {}
  }
  const provider: CloudTtsProviderId =
    saved.provider === 'siliconflow' || saved.provider === 'openai' || saved.provider === 'fish' || saved.provider === 'custom'
      ? saved.provider
      : fallback.provider
  const preset = cloudTtsPresetFor(provider)
  const rawSpeed = Number(saved.speed)
  const speed = Number.isFinite(rawSpeed) ? Math.min(1.5, Math.max(0.6, Math.round(rawSpeed * 20) / 20)) : 1.0
  let apiKey = ''
  try {
    apiKey = sessionStorage.getItem(CLOUD_TTS_KEY_SESSION) ?? ''
  } catch {
    apiKey = ''
  }
  return {
    provider,
    endpoint: typeof saved.endpoint === 'string' && saved.endpoint.trim() ? saved.endpoint.trim() : preset.endpoint,
    model: typeof saved.model === 'string' && saved.model.trim() ? saved.model.trim() : preset.defaultModel,
    voice: typeof saved.voice === 'string' ? saved.voice : preset.defaultVoice,
    speed,
    apiKey,
  }
}

export function saveCloudTtsConfig(config: CloudTtsConfig): void {
  // Never store API Key in localStorage; keep key strictly in sessionStorage.
  try {
    localStorage.setItem(
      CLOUD_TTS_PREFS_KEY,
      JSON.stringify({
        provider: config.provider,
        endpoint: config.endpoint,
        model: config.model,
        voice: config.voice,
        speed: config.speed,
      }),
    )
  } catch {
    // Ignore storage quota errors
  }
  try {
    if (config.apiKey.trim()) {
      sessionStorage.setItem(CLOUD_TTS_KEY_SESSION, config.apiKey)
    } else {
      sessionStorage.removeItem(CLOUD_TTS_KEY_SESSION)
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export function cleanTextForCloudTts(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\1[ \t]*(?=\n|$)/g, '\n')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/(?<!\$)\$(?!\s|\d+(?:[.,]\d+)?(?:\s|$))([^$\n]+?)(?<!\s)\$(?!\$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>)\]]+/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/`+([^`\n]+)`+/g, '$1')
    .replace(/[*~_`]+/g, '')
    .replace(/\|/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

export function splitCloudTtsSentences(text: string, maxChars = 90): string[] {
  const cleaned = cleanTextForCloudTts(text)
  if (!cleaned) return []
  const limit = Math.max(24, Math.min(260, Math.round(maxChars)))
  if (cleaned.length <= limit && !cleaned.includes('\n')) {
    return [/[\p{L}\p{N}]/u.test(cleaned) ? cleaned : cleaned.slice(0, MAX_TTS_INPUT_CHARS)]
  }
  const rawParts: string[] = []
  for (const line of cleaned.split('\n')) {
    const pieces = line
      .split(/(?<=[。！？!?…])|(?<=\.)(?=\s|$)/)
      .map((s) => s.trim())
      .filter(Boolean)
    for (const seg of pieces) {
      if (seg.length <= limit) {
        rawParts.push(seg)
      } else {
        const subClauses = seg
          .split(/(?<=[、，,；;：:])/)
          .map((s) => s.trim())
          .filter(Boolean)
        let buf = ''
        for (const sub of subClauses) {
          if (!buf) {
            buf = sub
          } else if (buf.length + sub.length <= limit) {
            buf += sub
          } else {
            rawParts.push(buf)
            buf = sub
          }
        }
        if (buf) {
          for (let pos = 0; pos < buf.length; pos += limit) {
            rawParts.push(buf.slice(pos, pos + limit).trim())
          }
        }
      }
    }
  }
  const speakable = rawParts.filter((item) => /[\p{L}\p{N}]/u.test(item))
  if (!speakable.length) return [cleaned.slice(0, MAX_TTS_INPUT_CHARS)]

  // Pack short adjacent fragments up to `limit` to minimize Cloud TTS latency & requests
  const packed: string[] = []
  for (const piece of speakable) {
    if (!packed.length) {
      packed.push(piece)
      continue
    }
    const prev = packed[packed.length - 1]
    const sep = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(piece) ? ' ' : ''
    if (prev.length + sep.length + piece.length <= limit) {
      packed[packed.length - 1] = `${prev}${sep}${piece}`
    } else {
      packed.push(piece)
    }
  }
  return packed
}

function summarizeApiError(status: number, bodyText: string): string {
  if (status === 401 || status === 403) return 'API Key 无效或无权限，请检查密钥设置。'
  if (status === 404) return '接口路径不存在，请核对 /v1/audio/speech 或 /v1/tts 地址。'
  if (status === 429) return '请求过于频繁或余额不足（HTTP 429）。'
  let detail = ''
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown }
    const raw =
      typeof parsed?.error === 'string'
        ? parsed.error
        : typeof parsed?.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed?.message === 'string'
            ? parsed.message
            : typeof parsed?.detail === 'string'
              ? parsed.detail
              : ''
    detail = raw.trim().slice(0, 120)
  } catch {
    detail = bodyText.replace(/\s+/g, ' ').trim().slice(0, 100)
  }
  return detail ? `HTTP ${status}：${detail}` : `云端语音接口返回 HTTP ${status}。`
}

export async function synthesizeCloudSpeech(
  config: CloudTtsConfig,
  text: string,
  options?: { instructions?: string; signal?: AbortSignal },
): Promise<CloudTtsResult> {
  const startedAt = performance.now()
  const endpoint = validateCloudTtsEndpoint(config.endpoint)
  const preset = cloudTtsPresetFor(config.provider)
  const key = config.apiKey.trim()
  if (!key && !isLocalTtsEndpoint(endpoint)) {
    throw new Error('请先填入云端语音 API Key。')
  }

  const input = cleanTextForCloudTts(text).slice(0, MAX_TTS_INPUT_CHARS)
  if (!input) throw new Error('没有可供朗读的文本内容。')

  const model = config.model.trim() || preset.defaultModel
  const voice = config.voice.trim() || preset.defaultVoice
  const speed = Number.isFinite(config.speed) ? Math.min(1.5, Math.max(0.6, config.speed)) : 1.0

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'audio/mpeg, audio/wav, audio/ogg, application/octet-stream, */*',
  }
  if (key) headers.Authorization = `Bearer ${key}`

  let payload: Record<string, unknown>
  if (preset.protocol === 'fish-tts') {
    if (model) headers.model = model
    payload = {
      text: input,
      format: 'mp3',
      ...(voice ? { reference_id: voice } : {}),
      ...(Math.abs(speed - 1.0) >= 0.02 ? { prosody: { speed } } : {}),
    }
  } else {
    payload = {
      model,
      input,
      voice: voice || 'alloy',
      response_format: 'mp3',
      speed,
    }
    const inst = options?.instructions?.trim()
    if (inst && config.provider === 'openai') {
      payload.instructions = inst.slice(0, 300)
    }
  }

  const signal = AbortSignal.any(
    [options?.signal, AbortSignal.timeout(45000)].filter((s): s is AbortSignal => !!s),
  )

  let resp: Response
  try {
    resp = await fetch(endpoint.href, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
  } catch (err) {
    if (signal.aborted) throw err
    throw new Error('无法访问云端语音接口（可能是网络断开、地址错误或服务商不支持浏览器跨域 CORS）。')
  }

  if (!resp.ok) {
    let bodyText = ''
    try {
      bodyText = await resp.text()
    } catch {
      bodyText = ''
    }
    throw new Error(summarizeApiError(resp.status, bodyText))
  }

  const ctype = (resp.headers.get('content-type') || '').toLowerCase()
  if (ctype.includes('application/json') || ctype.includes('text/html') || ctype.includes('text/plain')) {
    let bodyText = ''
    try {
      bodyText = await resp.text()
    } catch {
      bodyText = ''
    }
    throw new Error(summarizeApiError(resp.status, bodyText || '返回了非音频数据'))
  }

  const blob = await resp.blob()
  if (!blob.size || blob.size > MAX_AUDIO_BYTES) {
    throw new Error(blob.size ? '返回的音频文件过大。' : '云端语音接口返回了空音频。')
  }

  return {
    blob,
    timingMs: Math.max(1, Math.round(performance.now() - startedAt)),
  }
}
