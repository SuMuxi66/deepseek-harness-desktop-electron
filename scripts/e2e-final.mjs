// Final two checks: session detail panel, and the dsh-child crash path.
import { _electron } from 'playwright-core'
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const EXE = process.env.E2E_EXE ?? 'E:\\deepseekharness\\DeepSeek Harness\\DeepSeek Harness.exe'
const results = []
const report = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}
const home = join(tmpdir(), `dsh-e2e-final-${Date.now()}`)

let app = null
try {
  // ── detail panel ───────────────────────────────────────────────────────
  app = await _electron.launch({ executablePath: EXE, args: [], env: { ...process.env, DSH_DESKTOP_HOME: home }, timeout: 120000 })
  let win = await app.firstWindow()
  await win.waitForSelector('text=设置', { timeout: 120000 })
  const cont = win.getByRole('button', { name: '继续' })
  if (await cont.count()) await cont.click()
  await win.getByRole('button', { name: '选择工作区' }).first().click()
  await win.waitForTimeout(2500)
  const hb = win.getByText('主目录', { exact: true })
  if (await hb.count()) await hb.click()
  await win.waitForTimeout(1500)
  const open = win.getByRole('button', { name: '打开' })
  if (await open.count()) { await open.click(); await win.waitForTimeout(2500) }
  await win.getByRole('button', { name: '新建会话' }).first().click()
  await win.waitForTimeout(800)
  await win.locator('textarea:not([readonly])').first().fill('测试详情')
  await win.getByRole('button', { name: '发送消息' }).click().catch(() => win.keyboard.press('Enter'))
  let done = false
  for (let i = 0; i < 75; i++) {
    await win.waitForTimeout(2000)
    if ((await win.evaluate(() => document.body.innerText)).includes('用时')) { done = true; break }
  }
  report('reply ok', done)
  const detailBtn = win.getByText('详情', { exact: true }).first()
  if (await detailBtn.count()) {
    await detailBtn.click()
    await win.waitForTimeout(1500)
    const t = await win.evaluate(() => document.body.innerText)
    report('detail panel shows stats', /轮|步|tok/.test(t), t.slice(0, 150).replace(/\n/g, ' '))
  } else report('detail panel shows stats', false)
  await app.close().catch(() => {})

  // ── crash path ────────────────────────────────────────────────────────
  app = await _electron.launch({ executablePath: EXE, args: [], env: { ...process.env, DSH_DESKTOP_HOME: home }, timeout: 120000 })
  win = await app.firstWindow()
  await win.waitForSelector('text=设置', { timeout: 120000 })
  const mainPid = app.process().pid
  const out = execSync(
    `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${mainPid} } | Select-Object -ExpandProperty ProcessId"`,
    { encoding: 'utf8', timeout: 15000 },
  )
  const childPids = out.split(/\s+/).map((s) => s.trim()).filter((s) => s !== '')
  report('dsh child process found', childPids.length > 0, childPids.join(','))
  if (childPids.length > 0) {
    for (const pid of childPids) execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' })
    const exited = await Promise.race([
      app.waitForEvent('close').then(() => true).catch(() => true),
      new Promise((r) => setTimeout(() => r(false), 30000)),
    ])
    report('app exits after dsh child dies (no hang)', exited)
  }
} catch (error) {
  report('uncaught error', false, String(error).slice(0, 300))
  await app?.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[e2e-final] ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length > 0 ? 1 : 0)
