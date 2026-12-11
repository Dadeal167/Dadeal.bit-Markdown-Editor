/**
 * 截图 / 图片识别公式（OCR → LaTeX）
 * 用户的 API Key 仅存储在当前浏览器 localStorage，请求直接发往用户所选模型接口，不经过任何第三方中转。
 */

export type OcrProviderId = 'zhipu' | 'qwen' | 'siliconflow' | 'gemini' | 'openai' | 'custom'

export interface OcrProviderPreset {
  id: OcrProviderId
  label: string
  protocol: 'openai' | 'gemini'
  endpoint: string
  defaultModel: string
  keyHint: string
}

export const OCR_PROVIDER_PRESETS: OcrProviderPreset[] = [
  {
    id: 'zhipu',
    label: '智谱 BigModel（GLM-4V-Flash）',
    protocol: 'openai',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    defaultModel: 'glm-4v-flash',
    keyHint: '智谱开放平台 API Key（GLM-4V-Flash 有免费额度）',
  },
  {
    id: 'qwen',
    label: '阿里云百炼（通义千问 VL）',
    protocol: 'openai',
    endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    defaultModel: 'qwen-vl-max',
    keyHint: '百炼 DashScope API Key（sk-...）',
  },
  {
    id: 'siliconflow',
    label: '硅基流动（Qwen2.5-VL）',
    protocol: 'openai',
    endpoint: 'https://api.siliconflow.cn/v1/chat/completions',
    defaultModel: 'Qwen/Qwen2.5-VL-72B-Instruct',
    keyHint: 'SiliconFlow API Key（sk-...）',
  },
  {
    id: 'gemini',
    label: 'Google Gemini（2.5 Flash）',
    protocol: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    defaultModel: 'gemini-2.5-flash',
    keyHint: 'Google AI Studio API Key（AIza...）',
  },
  {
    id: 'openai',
    label: 'OpenAI（GPT-4o mini）',
    protocol: 'openai',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    keyHint: 'OpenAI API Key（sk-...）',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容 / 本机 Ollama',
    protocol: 'openai',
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    defaultModel: 'qwen2.5vl:7b',
    keyHint: '本机 Ollama 可留空；远程接口填写对应 API Key',
  },
]

export interface FormulaOcrConfig {
  provider: OcrProviderId
  endpoint: string
  model: string
  apiKey: string
}

const OCR_CONFIG_KEY = 'dadealbit-formula-ocr-v1'

export function presetFor(id: OcrProviderId): OcrProviderPreset {
  return OCR_PROVIDER_PRESETS.find((p) => p.id === id) ?? OCR_PROVIDER_PRESETS[0]
}

export function loadFormulaOcrConfig(): FormulaOcrConfig {
  const fallback = presetFor('zhipu')
  try {
    const raw = localStorage.getItem(OCR_CONFIG_KEY)
    if (!raw) {
      return { provider: fallback.id, endpoint: fallback.endpoint, model: fallback.defaultModel, apiKey: '' }
    }
    const parsed = JSON.parse(raw) as Partial<FormulaOcrConfig>
    const preset = presetFor((parsed.provider as OcrProviderId) || 'zhipu')
    return {
      provider: preset.id,
      endpoint: typeof parsed.endpoint === 'string' && parsed.endpoint.trim() ? parsed.endpoint.trim() : preset.endpoint,
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : preset.defaultModel,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
    }
  } catch {
    return { provider: fallback.id, endpoint: fallback.endpoint, model: fallback.defaultModel, apiKey: '' }
  }
}

export function saveFormulaOcrConfig(config: FormulaOcrConfig): void {
  try {
    localStorage.setItem(OCR_CONFIG_KEY, JSON.stringify(config))
  } catch {
    /* ignore storage errors */
  }
}

export function validateOcrEndpoint(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('接口地址格式不正确，请输入完整的 https:// 网址。')
  }
  const isLocal = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new Error('出于安全考虑，仅支持 https:// 接口或本机 http://127.0.0.1 / localhost 服务。')
  }
  return parsed
}

/** 清洗模型返回的 LaTeX：去掉代码块围栏和首尾 $ / $$ / \[ \] / \( \) */
export function cleanRecognizedLatex(raw: string): string {
  let s = raw.trim()
  const fence = /^```(?:latex|tex|math)?\s*\n?([\s\S]*?)\n?```$/i.exec(s)
  if (fence) s = fence[1].trim()
  if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) {
    s = s.slice(2, -2).trim()
  } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length > 4) {
    s = s.slice(2, -2).trim()
  } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length > 4) {
    s = s.slice(2, -2).trim()
  } else if (s.startsWith('$') && s.endsWith('$') && s.length > 2 && !s.slice(1, -1).includes('$')) {
    s = s.slice(1, -1).trim()
  }
  return s.trim()
}

/** 将大尺寸截图缩放至最长边 1600px 以内，加快识别速度并节省 token */
export async function normalizeOcrImageDataUrl(file: Blob): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('无法读取图片内容'))
    reader.readAsDataURL(file)
  })
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片解码失败，请确认是有效的 PNG/JPG/WebP 图片'))
    el.src = rawUrl
  })
  const maxDim = 1600
  if (img.naturalWidth <= maxDim && img.naturalHeight <= maxDim && file.size <= 1.5 * 1024 * 1024) {
    return rawUrl
  }
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio))
  const ctx = canvas.getContext('2d')
  if (!ctx) return rawUrl
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

const OCR_SYSTEM_PROMPT =
  'You are an accurate mathematical formula OCR engine. Transcribe the mathematical formula(s) in the image into clean, standard KaTeX-compatible LaTeX. Output ONLY the raw LaTeX expression without any explanation, markdown fences, or surrounding $ / $$ delimiters. Use aligned instead of align for multi-line equations.'

export async function recognizeFormulaFromImage(
  imageDataUrl: string,
  config: FormulaOcrConfig,
  signal?: AbortSignal,
): Promise<string> {
  const preset = presetFor(config.provider)
  const parsedUrl = validateOcrEndpoint(config.endpoint)
  const isLocal = parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost'
  if (!config.apiKey.trim() && !isLocal) {
    throw new Error('请先填写对应服务商的 API Key（密钥仅保存在本地浏览器，不会上传到 Dadealbit 服务器）。')
  }
  const model = config.model.trim() || preset.defaultModel

  if (preset.protocol === 'gemini') {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(imageDataUrl)
    if (!match) throw new Error('图片格式不受支持。')
    const base = parsedUrl.href.replace(/\/$/, '')
    const url = `${base}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey.trim())}`
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: OCR_SYSTEM_PROMPT },
              { inline_data: { mime_type: match[1], data: match[2] } },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      }),
    })
    const json = (await resp.json().catch(() => null)) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[]
      error?: { message?: string }
    } | null
    if (!resp.ok) {
      throw new Error(json?.error?.message || `Gemini 识别请求失败（HTTP ${resp.status}）`)
    }
    const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('\n') ?? ''
    const cleaned = cleanRecognizedLatex(text)
    if (!cleaned) throw new Error('未能在图片中识别出有效公式，请尝试裁切清晰一点的截图。')
    return cleaned
  }

  // OpenAI 兼容协议（智谱 / 通义千问 / 硅基流动 / OpenAI / 本机 Ollama）
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`
  }
  const resp = await fetch(parsedUrl.href, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: OCR_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: '请识别这张图片中的数学公式，仅返回标准 LaTeX 代码。' },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ],
        },
      ],
    }),
  })
  const json = (await resp.json().catch(() => null)) as {
    choices?: { message?: { content?: string | { text?: string }[] } }[]
    error?: { message?: string }
  } | null
  if (!resp.ok) {
    throw new Error(json?.error?.message || `公式识别请求失败（HTTP ${resp.status}）`)
  }
  const rawContent = json?.choices?.[0]?.message?.content
  const text = typeof rawContent === 'string'
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent.map((part) => part.text ?? '').join('\n')
      : ''
  const cleaned = cleanRecognizedLatex(text)
  if (!cleaned) throw new Error('未能在图片中识别出有效公式，请尝试裁切清晰一点的截图。')
  return cleaned
}
