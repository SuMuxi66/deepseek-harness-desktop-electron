// Crash path only: kill the dsh child process, expect the app to surface an
// error dialog and quit rather than hang.
import { _electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const EXE = process.env.E2E_EXE ?? 'E:\\deepseekharness\\DeepSeek Harness\\DeepSeek Harness.exe'
const home = join(tmpdir(), `dsh-e2e-crash-${Date.now()}`)
const app = await _electron.launch({
  executablePath: EXE, args: [],
  env: { ...process.env, DSH_DESKTOP_HOME: home },
  timeout: 120000,
})
const win = await app.firstWindow()
await win.waitForSelector('text=设置', { timeout: 120000 })
console.log('[crash] app running, main pid:', app.process().pid)

const out = execFileSync(
  'powershell.exe',
  ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${app.process().pid} } | Select-Object -ExpandProperty ProcessId) -join ','`],
  { encoding: 'utf8', timeout: 15000 },
)
const childPids = out.trim().split(',').filter((s) => s !== '')
console.log('[crash] child pids:', childPids.join(','))
if (childPids.length === 0) {
  console.log('[crash] FAIL: no direct child process found')
  await app.close().catch(() => {})
  process.exit(1)
}
// The dsh server is the main process's direct child; kill it.
const dshPid = childPids[0]
console.log('[crash] killing child', dshPid)
execFileSync('taskkill.exe', ['/PID', dshPid, '/T', '/F'], { stdio: 'ignore' })
console.log('[crash] dsh child killed, waiting for app to notice…')

const exited = await Promise.race([
  app.waitForEvent('close').then(() => true).catch(() => true),
  new Promise((r) => setTimeout(() => r(false), 30000)),
])
console.log(exited ? '[crash] PASS: app exited after dsh died (no hang)' : '[crash] FAIL: app still running 30s after dsh death')
process.exit(exited ? 0 : 1)
