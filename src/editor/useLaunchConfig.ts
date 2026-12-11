import { useCallback, useEffect } from 'react'
import { desktopZhihuConnection } from './zhihuDesktop'

/**
 * 读取启动器通过 URL hash 传入的本机知乎助手配置（#zhihu-token=…&zhihu-addr=…）。
 * 仅允许本地文件或本机回环页接收，且地址必须严格指向本机回环，避免远程页面劫持配置。
 */
export function useLaunchConfig(localFileEditing: boolean, flash: (text: string) => void): void {
  const applyLaunchConfig = useCallback(() => {
    const hash = window.location.hash
    if (!hash || (!hash.includes('zhihu-token') && !hash.includes('zhihu-addr'))) return
    const localContext =
      window.location.protocol === 'file:' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost'
    const params = new URLSearchParams(hash.replace(/^#/, ''))
    const rawToken = params.get('zhihu-token')?.trim() ?? ''
    const rawAddr = params.get('zhihu-addr')?.trim() ?? ''
    const token = /^[A-Za-z0-9._-]{8,128}$/.test(rawToken) ? rawToken : ''
    let addr = ''
    if (rawAddr) {
      try {
        const parsed = new URL(rawAddr)
        if (
          parsed.protocol === 'http:' &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
          !parsed.username &&
          !parsed.password
        ) {
          addr = parsed.origin
        }
      } catch {
        addr = ''
      }
    }
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search)
    } catch {
      /* 抹不掉也无所谓 */
    }
    if (!localContext || (!token && !addr)) return
    try {
      if (token) localStorage.setItem('md-editor-zhihu-v1', token)
      if (addr) localStorage.setItem('md-editor-zhihu-addr-v1', addr)
    } catch {
      /* 隐私模式存不下：这次仍可用（面板里会读到内存里的旧值） */
    }
    flash('助手已经帮你连上了（令牌自动填好，不用手粘）')
  }, [flash])

  useEffect(() => {
    if (localFileEditing) desktopZhihuConnection()
    applyLaunchConfig()
    window.addEventListener('hashchange', applyLaunchConfig)
    return () => window.removeEventListener('hashchange', applyLaunchConfig)
  }, [applyLaunchConfig, localFileEditing])
}
