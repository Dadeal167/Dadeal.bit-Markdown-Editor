import { useEffect, useState } from 'react'
import type { CloudSyncConfig } from './cloudClient'

const flowStorage = 'dadealbit-zhihu-flow-v1'
const endpoint = (config: CloudSyncConfig) => new URL('/functions/v1/zhihu-auth', config.url)
const LIST_MIN_GAP_MS = 550
const MAX_LIMIT_RETRIES = 3

let listQueue: Promise<void> = Promise.resolve()
let lastListAt = 0

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      window.clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function runSerializedList<T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
  const previous = listQueue
  let release!: () => void
  listQueue = new Promise<void>((resolve) => { release = resolve })
  await previous.catch(() => {})
  try {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
    const waitMs = Math.max(0, lastListAt + LIST_MIN_GAP_MS - Date.now())
    if (waitMs > 0) await sleepAbortable(waitMs, signal)
    lastListAt = Date.now()
    return await task()
  } finally {
    lastListAt = Date.now()
    release()
  }
}

let zhihuAvailableCache: boolean | null = null

export function useZhihuAvailabilityState(config: CloudSyncConfig, enabled = true): 'checking' | 'available' | 'unavailable' {
  const canCheck = enabled && location.origin === 'https://dadealbit.xyz'
  const [state, setState] = useState<'checking' | 'available' | 'unavailable'>(() => {
    if (!canCheck) return 'unavailable'
    if (zhihuAvailableCache === true) return 'available'
    if (zhihuAvailableCache === false) return 'unavailable'
    return 'checking'
  })
  useEffect(() => {
    if (!canCheck) {
      setState('unavailable')
      return
    }
    if (zhihuAvailableCache === true) {
      setState('available')
      return
    }
    const abort = new AbortController()
    setState('checking')
    void fetch(endpoint(config), {
      headers: { apikey: config.publishableKey }, cache: 'no-store', signal: abort.signal,
    }).then(async response => {
      if (abort.signal.aborted) return
      const ok = response.ok && (await response.json()).available === true
      zhihuAvailableCache = ok
      setState(ok ? 'available' : 'unavailable')
    }).catch(() => {
      if (!abort.signal.aborted) setState('unavailable')
    })
    return () => abort.abort()
  }, [canCheck, config])
  return canCheck ? state : 'unavailable'
}

export function useZhihuAvailable(config: CloudSyncConfig, enabled = true) {
  return useZhihuAvailabilityState(config, enabled) === 'available'
}

async function postZhihuOnce(
  config: CloudSyncConfig, input: Record<string, unknown>, token?: string, signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const response = await fetch(endpoint(config), {
    method: 'POST',
    headers: {
      apikey: config.publishableKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(input), cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
  })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: response.ok, status: response.status, data }
}

export async function callZhihu<T>(
  config: CloudSyncConfig, input: Record<string, unknown>, token?: string, signal?: AbortSignal,
): Promise<T> {
  const execute = async (): Promise<T> => {
    for (let attempt = 0; attempt <= MAX_LIMIT_RETRIES; attempt++) {
      const { ok, status, data } = await postZhihuOnce(config, input, token, signal)
      if (ok) return data as T
      if ((status === 429 || data.error === 'upstream_limit') && attempt < MAX_LIMIT_RETRIES) {
        const hint = typeof data.retryAfterMs === 'number' && Number.isFinite(data.retryAfterMs)
          ? Math.min(4000, Math.max(400, data.retryAfterMs))
          : 0
        const backoff = Math.max(hint, 750 * (attempt + 1))
        await sleepAbortable(backoff, signal)
        continue
      }
      if (data.error === 'authorization_required') throw new Error('知乎授权已过期或登录状态失效，请重新授权。')
      if (data.error === 'upstream_limit') throw new Error('请求过于频繁或知乎接口额度不足，请稍后再试。')
      if (data.error === 'configuration_required') throw new Error('知乎接口尚未配置。')
      throw new Error('知乎请求失败，请稍后重试。')
    }
    throw new Error('请求过于频繁或知乎接口额度不足，请稍后再试。')
  }
  return input.action === 'list' ? runSerializedList(signal, execute) : execute()
}

export function zhihuItemIdentity(item: Record<string, unknown>, fallbackIndex: number): string {
  const url = typeof item.Url === 'string' && item.Url.trim()
    ? item.Url.trim().replace(/\/+$/, '')
    : ''
  if (url) return 'u:' + url
  if (item.UrlToken !== undefined && String(item.UrlToken).trim()) return 't:' + String(item.UrlToken).trim()
  if (item.Id !== undefined && String(item.Id).trim()) return 'i:' + String(item.Id).trim()
  const title = typeof item.Title === 'string' ? item.Title.trim() : typeof item.Fullname === 'string' ? item.Fullname.trim() : ''
  const ts = typeof item.CreatedAt === 'number' ? item.CreatedAt : typeof item.FavTime === 'number' ? item.FavTime : ''
  return title ? `m:${title}:${ts}` : `idx:${fallbackIndex}`
}

export function mergeZhihuItems<T extends Record<string, unknown>>(existing: readonly T[], incoming: readonly T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  let idx = 0
  for (const item of existing) {
    const key = zhihuItemIdentity(item, idx++)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(item)
    }
  }
  for (const item of incoming) {
    const key = zhihuItemIdentity(item, idx++)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(item)
    }
  }
  return out
}

export interface ZhihuPagedResult<T extends Record<string, unknown>> {
  items: T[]
  nextOffset: string | null
  pagesLoaded: number
  truncatedByError?: string
}

export async function fetchZhihuListPages<T extends Record<string, unknown>>(
  config: CloudSyncConfig,
  baseInput: Record<string, unknown>,
  token: string,
  opts: {
    signal?: AbortSignal
    startOffset?: string
    initialItems?: readonly T[]
    maxPages?: number
    limit?: number
    onPage?: (items: T[], info: { page: number; nextOffset: string | null; batch: T[] }) => void
  } = {},
): Promise<ZhihuPagedResult<T>> {
  const maxPages = Math.max(1, opts.maxPages ?? 10)
  const limit = Math.min(50, Math.max(1, opts.limit ?? 50))
  let cursor = opts.startOffset
  let acc: T[] = opts.initialItems ? [...opts.initialItems] : []
  let pagesLoaded = 0
  let nextOffset: string | null = null
  const seenOffsets = new Set<string>(cursor ? [cursor] : [])

  while (pagesLoaded < maxPages) {
    const payload: Record<string, unknown> = { action: 'list', limit, ...baseInput }
    if (cursor) payload.offset = cursor
    else delete payload.offset
    try {
      const page = await callZhihu<{ items?: T[]; nextOffset?: string | null }>(config, payload, token, opts.signal)
      if (opts.signal?.aborted) break
      const batch = Array.isArray(page.items) ? page.items : []
      const prevLen = acc.length
      acc = mergeZhihuItems(acc, batch)
      pagesLoaded++
      const rawNext = typeof page.nextOffset === 'string' && page.nextOffset.trim() ? page.nextOffset.trim() : null
      // Stop cleanly if cursor repeats or an empty trailing page returned no new items
      if (!rawNext || seenOffsets.has(rawNext) || (batch.length === 0 && acc.length === prevLen)) {
        nextOffset = null
      } else {
        seenOffsets.add(rawNext)
        nextOffset = rawNext
      }
      opts.onPage?.(acc, { page: pagesLoaded, nextOffset, batch })
      if (!nextOffset) break
      cursor = nextOffset
    } catch (cause) {
      if (opts.signal?.aborted) throw cause
      if (pagesLoaded > 0) {
        return {
          items: acc,
          nextOffset: cursor ?? nextOffset,
          pagesLoaded,
          truncatedByError: cause instanceof Error ? cause.message : '后续分页读取中断。',
        }
      }
      throw cause
    }
  }
  return { items: acc, nextOffset, pagesLoaded }
}

export async function openZhihuAuthorization(config: CloudSyncConfig, token?: string) {
  const proof = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  const mode = token ? 'link' : 'login'
  const data = await callZhihu<{ state: string; url: string }>(config, { action: 'begin', proof, mode }, token)
  const url = new URL(data.url)
  if (url.origin !== 'https://openapi.zhihu.com' || url.pathname !== '/authorize' ||
      !/^[a-f0-9]{64}$/.test(data.state)) throw new Error('知乎授权地址无效。')
  sessionStorage.setItem(flowStorage, JSON.stringify({ proof, state: data.state, mode, returnTo: 'editor' }))
  location.assign(url.href)
}

