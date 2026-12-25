import { createRoot } from 'react-dom/client'
import App from './App'
import { initDocStore } from './editor/documents'
import { cloudConfig } from './editor/sync/cloudConfig'
import 'katex/dist/katex.min.css'
import './index.css'
// 深色主题放在最后：同权重规则靠后者覆盖
import './dark.css'

// 当旧缓存版本（如过期 Service Worker 壳页面）加载已被清理的异步分包失败时，自动激活新 SW 并安全刷新一次，避免白屏。
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  try {
    const key = 'dadealbit:preload-reload-at'
    const last = Number(sessionStorage.getItem(key) || '0')
    if (Date.now() - last < 30_000) return
    sessionStorage.setItem(key, String(Date.now()))
  } catch { /* ignore storage errors */ }
  const reload = () => location.reload()
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg?.waiting) {
        navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
        reg.waiting.postMessage('SKIP_WAITING')
        setTimeout(reload, 1200)
      } else {
        reload()
      }
    }).catch(reload)
  } else {
    reload()
  }
})

/**
 * 先把文档库准备好再渲染：文档现在存在 IndexedDB（localStorage 只有 5MB，装了图就不够），
 * 读它是异步的，而界面里到处都同步读 loadStore()，所以在这里等一次（通常几十毫秒）。
 * 加超时是防止某些浏览器上 IndexedDB 卡住导致白屏 —— 超时就退回 localStorage 老路。
 *
 * 超时时先显示 localStorage 备份，数据库就绪后再合并等待期间的改动。
 */
const root = createRoot(document.getElementById('root')!)
const share = cloudConfig ? new URLSearchParams(location.search).get('share') : null
if (share !== null) {
  void import('./editor/sync/SharedDocument').then(({ default: SharedDocument }) => {
    root.render(<SharedDocument token={share} />)
  }).catch(() => root.render(<p role="alert">无法加载讲义。请联网后重新打开链接。</p>))
} else {
  const boot = initDocStore().catch(() => undefined)
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, 3000) })
  Promise.race([boot, timeout]).then(() => {
    clearTimeout(timer)
    root.render(<App />)
  })
}
