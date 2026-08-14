/**
 * DeepSeek Harness desktop shell — Electron main process.
 *
 * Spawns `dsh --profile web --port 0` (see ./dsh.ts), opens the printed GUI
 * URL in a native BrowserWindow, and owns the child's lifetime: the process
 * tree is terminated on quit, and an unexpected server exit closes the app.
 * The renderer is a plain loopback page — no nodeIntegration, no preload —
 * exactly the browser surface `dsh web` serves.
 * @module main
 */

import { app, BrowserWindow, dialog } from 'electron'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { startDshWeb, type DshWebServer } from './dsh.js'

app.setName('DeepSeek Harness')

// A GUI-subsystem process owns no console: launched from a shortcut or from a
// launcher that has already exited, the stdout/stderr pipes are closed and
// every console write would throw EPIPE. Swallow stream errors so logging
// can never take the main process down.
process.stdout.on('error', () => {})
process.stderr.on('error', () => {})

/** Log a line without ever throwing (EPIPE on a closed console pipe). */
function log(level: 'log' | 'error', message: string): void {
  try {
    if (level === 'error') console.error(message)
    else console.log(message)
  } catch {
    // The console pipe is gone; the line is lost, the app is not.
  }
}

/** Whether quit is already shutting the server down (guards the exit handler). */
let stopping = false
let server: DshWebServer | undefined
let win: BrowserWindow | undefined

// Single instance: a second launch focuses the existing window instead of
// booting a second server on the same Harness home.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win === undefined) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then((): void => {
    void main().catch((error: unknown) => {
      log('error', `[desktop] startup failed: ${String(error)}`)
      dialog.showErrorBox('DeepSeek Harness failed to start', String(error))
      app.quit()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('before-quit', (event) => {
    if (stopping) return
    event.preventDefault()
    stopping = true
    void (async () => {
      await server?.stop()
      app.quit()
    })()
  })
}

/** Boot the dsh server, open the window, and wire teardown. */
async function main(): Promise<void> {
  const dshHome = process.env.DSH_DESKTOP_HOME
  const cwd = process.env.DSH_DESKTOP_CWD ?? homedir()
  const extraArgs = (process.env.DSH_DESKTOP_ARGS ?? '')
    .split(/\s+/)
    .filter((part) => part !== '')
  log('log', `[desktop] engine node ${process.versions.node}`)
  server = await startDshWeb({
    extraArgs,
    cwd,
    dshHome,
    onLog: (stream, line) => log(stream === 'stderr' ? 'error' : 'log', `[dsh:${stream}] ${line}`),
  })
  log('log', `[desktop] dsh ready at ${server.url}`)
  createWindow(server.url)
  server.child.once('exit', (code, signal) => {
    if (stopping) return
    log('error', `[desktop] dsh exited unexpectedly (code=${String(code ?? 'null')}, signal=${String(signal ?? 'null')})`)
    dialog.showErrorBox(
      'DeepSeek Harness stopped',
      `The dsh server exited unexpectedly (code ${String(code ?? 'unknown')}). The application will close.`,
    )
    app.quit()
  })
}

/** Create the main window and load the dsh GUI. */
function createWindow(url: string): void {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'DeepSeek Harness',
    icon: fileURLToPath(new URL('../build/icon.ico', import.meta.url)),
    autoHideMenuBar: true,
    backgroundColor: '#101014',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.once('ready-to-show', () => {
    win?.show()
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    if (errorCode === -3) return // ERR_ABORTED: navigation superseded, not a failure
    log('error', `[desktop] page load failed (${String(errorCode)}): ${errorDescription}`)
  })
  win.on('closed', () => {
    win = undefined
  })
  void win.loadURL(url)
}
