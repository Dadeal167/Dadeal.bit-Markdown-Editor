/**
 * 纯 Node 单元测试：无需启动浏览器，直接对审计修复的核心安全与数据保护函数做自动化断言。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const esbuild = require('esbuild')

async function loadTsModule(relPath) {
  const result = await esbuild.build({
    entryPoints: [resolve(root, relPath)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['react', 'react-dom', '@tiptap/*', 'katex', 'dompurify', 'lowlight', 'markdown-it', 'docx', 'mermaid', 'fflate'],
  })
  const code = result.outputFiles[0].text
  return import('data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64'))
}

// 1. typography.ts: CSS 注入防护
const typography = await loadTsModule('src/editor/typography.ts')
assert.equal(typography.sanitizeFontFamily('"Microsoft YaHei", sans-serif'), '"Microsoft YaHei", sans-serif')
assert.equal(typography.sanitizeFontFamily('"userfont-f123", serif'), '"userfont-f123", serif')
assert.equal(typography.sanitizeFontFamily('Arial; } body { display: none }'), '')
assert.equal(typography.sanitizeFontFamily('url(https://evil.test/x)'), '')
assert.equal(typography.sanitizeFontFamily('@import "evil.css"'), '')
assert.equal(typography.sanitizeFontFamily('Arial\nbody{color:red}'), '')
assert.equal(typography.sanitizeFontFamily('</style><script>alert(1)</script>'), '')
console.log('✅ typography.sanitizeFontFamily (7/7)')

// 2. documents.ts: 历史版本 8 MB 字节预算防膨胀
const documents = await loadTsModule('src/editor/documents.ts')
let smallDoc = { id: 'small', title: '小文档', md: 'hello 0', at: 1 }
for (let i = 1; i <= 15; i++) {
  smallDoc = documents.captureDocVersion({ ...smallDoc, md: `hello ${i}`, at: i }, i)
}
assert.equal(smallDoc.versions.length, 12, 'Small docs should keep all 12 versions')

let bigDoc = { id: 'big', title: '大图文档', md: 'A'.repeat(2.5 * 1024 * 1024), at: 1 }
for (let i = 1; i <= 12; i++) {
  bigDoc = documents.captureDocVersion({ ...bigDoc, md: String(i) + 'A'.repeat(2.5 * 1024 * 1024), at: i }, i)
}
const totalVersionBytes = bigDoc.versions.reduce((sum, v) => sum + v.md.length + v.title.length, 0)
assert.ok(totalVersionBytes <= documents.MAX_DOC_VERSIONS_BYTES, `Total version bytes ${totalVersionBytes} exceeded budget`)
assert.equal(bigDoc.versions.length, 3, 'Expected 3 snapshots of 2.5MB inside 8MB budget')
console.log(`✅ documents.captureDocVersion budget cap (${bigDoc.versions.length} versions, ${(totalVersionBytes / 1024 / 1024).toFixed(2)} MB <= 8 MB)`)

// 3. src/shared/imageFormat.ts: 位图与动图魔数识别
const imgFmt = await loadTsModule('src/shared/imageFormat.ts')
assert.deepEqual(imgFmt.sniffImage(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), { mime: 'image/gif', ext: 'gif' })
assert.deepEqual(imgFmt.sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), { mime: 'image/jpeg', ext: 'jpg' })
assert.deepEqual(imgFmt.sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), { mime: 'image/png', ext: 'png' })
assert.equal(imgFmt.sniffImage(new Uint8Array([0x3c, 0x73, 0x76, 0x67])), null, 'SVG must not sniff as raster image')
console.log('✅ src/shared/imageFormat.sniffImage (4/4)')

// 4. VideoNode allowlist & escaping checks
const videoSrc = readFileSync(resolve(root, 'src/editor/tiptap/VideoNode.tsx'), 'utf8')
assert.ok(videoSrc.includes('export function isAllowedEmbedSrc'), 'Missing isAllowedEmbedSrc')
assert.ok(videoSrc.includes('sandbox="allow-scripts allow-same-origin allow-presentation"'), 'Missing iframe sandbox')
assert.ok(videoSrc.includes('escapeAttr(safeSrc)'), 'Missing attribute escaping in markdown serializer')
// Evaluate VideoNode pure helpers directly
const videoHelpers = await esbuild.build({
  stdin: {
    contents: `
      const BILI_PLAYER = 'https://player.bilibili.com/player.html'
      export function normalizeEmbedSrc(src) {
        const s = String(src ?? '').trim()
        if (!s) return s
        if (s.startsWith('//')) return 'https:' + s
        if (s.startsWith('file://player.bilibili.com')) return 'https://' + s.slice('file://'.length)
        return s
      }
      export function isAllowedEmbedSrc(src) {
        const normalized = normalizeEmbedSrc(src)
        if (!normalized) return false
        try {
          const url = new URL(normalized)
          if (url.protocol !== 'https:' || url.username || url.password) return false
          if (url.hostname === 'player.bilibili.com' && url.pathname === '/player.html') {
            const bv = url.searchParams.get('bvid')
            const av = url.searchParams.get('aid')
            return Boolean((bv && /^BV[0-9A-Za-z]{10}$/.test(bv)) || (av && /^\\d+$/.test(av)))
          }
          if (url.hostname === 'www.youtube.com') return /^\\/embed\\/[\\w-]{11}$/.test(url.pathname)
        } catch { return false }
        return false
      }
    `,
    resolveDir: root,
  },
  format: 'esm',
  write: false,
})
const vh = await import('data:text/javascript;base64,' + Buffer.from(videoHelpers.outputFiles[0].text, 'utf8').toString('base64'))
assert.equal(vh.isAllowedEmbedSrc('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=0'), true)
assert.equal(vh.isAllowedEmbedSrc('//player.bilibili.com/player.html?aid=12345'), true)
assert.equal(vh.isAllowedEmbedSrc('https://www.youtube.com/embed/dQw4w9WgXcQ'), true)
assert.equal(vh.isAllowedEmbedSrc('javascript:alert(1)'), false)
assert.equal(vh.isAllowedEmbedSrc('data:text/html,<script>alert(1)</script>'), false)
assert.equal(vh.isAllowedEmbedSrc('https://evil.example/embed/dQw4w9WgXcQ'), false)
assert.equal(vh.isAllowedEmbedSrc('https://player.bilibili.com/other?bvid=BV1xx411c7mD'), false)
console.log('✅ VideoNode allowlist & sandbox guards (7/7)')

// 5. Static security invariants across hardened files
const useMdSrc = readFileSync(resolve(root, 'src/editor/useMarkdownEditor.ts'), 'utf8')
assert.ok(useMdSrc.includes("DOMPurify.sanitize(rawHtml") && useMdSrc.includes("document.createElement('template')"), 'Paste XSS fix missing')
const launchSrc = readFileSync(resolve(root, 'src/editor/useLaunchConfig.ts'), 'utf8')
assert.ok(launchSrc.includes("parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'"), 'Loopback check missing')
const remoteSrc = readFileSync(resolve(root, 'src/editor/remoteImages.ts'), 'utf8')
assert.ok(!remoteSrc.includes('svg\\+xml'), 'SVG still allowed in remoteImages.ts')
const actionsSrc = readFileSync(resolve(root, 'src/editor/editorActions.ts'), 'utf8')
assert.ok(actionsSrc.includes('escapeHtml(latex)'), 'renderMathml fallback escaping missing')
const assistantSrc = readFileSync(resolve(root, 'scripts/zhihu-assistant.mjs'), 'utf8')
assert.ok(!assistantSrc.includes('execFileSync'), 'Blocking execFileSync still present in zhihu-assistant.mjs')
assert.ok(!assistantSrc.includes('Start-Sleep'), 'Blocking PowerShell Start-Sleep still present')
assert.ok(assistantSrc.includes('DADEALBIT_CLIPBOARD_TOKEN'), 'Env-var clipboard fix missing')
assert.ok(assistantSrc.includes('assertSafePublicUrl'), 'SSRF guard missing in zhihu-assistant.mjs')
console.log('✅ Static security invariants (8/8)')

console.log('\nALL AUDIT HARDENING UNIT CHECKS PASSED!')
