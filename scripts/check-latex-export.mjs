import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const offlineUrl = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const origin = 'https://dadealbit.xyz'
const onlineRoot = resolve('dist/online')
const text = (value) => ({ type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content })
const heading = (level, label) => ({ type: 'heading', attrs: { level }, content: [text(label)] })
const code = (language, source) => ({ type: 'codeBlock', attrs: { language }, content: [text(source)] })
const formula = (type, latex) => ({ type, attrs: { latex } })
const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1f0AAAAASUVORK5CYII=', 'base64')
const gifData = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const bibtex = '@book{knuth1984,\n  author = {Donald E. Knuth},\n  title = {The TeXbook},\n  publisher = {Addison-Wesley},\n  year = {1984}\n}'
const cell = (type, value) => ({ type, content: [paragraph(text(value))] })
const row = (...content) => ({ type: 'tableRow', content })

async function setDraft(page, title, content) {
  await page.locator('.zh-title').fill(title)
  await page.evaluate((body) => {
    const editor = window.__EDITOR__
    if (!editor.commands.setContent(body)) throw new Error('测试文档无法载入编辑器')
    editor.commands.focus('start')
  }, typeof content === 'string' ? content : { type: 'doc', content })
}

async function paletteCommand(page, label) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: '全局命令面板' })
  await palette.getByRole('combobox').fill(label)
  await palette.getByRole('option', { name: new RegExp(label) }).click()
  await palette.waitFor({ state: 'hidden' })
}

async function downloadLatex(page, entry) {
  const pending = page.waitForEvent('download', { timeout: 20000 })
  if (entry === 'palette') {
    await paletteCommand(page, '导出 LaTeX')
  } else {
    await page.getByTitle('保存', { exact: true }).click()
    const menu = page.locator('.zh-menu--save:visible')
    if (entry === 'offline-menu') await menu.locator('[data-save-group="markdown"]').click()
    await menu.locator('[data-format="latex"]').click()
  }
  const file = await pending
  assert.equal(await file.failure(), null)
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}

function expectDocument(tex) {
  assert.match(tex, /\\documentclass\[11pt,a4paper\]\{ctexart\}/)
  assert.match(tex, /\\usepackage(?:\[[^\]]*\])?\{(?:[^}]*,)?amsmath(?:,[^}]*)?\}/)
  assert.match(tex, /\\begin\{document\}[\s\S]*\\end\{document\}/)
}

async function checkLatex(page) {
  const sourceCode = 'let value = "$_#%&";\n// \\, { } ^ ~'
  const inline = '\\frac{a_1}{b} + \\mathbb{R}'
  const display = '\\alpha_1 + \\R = 2\\label{eq:sample}'
  await setDraft(page, 'LaTeX 回归', [
    code('latex-macros', '\\newcommand{\\R}{\\mathbb{R}}'),
    heading(1, '极限'),
    heading(3, '条件'),
    paragraph(text('普通字符 & % # _ $，公式 '), formula('mathInline', inline)),
    formula('mathBlock', display),
    paragraph(text('见公式 '), formula('mathInline', '\\eqref{eq:sample}')),
    code('javascript', sourceCode),
    { type: 'githubAlert', attrs: { kind: 'WARNING', fold: '-', title: '边界提示' }, content: [paragraph(text('提示正文保留'))] },
    { type: 'bulletList', content: [
      { type: 'listItem', attrs: { taskChecked: false }, content: [paragraph(text('尚待核验'))] },
      { type: 'listItem', attrs: { taskChecked: true }, content: [paragraph(text('已核验'))] },
      { type: 'listItem', content: [paragraph(text('[2026] 方括号列表项'))] },
    ] },
    { type: 'table', content: [
      row(cell('tableHeader', '参数'), cell('tableHeader', '取值')),
      row(cell('tableCell', 'a_b'), cell('tableCell', '50%')),
      row(cell('tableCell', '[0, 1]'), cell('tableCell', '区间')),
    ] },
    paragraph({ type: 'text', text: '旧写法', marks: [{ type: 'strike' }] }, text(' 与 '), { type: 'text', text: '官网', marks: [{ type: 'link', attrs: { href: 'https://dadealbit.xyz/' } }] }),
    { type: 'mathStatement', attrs: { kind: 'THEOREM', key: 'sample-thm', title: '自测定理' }, content: [paragraph(text('定理正文'))] },
    { type: 'mathStatement', attrs: { kind: 'PROOF', key: '' }, content: [paragraph(text('无标签证明正文'))] },
  ])
  const plain = await downloadLatex(page, 'offline-menu')
  assert.equal(plain.name, 'LaTeX 回归.tex')
  const tex = plain.bytes.toString('utf8')
  expectDocument(tex)
  assert.ok(tex.includes('\\section{极限}'))
  assert.ok(tex.includes('\\subsubsection{条件}'))
  assert.ok(tex.includes('普通字符 \\& \\% \\# \\_ \\$'))
  assert.ok(tex.includes('$' + inline + '$'), '行内公式的反斜杠、下划线与花括号应保留')
  assert.match(tex, /\\begin\{equation\}[\s\S]*?\\label\{eq:sample\}[\s\S]*?\\end\{equation\}/)
  assert.ok(tex.includes('\\alpha_1 + \\R = 2'))
  assert.ok(tex.includes('\\eqref{eq:sample}'))
  const preamble = tex.slice(0, tex.indexOf('\\begin{document}'))
  assert.ok(preamble.includes('\\newcommand{\\R}{\\mathbb{R}}'), '文档宏必须出现在导言区并能用于正文公式')
  assert.doesNotMatch(tex.slice(preamble.length), /\\newcommand\{\\R\}/)
  assert.ok(tex.includes(sourceCode), '代码块内的 LaTeX 保留字符不应转换')
  assert.match(tex, /\\begin\{(?:verbatim|lstlisting)\}/)
  assert.match(tex, /\\begin\{quote\}[\s\S]*?边界提示[\s\S]*?提示正文保留[\s\S]*?\\end\{quote\}/)
  assert.match(tex, /\\item\[\$\\square\$\]\s*尚待核验/)
  assert.match(tex, /\\item\[\$\\boxtimes\$\]\s*已核验/)
  assert.ok(tex.includes('\\item {}[2026] 方括号列表项'), '方括号开头的普通列表项不应被误判为 \\item 可选参数')
  assert.match(tex, /\\usepackage\{booktabs\}/)
  assert.match(tex, /\\toprule[\s\S]*?\\midrule[\s\S]*?a\\_b\s*&\s*50\\%[\s\S]*?\{\}\[0, 1\]\s*&\s*区间[\s\S]*?\\bottomrule/)
  assert.ok(tex.includes('\\usepackage[normalem]{ulem}'))
  assert.ok(tex.includes('\\sout{旧写法}'))
  assert.ok(tex.includes('\\usepackage[hidelinks]{hyperref}'))
  assert.match(tex, /\\usepackage\{amsthm\}/)
  assert.match(tex, /\\newtheorem\{[^}]+\}/)
  assert.ok(tex.includes('自测定理'))
  assert.ok(tex.includes('定理正文'))
  assert.ok(tex.includes('\\begin{proof}\n无标签证明正文\n\\end{proof}'), '无标签证明环境后不应产生多余空行')

  const citation = { type: 'scholarReference', attrs: { kind: 'citation', key: 'knuth1984' } }
  await setDraft(page, 'Overleaf 素材回归', [
    paragraph(text('引用 '), citation),
    { type: 'image', attrs: { src: 'data:image/png;base64,' + pngBytes.toString('base64'), alt: '测试插图' } },
    { type: 'image', attrs: { src: gifData, alt: '动图首帧' } },
    code('mermaid', 'flowchart TD\n    A[开始] --> B[完成]'),
    code('bibtex', bibtex),
  ])
  const packed = await downloadLatex(page, 'palette')
  assert.equal(packed.name, 'Overleaf 素材回归-Overleaf.zip')
  const archive = unzipSync(packed.bytes)
  const files = Object.keys(archive).filter((name) => !name.endsWith('/')).sort()
  assert.deepEqual(files, ['images/fig-01.png', 'images/fig-02.png', 'images/fig-03.png', 'main.tex', 'references.bib'])
  assert.deepEqual(Buffer.from(archive['images/fig-01.png']), pngBytes)
  for (const image of ['images/fig-02.png', 'images/fig-03.png']) {
    assert.deepEqual(Buffer.from(archive[image].subarray(0, 8)), pngBytes.subarray(0, 8))
  }
  const main = Buffer.from(archive['main.tex']).toString('utf8')
  expectDocument(main)
  assert.match(main, /\\includegraphics\[[^\]]*\]\{images\/fig-01\.png\}/)
  assert.match(main, /\\includegraphics\[[^\]]*\]\{images\/fig-03\.png\}/)
  assert.match(main, /\\cite\{knuth1984\}/)
  assert.match(main, /\\bibliography\{references\}/)
  assert.match(Buffer.from(archive['references.bib']).toString('utf8'), /@book\{knuth1984,[\s\S]*The TeXbook/)
  console.log('PASS LaTeX: escaping, formulas/labels/macros, raw code, callouts, tasks, tables, statements, and Overleaf ZIP with PNG, GIF first frame, Mermaid and BibTeX.')
}

async function checkSeparator(page) {
  await setDraft(page, '斜杠分页', [paragraph()])
  await page.locator('.ProseMirror').press('/')
  await page.getByRole('listbox', { name: '斜杠指令' }).waitFor()
  await page.keyboard.insertText('分页')
  await page.locator('.ProseMirror').press('Enter')
  await page.waitForFunction(() => window.__EDITOR__?.state.doc.firstChild?.type.name === 'horizontalRule')
}

async function checkOnline(page) {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' }
  await page.route('**/*', (route) => route.abort())
  await page.route(origin + '/editor/**', async (route) => {
    const relative = new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html'
    const file = resolve(onlineRoot, relative)
    const body = file.startsWith(onlineRoot + sep) ? await readFile(file).catch(() => null) : null
    if (body) await route.fulfill({ body, contentType: types[extname(file)] })
    else await route.fulfill({ status: 404 })
  })
  await page.goto(origin + '/editor/')
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized, undefined, { timeout: 20000 })
  await setDraft(page, '在线入口回归', [heading(1, '在线章节'), paragraph(text('在线构建正文'))])
  const result = await downloadLatex(page, 'online-menu')
  assert.equal(result.name, '在线入口回归.tex')
  expectDocument(result.bytes.toString('utf8'))
  console.log('PASS online bundle: Save menu downloads LaTeX.')
}

const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
try {
  const errors = []
  async function newPage() {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' })
    page.on('pageerror', (error) => errors.push(error.message))
    return page
  }
  const offline = await newPage()
  await offline.goto(offlineUrl)
  await offline.waitForFunction(() => window.__EDITOR__?.isInitialized, undefined, { timeout: 20000 })
  await checkLatex(offline)
  await checkSeparator(offline)
  await checkOnline(await newPage())
  assert.deepEqual(errors, [], '离线和在线模式均不应抛出 pageerror')
} finally {
  await browser.close()
}
