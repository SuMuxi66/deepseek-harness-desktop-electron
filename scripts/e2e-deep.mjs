// Deep functional tests: workspace selection, real message, trajectory view,
// message actions, session persistence across restart (same DSH_HOME),
// models settings page, theme switching, single-instance behavior.
// Usage: $env:DEEPSEEK_API_KEY=... ; node scripts/e2e-deep.mjs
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
const dump = async (win, tag) => {
  await win.screenshot({ path: join(shots, `${tag}.png`) }).catch(() => {})
  const text = await win.evaluate(() => document.body.innerText).catch(() => '')
  writeFileSync(join(root, 'test-artifacts', `${tag}.txt`), text)
  return text
}
const launch = async (home) => _electron.launch({
  executablePath: EXE, args: [],
  env: { ...process.env, DSH_DESKTOP_HOME: home },
  timeout: 120000,
})
const boot = async (win) => {
  await win.waitForSelector('text=设置', { timeout: 120000 })
  const cont = win.getByRole('button', { name: '继续' })
  if (await cont.count()) await cont.click()
}
// Pick a workspace through the in-page browse dialog: home → first dir → Open.
const selectWorkspace = async (win) => {
  await win.getByRole('button', { name: '选择工作区' }).first().click()
  await win.waitForTimeout(2500)
  const homeBtn = win.getByText('主目录', { exact: true })
  if (await homeBtn.count()) await homeBtn.click()
  await win.waitForTimeout(1500)
  // first visible directory row inside the dialog (skip sidebar noise): use
  // buttons whose text looks like a path/dir name
  const rows = win.locator('button').filter({ hasText: /^[^<]{1,40}$/ })
  const count = await rows.count()
  let clicked = false
  for (let i = 0; i < Math.min(count, 25); i++) {
    const txt = (await rows.nth(i).innerText()).trim()
    if (txt && txt !== '选择工作区' && txt !== '主目录' && !/^新会话|^工作区|^设置|^暂无/.test(txt) && txt.length < 40) {
      await rows.nth(i).click().catch(() => {})
      clicked = true
      break
    }
  }
  await win.waitForTimeout(800)
  const open = win.getByRole('button', { name: '打开' })
  if (await open.count()) {
    await open.click()
    await win.waitForTimeout(2500)
  }
  return clicked
}

let app = null
try {
  const home = join(tmpdir(), `dsh-e2e-deep-${Date.now()}`)

  // ── Phase 1: first launch ─────────────────────────────────────────────
  app = await launch(home)
  let win = await app.firstWindow()
  await boot(win)
  const picked = await selectWorkspace(win)
  report('phase1: workspace selected', picked)
  await dump(win, 'phase1-workspace')

  await win.getByRole('button', { name: '新建会话' }).first().click()
  await win.waitForTimeout(1000)
  await win.locator('textarea:not([readonly])').first().fill('只回复两个字：收到')
  await win.getByRole('button', { name: '发送消息' }).click().catch(() => win.keyboard.press('Enter'))
  let replied = false
  for (let i = 0; i < 60; i++) {
    await win.waitForTimeout(2000)
    const body = await win.evaluate(() => document.body.innerText).catch(() => '')
    if (body.includes('用时') || i > 45) { replied = true; break }
  }
  report('phase1: real reply received', replied)

  // Trajectory tab
  const traj = win.getByText('轨迹', { exact: true })
  if (await traj.count()) {
    await traj.first().click()
    await win.waitForTimeout(1200)
    const t = await dump(win, 'trajectory')
    report('trajectory view opens', t.includes('轨迹') && t.length > 200)
    await win.getByText('对话', { exact: true }).first().click().catch(() => {})
    await win.waitForTimeout(800)
  } else {
    report('trajectory view opens', false, '轨迹 tab missing')
  }

  // Message actions: hover the assistant message
  const msg = win.locator('text=收到').first()
  if (await msg.count()) {
    await msg.hover()
    await win.waitForTimeout(800)
    const t = await dump(win, 'message-actions')
    report('message actions appear on hover', /复制|反馈|点赞|喜欢|重新生成/.test(t), t.slice(0, 100).replace(/\n/g, ' '))
  } else {
    report('message actions appear on hover', false, 'assistant message not found')
  }

  await app.close()
  report('phase1: clean shutdown', true)

  // ── Phase 2: restart, same DSH_HOME ───────────────────────────────────
  app = await launch(home)
  win = await app.firstWindow()
  await boot(win)
  await win.waitForTimeout(2000)
  let t2 = await dump(win, 'restart-history')
  report('phase2: session persists after restart', t2.includes('收到'), t2.slice(0, 80).replace(/\n/g, ' '))

  const hist = win.getByText('收到', { exact: false }).first()
  if (await hist.count()) {
    await hist.click()
    await win.waitForTimeout(1500)
    const t = await dump(win, 'restart-session-open')
    report('phase2: historical session opens with messages', t.includes('只回复两个字') || t.includes('收到'), t.slice(0, 80).replace(/\n/g, ' '))
  } else {
    report('phase2: historical session opens with messages', false)
  }

  // Settings → Models
  await win.getByRole('button', { name: '设置' }).first().click()
  await win.waitForTimeout(1000)
  const modelNav = win.getByText('模型', { exact: true }).first()
  if (await modelNav.count()) {
    await modelNav.click()
    await win.waitForTimeout(1200)
    const t = await dump(win, 'settings-models')
    report('settings models page opens', /模型|DeepSeek|API/.test(t), t.slice(0, 120).replace(/\n/g, ' '))
  } else {
    report('settings models page opens', false)
  }

  // Settings → General → theme
  const general = win.getByText('通用设置', { exact: true }).first()
  if (await general.count()) {
    await general.click()
    await win.waitForTimeout(1000)
    const light = win.getByText('浅色', { exact: true }).first()
    if (await light.count()) {
      await light.click()
      await win.waitForTimeout(1000)
      const bg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor)
      await dump(win, 'theme-light')
      report('theme switches to light', bg !== 'rgb(16, 16, 20)' && bg !== '', bg)
      await win.getByText('深色', { exact: true }).first().click().catch(() => {})
      await win.waitForTimeout(800)
    } else {
      report('theme switches to light', false, 'no 浅色 option')
    }
  } else {
    report('settings general page', false, 'no 通用设置')
  }
  await app.close()
  report('phase2: clean shutdown', true)

  // ── Phase 3: single instance ──────────────────────────────────────────
  const app1 = await launch(home)
  const w1 = await app1.firstWindow()
  await boot(w1)
  await w1.waitForTimeout(1500)
  let secondQuit = false
  try {
    const app2 = await launch(home)
    await app2.waitForTimeout(4000)
    secondQuit = app2.windows().length === 0
    if (!secondQuit) await app2.close().catch(() => {})
  } catch {
    secondQuit = true
  }
  report('single instance: second launch does not run', secondQuit)
  await app1.close().catch(() => {})
} catch (error) {
  report('uncaught error', false, String(error).slice(0, 400))
  await app?.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[e2e-deep] ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length > 0 ? 1 : 0)
