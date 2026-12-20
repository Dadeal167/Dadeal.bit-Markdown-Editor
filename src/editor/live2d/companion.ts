// Only the local Python companion may receive selected text or filesystem paths.
export function localOrigin(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('仅支持 localhost 或 127.0.0.1 的本机地址')
  }
  return url.origin
}

export async function companionRequest(address: string, route: string, init?: RequestInit) {
  const origin = localOrigin(address)
  const target = new URL(route, origin)
  if (target.origin !== origin || !target.pathname.startsWith('/api/')) throw new Error('无效的伴侣接口')
  const response = await fetch(target.href, {
    ...init, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw new Error('本地伴侣请求失败（HTTP ' + response.status + '）')
  return response
}
