/**
 * 用户自己安装的字体。
 *
 * 存哪儿：字体文件（几 MB）放 **IndexedDB**（localStorage 只有 5MB，装不下）；
 * 打开应用时把里面的字体重新注册成 FontFace，所以关掉再打开依然能用。
 * 已实测 file:// 双击版也支持 IndexedDB + FontFace。
 */

export interface CustomFont {
  id: string
  /** 显示名（默认取文件名） */
  name: string
  /** 注册到 CSS 时用的 family 名（带前缀，避免和系统字体重名） */
  family: string
  /** 字节数，界面上显示占用 */
  size: number
  at: number
  /** 字体格式（导出时写进 @font-face 的 format()；老记录没有这个字段） */
  format?: string
  /** MIME（导出时拼 data URL 用；老记录没有这个字段） */
  mime?: string
}

interface StoredFont extends CustomFont {
  data: ArrayBuffer
}

const DB_NAME = 'md-editor-fonts'
const STORE = 'fonts'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => { dbPromise = null }
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error)
    }
    // 另一个标签页占着旧版本时不能一直挂着，否则界面会卡在"正在安装…"
    req.onblocked = () => {
      dbPromise = null
      reject(new Error('另一个标签页正在使用字体库，请关掉它再试'))
    }
  })
  return dbPromise
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T
        const t = db.transaction(STORE, mode)
        const req = run(t.objectStore(STORE))
        req.onsuccess = () => {
          result = req.result
        }
        // 以事务完成（而不是请求成功）为准：写入这时才真正落盘
        t.oncomplete = () => resolve(result)
        t.onerror = () => reject(t.error)
        t.onabort = () => reject(t.error ?? new Error('事务被中止'))
      }),
  )
}

/** 文件名 → 字体名（去掉扩展名，清理不合适字符） */
export function fontNameFromFile(fileName: string): string {
  return fileName.replace(/\.(ttf|otf|woff2?|TTF|OTF|WOFF2?)$/, '').trim().slice(0, 40) || '我的字体'
}

/**
 * 从文件名/类型猜字体格式 —— 只有导出 HTML 时用得到：
 * `@font-face` 里写清楚 `format('truetype')` 能让浏览器少猜一次。
 * 猜不出来也没关系（老记录就没有这两个字段），那时不写 format、MIME 用 octet-stream。
 */
export function fontFormatOf(fileName: string, mime?: string): { format?: string; mime: string } {
  const n = fileName.toLowerCase()
  if (n.endsWith('.ttf')) return { format: 'truetype', mime: 'font/ttf' }
  if (n.endsWith('.otf')) return { format: 'opentype', mime: 'font/otf' }
  if (n.endsWith('.woff2')) return { format: 'woff2', mime: 'font/woff2' }
  if (n.endsWith('.woff')) return { format: 'woff', mime: 'font/woff' }
  return { mime: mime && mime.startsWith('font/') ? mime : 'application/octet-stream' }
}

/** 注册进 document.fonts，这样 CSS 里就能用这个 family */
async function register(family: string, data: ArrayBuffer): Promise<void> {
  const face = new FontFace(family, data)
  await face.load()
  document.fonts.add(face)
}

const PREFIX = 'userfont-'

export async function loadCustomFonts(): Promise<CustomFont[]> {
  const all = await tx<StoredFont[]>('readonly', (s) => s.getAll() as IDBRequest<StoredFont[]>)
  const list: CustomFont[] = []
  for (const f of all) {
    try {
      await register(f.family, f.data)
    } catch {
      /* 某个字体坏了不影响其它 */
    }
    list.push({ id: f.id, name: f.name, family: f.family, size: f.size, at: f.at })
  }
  return list.sort((a, b) => b.at - a.at)
}

export async function addCustomFont(file: File): Promise<CustomFont> {
  const data = await file.arrayBuffer()
  const name = fontNameFromFile(file.name)
  const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  // 同一个名字重复安装时换一个 family，避免旧的缓存混进来
  const family = `${PREFIX}${id}`
  await register(family, data)
  const { format, mime } = fontFormatOf(file.name, file.type)
  const stored: StoredFont = { id, name, family, size: data.byteLength, at: Date.now(), format, mime, data }
  await tx('readwrite', (s) => s.put(stored) as IDBRequest<IDBValidKey>)
  return { id, name, family, size: stored.size, at: stored.at, format, mime }
}

export async function removeCustomFont(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id) as IDBRequest<undefined>)
  // 单次查询剩余字体集合，避免逐条循环全库 getAll() 读取二进制导致 N+1 开销
  let remainingFamilies: Set<string>
  try {
    const all = await tx<StoredFont[]>('readonly', (s) => s.getAll() as IDBRequest<StoredFont[]>)
    remainingFamilies = new Set(all.map((f) => f.family))
  } catch {
    return
  }
  // 把注册过的 FontFace 也摘掉，否则它（连同整个字体二进制）会一直留在内存里
  for (const face of [...document.fonts]) {
    if (face.family.startsWith(PREFIX) && !remainingFamilies.has(face.family)) {
      document.fonts.delete(face)
    }
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 导出网页时把"用户自己装的字体"一起嵌进去。
 *
 * 为什么需要：导出的 HTML 里只写了 `font-family: "userfont-xxx", sans-serif`，
 * 而这个 family **只存在于装它的那台电脑的浏览器里** —— 文件发给别人、或者换台电脑打开，
 * 字就悄悄掉回默认了（实测过：同一份导出文件在自己机器上是楷体、在别人机器上是黑体）。
 * Typora / MarkText 默认也不嵌，但用户自己挑的字体掉包是最容易被当成"你导出坏了"的那种问题。
 *
 * 上限：中文字体动辄 5–20 MB，全嵌进去导出的网页会大到没法发。所以：
 *   · ≤ maxBytes（默认 4 MB）→ 内嵌成 data URL
 *   · 超过 → 不嵌，返回 skipped='too-big'，由界面明确告诉用户"这份太大、没嵌"
 *     （**绝不静默**：宁可让用户知道，也不要他发出去之后才发现字体变了）
 */
export const FONT_EMBED_MAX_BYTES = 4 * 1024 * 1024

export interface FontEmbedResult {
  /** 可以直接塞进 <style> 的 @font-face（不需要嵌时是空串） */
  css: string
  /** 命中的字体名（界面上提示用） */
  name: string | null
  size: number
  /** 为什么没嵌：找不到这个 family / 太大了 */
  skipped: 'not-found' | 'too-big' | null
}

/** 从 `"userfont-abc", sans-serif` 这种 CSS 值里挑出我们自己装的 family */
export function pickCustomFamily(cssFamily: string): string | null {
  if (!cssFamily) return null
  for (const m of cssFamily.matchAll(/"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+)/g)) {
    const token = m[1] ?? m[2] ?? m[3] ?? ''
    if (token.startsWith(PREFIX)) return token
  }
  return null
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取字体失败'))
    reader.readAsDataURL(blob)
  })
}

export async function fontEmbedCss(
  cssFamily: string,
  maxBytes: number = FONT_EMBED_MAX_BYTES,
): Promise<FontEmbedResult> {
  const family = pickCustomFamily(cssFamily)
  if (!family) return { css: '', name: null, size: 0, skipped: null }
  let stored: StoredFont | undefined
  try {
    const all = await tx<StoredFont[]>('readonly', (s) => s.getAll() as IDBRequest<StoredFont[]>)
    stored = all.find((f) => f.family === family)
  } catch {
    stored = undefined
  }
  if (!stored) return { css: '', name: null, size: 0, skipped: 'not-found' }
  if (stored.size > maxBytes) return { css: '', name: stored.name, size: stored.size, skipped: 'too-big' }
  const mime = stored.mime ?? 'application/octet-stream'
  const dataUrl = await blobToDataUrl(new Blob([stored.data], { type: mime }))
  const format = stored.format ? ` format('${stored.format}')` : ''
  return {
    css: `  @font-face { font-family: "${family}"; src: url(${dataUrl})${format}; font-display: swap; }\n`,
    name: stored.name,
    size: stored.size,
    skipped: null,
  }
}
