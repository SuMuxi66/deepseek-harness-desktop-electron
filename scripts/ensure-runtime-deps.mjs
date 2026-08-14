// Copy runtime packages electron-builder's dependency collection missed into
// the packaged app. electron-builder detects the monorepo workspace root (the
// repo's pnpm `packageManager` + `workspaces` fields) and its pnpm-mode
// collection silently drops peer-dependency packages such as
// @deepseek-ai/cordis-plugin-group and the dsh-* library packages, which the
// harness resolves from the installed tree at runtime.
// Run after `electron-builder --dir` (or after `--win nsis`'s packaging step).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const devScope = join(root, 'node_modules', '@deepseek-ai')
const appDir = process.argv[2] ?? join(root, 'release', 'win-unpacked', 'resources', 'app')
const packedScope = join(appDir, 'node_modules', '@deepseek-ai')

if (!existsSync(devScope)) {
  console.error('[ensure-runtime-deps] dev @deepseek-ai scope missing; run npm install first')
  process.exit(1)
}
if (!existsSync(packedScope)) {
  console.error(`[ensure-runtime-deps] packaged app scope missing: ${packedScope}`)
  process.exit(1)
}

const devNames = readdirSync(devScope)
const packedNames = readdirSync(packedScope)
let copied = 0
for (const name of devNames) {
  if (packedNames.includes(name)) continue
  const source = join(devScope, name)
  const target = join(packedScope, name)
  mkdirSync(dirname(target), { recursive: true })
  rmSync(target, { recursive: true, force: true })
  cpSync(source, target, { recursive: true })
  copied += 1
  console.log(`[ensure-runtime-deps] copied ${name}`)
}
console.log(`[ensure-runtime-deps] done: ${copied} package(s) copied`)
