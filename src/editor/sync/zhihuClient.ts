import { useEffect, useState } from 'react'
import type { CloudSyncConfig } from './cloudClient'

const flowStorage = 'dadealbit-zhihu-flow-v1'
const endpoint = (config: CloudSyncConfig) => new URL('/functions/v1/zhihu-auth', config.url)

export function useZhihuAvailable(config: CloudSyncConfig, enabled = true) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!enabled || location.origin !== 'https://dadealbit.xyz') return
    const abort = new AbortController()
    void fetch(endpoint(config), {
      headers: { apikey: config.publishableKey }, cache: 'no-store', signal: abort.signal,
    }).then(async response => {
      if (response.ok && (await response.json()).available === true && !abort.signal.aborted) setAvailable(true)
    }).catch(() => {})
    return () => abort.abort()
  }, [config, enabled])
  return enabled && available
}

export async function callZhihu<T>(
  config: CloudSyncConfig, input: Record<string, unknown>, token?: string, signal?: AbortSignal,
): Promise<T> {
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
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (data.error === 'authorization_required') throw new Error('知乎授权已过期或登录状态失效，请重新授权。')
    if (data.error === 'upstream_limit') throw new Error('请求过于频繁或知乎接口额度不足，请稍后再试。')
    if (data.error === 'configuration_required') throw new Error('知乎接口尚未配置。')
    throw new Error('知乎请求失败，请稍后重试。')
  }
  return data as T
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

