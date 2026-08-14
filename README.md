# DeepSeek Harness Desktop

Electron desktop shell for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web UI.
It spawns a real `dsh --profile web --port 0` server and opens the printed GUI
URL in a native BrowserWindow — the renderer is the exact browser surface
`dsh web` serves, with `contextIsolation`, no `nodeIntegration`, and no preload.

## How it works

1. `src/dsh.ts` resolves the dsh launcher, in order:
   `DSH_DESKTOP_DSH` override → the bundled `@deepseek-ai/dsh` package (the
   packaged app) → the global npm install (`%APPDATA%\npm\node_modules\...`) →
   `dsh` on PATH.
2. It spawns `--profile web --port 0` (OS-assigned port) and resolves the
   printed readiness line `dsh web: http://127.0.0.1:<port>`.
3. A script launcher runs under `process.execPath` with `ELECTRON_RUN_AS_NODE=1`
   (Electron's embedded Node — Electron 40 embeds Node 24.15, satisfying dsh's
   `^22.19 || >=24` engine contract), so the packaged app needs no system Node.
   The spawn passes `--expose-internals`: the Loader's HMR service requires
   `loader.internal`, which otherwise needs the `node-addon-require-builtin`
   native helper — unavailable under Electron's embedded Node (ABI mismatch).
4. `src/main.ts` opens the window, and on quit terminates the whole process
   tree (`taskkill /T` on Windows — the harness spawns grandchildren).

## Development

```sh
npm install --no-workspaces
npm run build                 # tsc → lib/ + regenerate build/icon.ico
npm run smoke                 # plain-node boot test against a throwaway DSH_HOME
npm start                     # build + launch Electron
```

`npm run smoke` needs no Electron and validates the spawn/URL/kill contract.

Environment overrides:

| Variable | Meaning |
|---|---|
| `DSH_DESKTOP_DSH` | Absolute path to a `lib/bin.js` to launch instead of resolution |
| `DSH_DESKTOP_HOME` | `DSH_HOME` for the spawned dsh (isolate profiles/credentials/sessions) |
| `DSH_DESKTOP_CWD` | Working directory of the spawned dsh (default: user home) |
| `DSH_DESKTOP_ARGS` | Extra space-separated arguments appended to `--profile web --port 0` |
| `DSH_DESKTOP_NATIVE_PICKER` | Non-empty opts back into the native Win32 folder dialog |

## Directory picker

The shell sets `SSH_CONNECTION` in the spawned dsh's environment, which the
web profile's auto directory-picker resolves as its "operator may not see the
host display" signal and answers with the **browse** interaction (the in-page
directory browser), mounting both the browse host backend and its client
surface. The native Win32 picker's worker crashes on this stack — koffi's NAPI
interop dies with `FATAL ERROR: Error::New napi_get_last_error_info` inside
`readUtf16()` while reading the chosen path (`worker.cjs:22` → `resultPath`),
so the worker exits without reporting ("worker exited before reporting a
result"). The crash is runtime-independent (plain node and Electron's node
both hit it; the browser GUI's `dsh web` picker is equally affected) and
belongs upstream (koffi version / `readUtf16` fix). `SSH_CONNECTION` is read
only by the picker resolver in the installed dependency tree; set
`DSH_DESKTOP_NATIVE_PICKER=1` to restore the native dialog.

## Packaging

```sh
npm run dist:dir   # unpacked app under release/win-unpacked (fast check)
npm run dist       # NSIS installer under release/ (DeepSeek Harness Setup <ver>.exe)
```

The installer is a single ~130 MB NSIS exe; the app needs no system Node
(runs dsh on Electron's embedded Node) and no other runtime.

Notes on the packaging setup (`electron-builder.yml`):

- **`asar: false`** — the harness's profile heal step
  (`healProfilesModuleFallback`) creates junctions from `$DSH_HOME/profiles/node_modules`
  into the dsh install tree; a Windows junction cannot target an asar virtual
  path, so with asar enabled every link is dangling and bare plugin names fail
  to resolve from the profile directory. All files ship unpacked instead.
- **`npmRebuild: false`** — native deps (node-pty, koffi,
  node-addon-require-builtin, sharp) ship platform prebuilds; source rebuilds
  need a full node-gyp toolchain.
- **`signExecutable: false`** — code signing is skipped, but rcedit still
  applies the icon and version metadata; no certificate is needed.
- **`scripts/ensure-runtime-deps.mjs`** — electron-builder's dependency
  collection (pnpm-mode, triggered by the monorepo workspace detection)
  silently drops peer-dependency packages such as
  `@deepseek-ai/cordis-plugin-group`; `dist` runs this script to copy the
  missing `@deepseek-ai/*` packages into `release/win-unpacked` before the
  `--prepackaged` NSIS step.
- **Install deps with npm, not pnpm**: `npm install --no-workspaces`.
  electron-builder collects the dependency tree from `package-lock.json`
  (pnpm's lockfile produced a broken collection that silently dropped nested
  packages).
- **GitHub-unreachable networks**: electron-builder downloads the Electron zip
  and toolchains from GitHub. If downloads time out, set
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` and
  `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`.

## Known limitations

- **One harness instance per `DSH_HOME`**: the app shares `~/.dsh` with the
  CLI by default (same profiles, credentials, sessions). Do not run a browser
  `dsh web` and the desktop app on the same home at the same time — set
  `DSH_DESKTOP_HOME` to a dedicated directory for isolation.
- **No native integration yet**: the window is a loopback page, so host
  features that require the browser carrier (directory picker, path opener)
  behave exactly as in a browser — the webserver README's planned Electron
  path (`file://` + IPC bridge, in-process boot) is a larger follow-up.
