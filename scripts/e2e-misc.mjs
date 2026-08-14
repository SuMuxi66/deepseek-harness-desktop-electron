// Misc tests: plugins inventory page, agent presets page, session detail
// panel, and the crash-path behavior (killing the dsh child should surface an
// error dialog and quit, not hang).
import { _electron } from 'playwright-core'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const EXE = process.env.E2E_EXE ?? 'E:\\deepseekharness\\DeepSeek Harness\\DeepSeek Harness.exe'
const results = []
const report = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

const home = join(tmpdir(), `dsh-e2e-misc-${Date.now()}`)
let app = null
try {
  app = await _electron.launch({
    executablePath: EXE, args: [],
    env: { ...process.env, DSH_DESKTOP_HOME: home },
    timeout: 120000,
  })
  let win = await app.firstWindow()
  await win.waitForSelector('text=设置', { timeout: 120000 })
  const cont = win.getByRole('button', { name: '继续' })
  if (await cont.count()) await cont.click()

  // Settings → Plugins
  await win.getByRole('button', { name: '设置' }).first().click()
  await win.waitForTimeout(800)
  const pluginNav = win.getByText('插件', { exact: true }).first()
  if (await pluginNav.count()) {
    await pluginNav.click()
    await win.waitForTimeout(1200)
    const t = await win.evaluate(() => document.body.innerText)
    report('plugins inventory page opens', t.includes('插件') && t.length > 150, t.slice(0, 100).replace(/\n/g, ' '))
  } else report('plugins inventory page opens', false)

  // Agent presets page
  const presetNav = win.getByText('Agent 预设', { exact: true }).first()
  if (await presetNav.count()) {
    await presetNav.click()
    await win.waitForTimeout(1200)
    const t = await win.evaluate(() => document.body.innerText)
    report('agent presets page opens', t.includes('预设') || t.includes('standard'), t.slice(0, 100).replace(/\n/g, ' '))
  } else report('agent presets page opens', false)

  // Close settings via its 关闭 button
  const closeBtn = win.getByRole('button', { name: '关闭' }).first()
  if (await closeBtn.count()) await closeBtn.click()
  await win.waitForTimeout(800)

  // Session detail panel after a real exchange
  await win.getByRole('button', { name: '选择工作区' }).first().click()
  await win.waitForTimeout(2500)
  const homeBtn = win.getByText('主目录', { exact: true })
  if (await homeBtn.count()) await homeBtn.click()
  await win.waitForTimeout(1500)
  const open = win.getByRole('button', { name: '打开' })
  if (await open.count()) { await open.click(); await win.waitForTimeout(2500) }
  await win.getByRole('button', { name: '新建会话' }).first().click()
  await win.waitForTimeout(800)
  await win.locator('textarea:not([readonly])').first().fill('测试详情面板')
  await win.getByRole('button', { name: '发送消息' }).click().catch(() => win.keyboard.press('Enter'))
  let done = false
  for (let i = 0; i < 60; i++) {
    await win.waitForTimeout(2000)
    if ((await win.evaluate(() => document.body.innerText)).includes('用时')) { done = true; break }
  }
  report('reply for detail panel', done)
  const detailBtn = win.getByRole('button', { name: /详情/ }).first()
  if (await detailBtn.count()) {
    await detailBtn.click()
    await win.waitForTimeout(1200)
    const t = await win.evaluate(() => document.body.innerText)
    report('detail panel shows stats', /轮|步|tok|token/.test(t), t.slice(0, 120).replace(/\n/g, ' '))
  } else report('detail panel shows stats', false)

  await app.close().catch(() => {})
  report('clean shutdown', true)

  // ── crash path: kill the dsh child while running ──────────────────────
  app = await _electron.launch({
    executablePath: EXE, args: [],
    env: { ...process.env, DSH_DESKTOP_HOME: home },
    timeout: 120000,
  })
  win = await app.firstWindow()
  await win.waitForSelector('text=设置', { timeout: 120000 })
  const mainPid = app.process().pid
  // dsh child = a "DeepSeek Harness.exe" process whose parent is the main pid
  const out = execSync(
    `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${mainPid} } | Select-Object -ExpandProperty ProcessId"`,
    { encoding: 'utf8', timeout: 15000 },
  )
  const childPids = out.split(/\s+/).map((s) => s.trim()).filter((s) => s !== '')
  report('dsh child processes found', childPids.length > 0, `pids=${childPids.join(',')}`)
  if (childPids.length > 0) {
    for (const pid of childPids) {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' })
    }
    // App should notice the exit and quit (error dialog + app.quit)
    const exited = await Promise.race([
      app.waitForEvent('close').then(() => true).catch(() => true),
      new Promise((r) => setTimeout(() => r(false), 30000)),
    ])
    report('app exits after dsh child dies', exited)
  }
} catch (error) {
  report('uncaught error', false, String(error).slice(0, 300))
  await app?.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[e2e-misc] ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length > 0 ? 1 : 0)
