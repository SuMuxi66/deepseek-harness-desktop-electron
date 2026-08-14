# DeepSeek Harness Desktop

DeepSeek Harness 的桌面客户端（Electron 壳）：启动真实的 `dsh` 服务，把 Web UI 装进原生窗口。
无需安装 Node.js（应用自带 Electron 内嵌 Node 24），开箱即用。

## 安装与使用

1. **下载**：从 [Releases](https://github.com/SuMuxi66/deepseek-harness-desktop-electron/releases)
   下载最新版安装包（`DeepSeek.Harness.Setup.<版本>.exe`，约 130 MB）。
2. **安装**：双击安装包，选择安装目录完成安装（不需要任何其他运行时）。
3. **启动**：打开 "DeepSeek Harness"。
4. **配置模型**：进入 **设置 → 模型**，填入你的 DeepSeek API Key
   （也支持其他 Provider，见 [DeepSeek Harness 官方文档](https://github.com/deepseek-ai/deepseek-harness)）。
5. **选择工作空间**：点击 **选择文件夹**，在页面内目录浏览器中挑选一个项目目录。
6. **开始对话**：发送消息即可（可读写工作区文件、运行命令、委派子任务等）。

> 注意：桌面端与命令行 `dsh` 默认共享 `~/.dsh`（凭据、会话、插件配置）。
> 不要同时运行浏览器版 `dsh web` 和桌面端——需要隔离时设置环境变量 `DSH_DESKTOP_HOME`。

## 开发与构建

```sh
git clone https://github.com/SuMuxi66/deepseek-harness-desktop-electron.git
cd deepseek-harness-desktop-electron
npm install --no-workspaces
npm run smoke        # 契约测试（spawn dsh → 解析 URL → 清理），无需 Electron
npm start            # 开发模式启动
npm run dist:dir     # 免安装版 → release/win-unpacked
npm run dist         # NSIS 安装包 → release/DeepSeek Harness Setup <ver>.exe
```

打包要点（`electron-builder.yml`）：

- **`asar: false`** — 插件的 profile 修复步骤会把 `$DSH_HOME/profiles/node_modules`
  的 junction 指到 dsh 安装树；Windows junction 无法指向 asar 虚拟路径，
  所以全部文件以真实路径分发。
- **`npmRebuild: false`** — 原生依赖（node-pty、koffi 等）自带平台预编译产物。
- **`signExecutable: false`** — 跳过代码签名，但仍写入图标和版本元数据。
- **`scripts/ensure-runtime-deps.mjs`** — 修补 electron-builder 收集遗漏的
  `@deepseek-ai/*` peer 依赖（如 `cordis-plugin-group`），在打 NSIS 前补齐。
- 依赖用 **npm** 安装（`package-lock.json` 收集完整；pnpm lockfile 会漏包）。
- 访问 GitHub 受限的网络可设置：
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`、
  `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

## 工作原理

1. `src/dsh.ts` 按顺序解析 dsh 启动器：`DSH_DESKTOP_DSH` 覆盖 →
   内置 `@deepseek-ai/dsh` 包 → 全局 npm 安装 → `PATH` 上的 `dsh`。
2. 以 `--profile web --port 0` 启动（端口由系统分配），解析输出中的就绪行
   `dsh web: http://127.0.0.1:<port>`。
3. 脚本启动器通过 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 运行
   （Electron 40 内嵌 Node 24.15，满足 dsh 的 `^22.19 || >=24` 引擎要求），
   并传递 `--expose-internals`（Loader 的 HMR 服务需要它）。
4. `src/main.ts` 打开窗口；退出时终止整个进程树（Windows 用 `taskkill /T`）。

## 环境变量

| 变量 | 含义 |
|---|---|
| `DSH_DESKTOP_DSH` | 指定 `lib/bin.js` 的绝对路径（跳过启动器解析） |
| `DSH_DESKTOP_HOME` | 给 dsh 的 `DSH_HOME`（隔离配置/凭据/会话） |
| `DSH_DESKTOP_CWD` | dsh 的工作目录（默认：用户主目录） |
| `DSH_DESKTOP_ARGS` | 追加到 `--profile web --port 0` 之后的额外参数（空格分隔） |
| `DSH_DESKTOP_NATIVE_PICKER` | 非空时改用原生 Win32 文件夹对话框 |

## 目录选择器说明

桌面端默认在 dsh 环境中设置 `SSH_CONNECTION`，让 web profile 的自动目录选择器
解析为 **browse** 交互（页面内目录浏览器）。原因是原生 Win32 选择器的 worker
在这套环境上会崩溃（koffi 的 NAPI 互操作在 `readUtf16()` 读取所选路径时触发
`FATAL ERROR: Error::New napi_get_last_error_info`，worker 静默退出并报
"worker exited before reporting a result"）——该问题与运行环境无关（纯 Node 和
Electron 的 Node 都会触发，浏览器版 `dsh web` 同样受影响），修复应在上游
（koffi 版本 / `readUtf16` 实现）。设置 `DSH_DESKTOP_NATIVE_PICKER=1` 可切回原生对话框。

## 功能测试

仓库内置了基于 Playwright 的 Electron 驱动测试（针对已安装的程序）：

```sh
$env:DEEPSEEK_API_KEY = "sk-…"   # 真实对话用例需要
node scripts/e2e-main.mjs   # 冒烟：启动/侧边栏/设置/选择器/输入/清理
node scripts/e2e-real.mjs   # 真实端到端：选工作区 → 发消息 → 等 AI 回复
node scripts/e2e-deep.mjs   # 深度：轨迹/消息操作/持久化/模型页/主题/单实例
node scripts/e2e-misc.mjs   # 杂项：插件页/预设页
node scripts/e2e-crash.mjs  # 容错：杀 dsh 子进程，应用应弹错退出而非挂死
```

默认驱动 `E:\deepseekharness\DeepSeek Harness\DeepSeek Harness.exe`，
可用环境变量 `E2E_EXE` 覆盖。截图与现场文本输出到 `test-artifacts/`（不入库）。

## 已知限制

- **每个 `DSH_HOME` 同时只能跑一个实例**：桌面端与 CLI 默认共享 `~/.dsh`，
  不要与浏览器版 `dsh web` 同时运行。
- **尚无原生集成**：窗口是回环页面，需要浏览器载体能力的功能（目录选择、
  路径打开）与浏览器行为一致；上游规划的 Electron 深度集成
  （`file://` + IPC 桥、进程内启动）是更大的后续工作。
