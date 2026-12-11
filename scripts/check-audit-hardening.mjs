/**
 * P0 安全与数据保护专项回归测试（针对 2026-12-11 审计修复）：
 * 1. 纯文本粘贴含 $ 与恶意 <img onerror> 不触发 DOM XSS，且公式仍正常解析
 * 2. 恶意 <div data-video-src="javascript:..."> / 非白名单域名不渲染 iframe
 * 3. 合法 B 站视频渲染带 sandbox 属性的 iframe
 * 4. URL Hash 中非本机回环的 #zhihu-addr=https://attacker.example 被拒绝写入 localStorage
 * 5. localStorage 中注入恶意的 typography.family 被清洗，不注入 CSS 变量
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const APP = resolve(process.env.DADEALBIT_TEST_HTML ?? 'Dadealbit Markdown 编辑器.html')
if (!existsSync(APP)) {
  console.error('请先构建 Dadealbit Markdown 编辑器.html')
  process.exit(1)
}
const appUrl = pathToFileURL(APP).href

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? '✅' : '❌'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(String(err).slice(0, 160)))

try {
  // 1. 远程 #zhihu-addr 劫持拦截 + 恶意 typography.family 清洗
  await page.addInitScript(() => {
    try {
      localStorage.setItem('md-editor-typography-v1', JSON.stringify({
        size: 16,
        family: 'Arial; } body { background: red !important } /*',
      }))
    } catch { /* ignore */ }
  })
  await page.goto(`${appUrl}#zhihu-addr=https://attacker.example/steal&zhihu-token=attacker-token-123456`, {
    waitUntil: 'load',
    timeout: 60000,
  })
  await page.waitForSelector('.ProseMirror', { timeout: 30000 })
  await page.waitForTimeout(800)

  const initChecks = await page.evaluate(() => ({
    addr: localStorage.getItem('md-editor-zhihu-addr-v1'),
    hash: window.location.hash,
    fontVar: document.documentElement.style.getPropertyValue('--doc-font-family'),
  }))
  check('拒绝远程 #zhihu-addr 写入 localStorage', initChecks.addr !== 'https://attacker.example/steal', String(initChecks.addr))
  check('恶意 hash 已被清空', initChecks.hash === '', String(initChecks.hash))
  check('恶意 typography.family 被清洗，未写入 --doc-font-family', initChecks.fontVar === '', String(initChecks.fontVar))

  await page.route(/https:\/\/(?:player\.bilibili\.com|www\.youtube\.com)\//, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p>测试播放器</p>' }),
  )

  // 2. 纯文本粘贴含公式 + <img onerror> 不触发 DOM XSS
  await page.locator('.ProseMirror').click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.waitForTimeout(300)
  await page.evaluate(() => {
    const pm = document.querySelector('.ProseMirror')
    if (!pm) return
    pm.focus()
    const dt = new DataTransfer()
    dt.setData('text/plain', '安全测试 $x^2+1$ <img src=x onerror="window.__AUDIT_XSS=1"> 结束')
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    pm.dispatchEvent(ev)
  })
  await page.waitForTimeout(1200)
  const pasteOutcome = await page.evaluate(() => ({
    xss: Boolean(window.__AUDIT_XSS),
    hasMath: Boolean(document.querySelector('.math-node[data-latex*="x^2+1"]')),
    hasImgOnerror: Boolean(document.querySelector('img[onerror]')),
  }))
  check('纯文本粘贴含 $ 与 <img onerror> 未触发 XSS', !pasteOutcome.xss && !pasteOutcome.hasImgOnerror, JSON.stringify(pasteOutcome))
  check('粘贴净化后公式节点仍正常渲染', pasteOutcome.hasMath, JSON.stringify(pasteOutcome))

  // 3. 恶意 VideoNode iframe 阻断 & 合法视频带 sandbox 渲染
  await page.evaluate(() => {
    const ed = window.__EDITOR__
    if (!ed) return
    ed.commands.setContent(
      [
        '<div data-video-src="javascript:alert(1)" data-video-kind="bilibili"></div>',
        '',
        '<div data-video-src="https://evil.example/embed/123" data-video-kind="youtube"></div>',
        '',
        '<div data-video-src="https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=0" data-video-kind="bilibili"></div>',
      ].join('\n'),
    )
  })
  await page.waitForTimeout(600)
  const videoOutcome = await page.evaluate(() => {
    const iframes = [...document.querySelectorAll('.video-node iframe')].map((f) => ({
      src: f.getAttribute('src'),
      sandbox: f.getAttribute('sandbox'),
    }))
    const blocked = document.querySelectorAll('.video-node__blocked').length
    return { iframes, blocked }
  })
  check(
    '恶意 video iframe 被阻断，仅合法 B 站视频渲染',
    videoOutcome.iframes?.length === 1 &&
      videoOutcome.iframes[0].src.startsWith('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD') &&
      videoOutcome.blocked === 2,
    JSON.stringify(videoOutcome),
  )
  check(
    '合法视频 iframe 具备 sandbox 隔离属性',
    Boolean(videoOutcome.iframes?.[0]?.sandbox?.includes('allow-scripts')),
    String(videoOutcome.iframes?.[0]?.sandbox),
  )

  check('全程无未捕获页面错误', pageErrors.length === 0, pageErrors.join(' | '))
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} 通过`)
process.exit(failed ? 1 : 0)
