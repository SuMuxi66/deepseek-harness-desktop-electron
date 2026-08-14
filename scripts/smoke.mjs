/**
 * Plain-node smoke test for the dsh spawn contract: boot a real dsh web
 * server into a throwaway DSH_HOME, wait for its printed URL, then terminate
 * the process tree. Runs the exact same code the Electron shell uses.
 * Usage: `npm run smoke` (or `node scripts/smoke.mjs` after a build).
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDshWeb, stopProcess } from '../lib/dsh.js'

const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-smoke-'))
console.log(`[smoke] DSH_HOME = ${home}`)

let server = undefined
try {
  server = await startDshWeb({
    dshHome: home,
    onLog: (stream, line) => console.log(`[smoke:${stream}] ${line}`),
  })
  console.log(`[smoke] READY ${server.url}`)
  // Give the tree a moment to settle before tearing it down.
  await new Promise((resolve) => setTimeout(resolve, 3000))
  console.log('[smoke] stopping…')
  await server.stop()
  server = undefined
  console.log('[smoke] OK')
} finally {
  if (server !== undefined) await stopProcess(server.child).catch(() => {})
  rmSync(home, { recursive: true, force: true })
}
