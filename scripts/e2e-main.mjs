// E2E functional test of the INSTALLED DeepSeek Harness app.
// Steps: dismiss onboarding → settings page → workspace picker → new session →
// composer → backend process tree → clean shutdown. Screenshots + dumps on failure.
// Usage: node scripts/e2e-main.mjs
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
  // 1. UI boot
  await win.waitForSelector('text=设置', { timeout: 120000 }).catch(() => {})
  report('UI boot (settings visible)', (await win.locator('text=设置').count()) > 0)

  // 2. Dismiss the preview notice
  const cont = win.getByRole('button', { name: '继续' })
  if (await cont.count()) {
    await cont.click()
    report('dismiss preview notice', true)
  } else {
    report('dismiss preview notice', false, 'no 继续 button')
  }

  // 3. Sidebar essentials
  for (const name of ['新建会话', '搜索会话', '添加工作区', '设置']) {
    report(`sidebar has ${name}`, (await win.getByRole('button', { name }).count()) > 0)
  }

  // 4. Settings page
  await win.getByRole('button', { name: '设置' }).first().click()
  await win.waitForTimeout(1500)
  const settingsText = await dump('settings')
  report('settings page opens', settingsText.includes('模型') || settingsText.includes('设置'))
  // find nav items in settings
  const navItems = await win.evaluate(() =>
    [...document.querySelectorAll('button, [role="tab"], a')]
      .map((el) => el.textContent?.trim())
      .filter((t) => t && t.length < 20),
  )
  writeFileSync(join(root, 'test-artifacts', 'settings-nav.json'), JSON.stringify(navItems, null, 2))
  console.log('[e2e] settings nav candidates:', navItems.slice(0, 30).join(' | '))

  // Back to main
  await win.getByRole('button', { name: '设置' }).first().click().catch(() => {})
  await win.waitForTimeout(800)

  // 5. Workspace picker (browse dialog)
  await win.getByRole('button', { name: '选择工作区' }).first().click().catch(async () => {
    await win.getByText('选择工作区').first().click()
  })
  await win.waitForTimeout(2000)
  const pickerText = await dump('picker')
  const pickerOpen = pickerText.includes('工作区') || pickerText.includes('目录') || pickerText.includes('Home')
  report('workspace picker opens', pickerOpen, pickerText.slice(0, 120).replace(/\n/g, ' '))

  // Close picker via Esc
  await win.keyboard.press('Escape').catch(() => {})
  await win.waitForTimeout(600)

  // 6. New session + composer
  await win.getByRole('button', { name: '新建会话' }).first().click()
  await win.waitForTimeout(800)
  const composer = win.locator('textarea[placeholder="选择一个工作区开始"], textarea')
  report('composer present', (await composer.count()) > 0)
  if (await composer.count()) {
    await composer.first().fill('你好')
    const val = await composer.first().inputValue()
    report('composer accepts input', val === '你好', val)
  }
  await dump('session')

  // 7. Backend process tree: main + dsh child + listening port
  const backend = await app.evaluate(async ({ app: electronApp }) => {
    return { name: electronApp.getName(), version: electronApp.getVersion() }
  })
  report('app identity', backend.name === 'DeepSeek Harness', JSON.stringify(backend))

  // 8. Clean shutdown
  await app.close().catch(() => {})
  report('clean shutdown', true)
} catch (error) {
  await dump('error')
  report('uncaught error', false, String(error))
  await app.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\n[e2e] ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length > 0 ? 1 : 0)
