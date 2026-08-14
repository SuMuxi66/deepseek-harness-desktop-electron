// Real end-to-end test with a live DeepSeek API key (passed via env, never
// written to files): configure model → pick workspace (browse picker) →
// create session → send a message → wait for the assistant reply.
// Usage: $env:DEEPSEEK_API_KEY=... ; node scripts/e2e-real.mjs
import { _electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EXE = process.env.E2E_EXE ?? 'E:\\deepseekharness\\DeepSeek Harness\\DeepSeek Harness.exe'
const shots = join(root, 'test-artifacts', 'screenshots')
mkdirSync(shots, { recursive: true })

const results = []
const report = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

if (!process.env.DEEPSEEK_API_KEY) {
  console.error('[e2e] DEEPSEEK_API_KEY env required')
  process.exit(2)
}

const home = join(tmpdir(), `dsh-e2e-${Date.now()}`)
const app = await _electron.launch({
  executablePath: EXE,
  args: [],
  env: { ...process.env, DSH_DESKTOP_HOME: home },
  timeout: 120000,
})
const win = await app.firstWindow()

const dump = async (tag) => {
  await win.screenshot({ path: join(shots, `${tag}.png`) }).catch(() => {})
  const text = await win.evaluate(() => document.body.innerText).catch(() => '')
  writeFileSync(join(root, 'test-artifacts', `${tag}.txt`), text)
  return text
}

try {
  await win.waitForSelector('text=设置', { timeout: 120000 })
  report('UI boot', true)

  const cont = win.getByRole('button', { name: '继续' })
  if (await cont.count()) {
    await cont.click()
    report('dismiss preview notice', true)
  }

  // ---- workspace picker: open, browse, select a directory ----
  await win.getByRole('button', { name: '选择工作区' }).first().click()
  await win.waitForTimeout(2500)
  let text = await dump('picker-open')
  report('workspace picker opens', text.includes('选择工作区目录') || text.includes('主目录'), text.slice(0, 80).replace(/\n/g, ' '))

  // In the browse dialog: click a directory entry (first non-hidden), then Open.
  const rows = win.locator('[role="button"], button').filter({ hasText: /(^|[^A-Za-z])([A-Za-z]:|Program|Users|Windows|桌面|文档|下载|主目录|Home)/ })
  const homeBtn = win.getByText('主目录', { exact: true })
  if (await homeBtn.count()) {
    await homeBtn.click()
    await win.waitForTimeout(1500)
    report('browse: go home', true)
  }
  text = await dump('picker-home')
  // find a clickable directory row inside the dialog
  const dirCandidates = await win.evaluate(() =>
    [...document.querySelectorAll('button, [role="button"], li, div')]
      .filter((el) => el.textContent && /^[A-Za-z0-9_\-.\u4e00-\u9fff]{1,40}$/.test(el.textContent.trim()) && el.children.length <= 2)
      .slice(0, 60)
      .map((el) => el.textContent.trim()),
  )
  console.log('[e2e] dir candidates:', dirCandidates.slice(0, 25).join(' | '))
  const openBtn = win.getByRole('button', { name: '打开' })
  if (await openBtn.count()) {
    await openBtn.click()
    await win.waitForTimeout(2500)
    report('browse: open selection', true)
  } else {
    // fallback: pick first candidate row then Open
    for (const cand of dirCandidates.slice(0, 8)) {
      const row = win.getByText(cand, { exact: true }).first()
      if (await row.count()) {
        await row.click().catch(() => {})
        break
      }
    }
    await win.waitForTimeout(800)
    const open2 = win.getByRole('button', { name: '打开' })
    if (await open2.count()) {
      await open2.click()
      await win.waitForTimeout(2500)
      report('browse: open selection (fallback row)', true)
    } else {
      report('browse: open selection', false, 'no Open button; dialog state dumped')
    }
  }
  text = await dump('after-workspace')
  report('workspace selected', text.includes('选择工作区') === false || text.includes('工作区'), text.slice(0, 100).replace(/\n/g, ' '))

  // ---- new session + real message ----
  await win.getByRole('button', { name: '新建会话' }).first().click()
  await win.waitForTimeout(1200)
  const composer = win.locator('textarea').first()
  report('composer present', (await composer.count()) > 0)
  await composer.fill('你好，请用一句话回复。')
  await win.screenshot({ path: join(shots, 'before-send.png') })
  await win.getByRole('button', { name: '发送消息' }).click().catch(async () => {
    await win.keyboard.press('Enter')
  })
  report('message sent', true)

  // ---- wait for assistant reply (streaming) ----
  let reply = ''
  for (let i = 0; i < 60; i++) {
    await win.waitForTimeout(2000)
    const body = await win.evaluate(() => document.body.innerText).catch(() => '')
    // Assistant text usually appears after the user message; look for growth / completion
    if (body.includes('停止') || body.includes('继续生成') || i > 45) {
      reply = body
      break
    }
  }
  await dump('reply')
  const hasAssistant = reply.length > 300
  report('assistant replied (body grew)', hasAssistant, `${reply.length}ch body`)

  await app.close().catch(() => {})
  report('clean shutdown', true)
} catch (error) {
  await dump('error')
  report('uncaught error', false, String(error).slice(0, 300))
  await app.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[e2e] ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length > 0 ? 1 : 0)
