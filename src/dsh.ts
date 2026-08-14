/**
 * dsh web server lifecycle for the desktop shell: resolve the dsh launcher
 * (bundled package, the global npm install, an explicit override, or PATH),
 * spawn `--profile web --port 0`, and turn the printed URL line into a
 * readiness promise. Pure Node — no Electron imports, so the smoke script can
 * drive the exact same code under plain node.
 * @module dsh
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

/** A resolved dsh launcher: an absolute script path, or a command name on PATH. */
export type DshLauncher =
  | { kind: 'script'; bin: string }
  | { kind: 'command'; name: string }

const require = createRequire(import.meta.url)

/** The dsh Node engine contract (root package.json `engines`): `^22.19.0 || >=24.0.0`. */
export function nodeSatisfiesDshEngines(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)\./.exec(version)
  if (match === null) return false
  const major = Number(match[1])
  const minor = Number(match[2])
  return (major === 22 && minor >= 19) || major >= 24
}

/**
 * Resolve the dsh launcher, in order:
 * 1. `DSH_DESKTOP_DSH` — explicit override (absolute path to `lib/bin.js`).
 * 2. The bundled `@deepseek-ai/dsh` package (the app's own node_modules; also
 *    the packaged app's asar-unpacked copy).
 * 3. The global npm install on Windows (`%APPDATA%\npm\node_modules\...`).
 * 4. `dsh` on PATH.
 * @returns the launcher to spawn.
 */
export function resolveDshLauncher(): DshLauncher {
  const explicit = process.env.DSH_DESKTOP_DSH
  if (explicit !== undefined && explicit !== '') return { kind: 'script', bin: explicit }
  try {
    const bin = require.resolve('@deepseek-ai/dsh/lib/bin.js')
    return { kind: 'script', bin }
  } catch {
    // Not bundled; try the global install.
  }
  const globalBin = join(
    process.env.APPDATA ?? '',
    'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js',
  )
  if (existsSync(globalBin)) return { kind: 'script', bin: globalBin }
  return { kind: 'command', name: 'dsh' }
}

/** Options for {@link startDshWeb}. */
export interface StartDshWebOptions {
  /** Extra arguments appended after `--profile web --port 0`. */
  extraArgs?: readonly string[]
  /** Working directory of the dsh process (its default filesystem location). */
  cwd?: string
  /** `DSH_HOME` override; isolates the desktop app's profiles, credentials, and sessions. */
  dshHome?: string
  /** How long to wait for the URL line before failing (ms). Default 120000. */
  timeoutMs?: number
  /** Line log callback (stdout/stderr of the dsh process). */
  onLog?: (stream: 'stdout' | 'stderr', line: string) => void
}

/** A running dsh web server. */
export interface DshWebServer {
  /** The resolved GUI URL (`http://127.0.0.1:<os-assigned-port>`). */
  url: string
  /** The spawned dsh process. */
  child: ChildProcess
  /** Terminate the process tree and settle when it has exited. */
  stop(): Promise<void>
}

/** The readiness line `dsh web: http://127.0.0.1:<port>` printed by the web-app glue. */
const URL_LINE = /^dsh web: (https?:\/\/\S+)/

/**
 * Resolve whether the spawned dsh should use the in-page browse directory
 * picker. The web profile's auto picker resolves `browse` when `SSH_CONNECTION`
 * or `SSH_TTY` is present in the environment (its "operator may not see the
 * host display" signal), and mounts the matching client surface into the
 * workspace picker. The desktop shell sets the marker by default because the
 * native Win32 picker's worker crashes on this stack (koffi NAPI fatal inside
 * readUtf16 when reading the chosen path — see the README). `SSH_CONNECTION`
 * is read only by the picker resolver in the installed dependency tree.
 * `DSH_DESKTOP_NATIVE_PICKER=1` opts back into the native dialog.
 * @returns the environment additions, or an empty object when opted out.
 */
export function pickerEnvironment(): Record<string, string> {
  if ((process.env.DSH_DESKTOP_NATIVE_PICKER ?? '') !== '') return {}
  return { SSH_CONNECTION: 'dsh-desktop' }
}

/**
 * Spawn `dsh --profile web --port 0` and resolve with the printed GUI URL.
 * A script launcher runs under `process.execPath` (Electron's embedded Node
 * when running in the desktop shell; the same executable with
 * `ELECTRON_RUN_AS_NODE` set; plain node ignores the variable), so the app
 * never depends on a system Node installation — the engine check guards that.
 * Rejects on spawn failure, early exit, or timeout, killing the child first.
 * @param options - spawn and readiness options.
 * @returns the ready server; the caller owns `stop()`.
 */
export function startDshWeb(options: StartDshWebOptions = {}): Promise<DshWebServer> {
  const launcher = resolveDshLauncher()
  const inner = ['--profile', 'web', '--port', '0', ...(options.extraArgs ?? [])]
  // `--expose-internals` (before the script) lets the Loader reach Node
  // internals without its native `node-addon-require-builtin` helper, which
  // cannot load under Electron's embedded Node (ABI mismatch). The web
  // profile's HMR watcher requires `loader.internal`, so the flag is
  // mandatory on the script path.
  const argv = launcher.kind === 'script' ? ['--expose-internals', launcher.bin, ...inner] : inner
  const child = spawn(launcher.kind === 'script' ? process.execPath : launcher.name, argv, {
    cwd: options.cwd ?? homedir(),
    env: {
      ...process.env,
      ...pickerEnvironment(),
      ...(launcher.kind === 'script' ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...(options.dshHome !== undefined ? { DSH_HOME: options.dshHome } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  return new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? 120000
    const stderrTail: string[] = []
    let settled = false
    let timer: NodeJS.Timeout | undefined

    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      void stopProcess(child)
      reject(error)
    }

    timer = setTimeout(() => {
      fail(new Error(`dsh did not print its URL within ${String(timeoutMs)}ms`))
    }, timeoutMs)

    child.once('error', (error) => {
      fail(new Error(`failed to spawn dsh: ${error.message}`))
    })
    child.once('exit', (code, signal) => {
      if (settled) return
      const tail = stderrTail.slice(-10).join('\n')
      fail(new Error(
        `dsh exited before readiness (code ${String(code ?? 'null')}, signal ${String(signal ?? 'null')})`
        + (tail === '' ? '' : `\n--- stderr tail ---\n${tail}`),
      ))
    })

    const onLine = (stream: 'stdout' | 'stderr', line: string): void => {
      options.onLog?.(stream, line)
      if (stream === 'stderr') {
        stderrTail.push(line)
        if (stderrTail.length > 200) stderrTail.shift()
        return
      }
      const match = URL_LINE.exec(line)
      if (match === null) return
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve({ url: match[1] as string, child, stop: () => stopProcess(child) })
    }

    if (child.stdout !== null) {
      const stdoutLines = createInterface({ input: child.stdout })
      stdoutLines.on('line', (line) => { onLine('stdout', line) })
    }
    if (child.stderr !== null) {
      const stderrLines = createInterface({ input: child.stderr })
      stderrLines.on('line', (line) => { onLine('stderr', line) })
    }
  })
}

/**
 * Terminate a dsh process tree and settle when it has exited. Windows kills
 * the whole tree through `taskkill /T` (the harness spawns grandchildren);
 * other platforms send SIGTERM then SIGKILL after a grace period.
 * @param child - the process to terminate.
 * @returns a promise settling when the process has exited.
 */
export function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const force = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* already gone */ }
    }, 5000)
    child.once('exit', () => {
      clearTimeout(force)
      resolve()
    })
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      killer.once('error', () => {
        try { child.kill() } catch { /* already gone */ }
      })
    } else {
      try { child.kill('SIGTERM') } catch { /* already gone */ }
    }
  })
}
