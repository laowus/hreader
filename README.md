# HReader

一个基于 **Tauri 2 + Vue 3 + TypeScript** 的桌面电子书阅读器。支持书架管理、多窗口阅读，以及 Edge TTS / 系统语音朗读。

## 功能特性

- **书架管理**：导入本地电子书，列表持久化在 `localStorage`，支持拖拽文件添加。
- **多窗口阅读**：每本书在独立窗口中打开，可同时阅读多本；关闭最后一个阅读窗口时自动返回书架主窗口。
- **多格式支持**：基于 [foliate-js](https://github.com/johnfactotum/foliate-js) 支持 `epub`、`mobi`、`azw`、`azw3`、`fb2`、`fbz`、`cbz`。
- **阅读体验**：翻页模式 / 滚动模式切换、目录导航、进度显示、CFI 定位、选中复制 CFI。
- **语音朗读**：
  - **Edge TTS**：通过独立 Node 子进程驱动 `msedge-tts`，流式返回音频，支持音色与语速设置。
  - **系统语音**：调用操作系统内置语音合成。
  - 支持暂停 / 继续 / 跳过 / 停止，并显示朗读进度与当前朗读文本。
- **无边框窗口**：`decorations: false` + 自定义标题栏与窗口控制（拖动、最小化、最大化、关闭）。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面框架 | Tauri 2（Rust） |
| 前端 | Vue 3（`<script setup>`）+ TypeScript |
| 构建 | Vite 8 |
| 电子书渲染 | foliate-js |
| 图标 | lucide-vue-next |
| 朗读 | msedge-tts（Node 子进程）+ Tauri 系统语音命令 |
| 打包 | npm |

## 环境要求

- [Node.js](https://nodejs.org/)（含 `npm`；朗读引擎依赖 `node` 可执行文件）
- [Rust](https://www.rust-lang.org/tools/install) 与 Cargo
- Tauri 的系统依赖（Windows 上为 WebView2 与 MSVC 构建工具）

## 快速开始

```bash
# 安装依赖
npm install

# 开发模式（自动启动 Vite 与 Tauri 窗口）
npm run tauri dev

# 仅启动前端（浏览器中调试 UI）
npm run dev

# 类型检查 + 生产构建
npm run build

# 打包安装程序
npm run tauri build
```

> 注意：`npm run dev` 只在浏览器打开前端页面，涉及 Tauri API（文件对话框、多窗口、朗读）的功能需在 `npm run tauri dev` 下使用。

## 项目结构

```
hreader/
├─ scripts/
│  └─ tts-worker.mjs          # Edge TTS Node 子进程（stdin/stdout JSON 通信）
├─ src/
│  ├─ main.ts                 # 入口：按 URL 参数决定挂载书架 App 还是 ReaderApp
│  ├─ App.vue                 # 主窗口：书架（LibraryView）
│  ├─ ReaderApp.vue           # 阅读窗口：渲染、翻页、目录、朗读控制
│  ├─ components/
│  │  ├─ LibraryView.vue      # 书架列表、导入、打开
│  │  └─ WindowControls.vue   # 无边框窗口的标题栏控制按钮
│  └─ core/
│     ├─ reader.ts            # foliate-js 封装、文件选取、Tauri 文件读取
│     ├─ useLibrary.ts        # 书架状态与持久化
│     ├─ useReader.ts         # 阅读状态：目录、翻页、进度、CFI
│     ├─ useTts.ts            # 朗读控制与进度
│     └─ windows.ts           # 多窗口创建、窗口标签分配、URL 参数解析
├─ src-tauri/
│  ├─ src/
│  │  ├─ lib.rs               # Tauri 命令注册、分片文件读取、窗口事件
│  │  ├─ tts.rs               # 朗读子进程管理、事件回传
│  │  └─ main.rs              # 二进制入口
│  ├─ capabilities/default.json # 窗口与插件权限（含 reader-* 窗口）
│  └─ tauri.conf.json         # 产品名、窗口配置、打包资源
└─ index.html
```

## 核心实现思路

### 单前端、双应用

`src/main.ts` 根据 URL 是否带 `book` 参数决定挂载哪个根组件：

- 无参 → `App.vue`（书架主窗口）
- 有 `book` 参数 → `ReaderApp.vue`（阅读窗口）

`src/core/windows.ts` 中的 `openReaderWindow` 会为每本书分配唯一窗口标签（`reader-0`、`reader-1`…），并以 URL 参数携带书籍路径与 id 打开新窗口。

### 大文件读取

前端不直接读取电子书内容，而是调用 Rust 命令：

1. `open_epub(path, token)`：Rust 侧读取文件字节，按 `token` 暂存于内存。
2. `read_opened_file(token)`：以二进制响应返回内容。
3. `release_opened_file(token)`：用完释放。

这样避免了前端对大文件路径的权限问题，也绕开了 WebView 的文件访问限制。

### 朗读架构

- `tts.rs` 启动 `node scripts/tts-worker.mjs` 子进程，通过 `stdin`/`stdout` 的 JSON 行通信。
- 子进程内使用 `msedge-tts` 合成音频，逐块返回 base64，Rust 通过 Tauri 事件推送给前端。
- 打包时 `tts-worker.mjs` 与 `node_modules/msedge-tts`、`node_modules/ws` 作为资源随应用分发（见 `tauri.conf.json` 的 `bundle.resources`）。

## 支持的格式

| 扩展名 | 格式 |
|---|---|
| `.epub` | EPUB |
| `.mobi` / `.azw` / `.azw3` | Kindle |
| `.fb2` / `.fbz` | FictionBook |
| `.cbz` | 漫画压缩包 |

## 开发建议

- VS Code + [Vue - Official](https://marketplace.visualstudio.com/items?itemName=Vue.volar) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)。
- 修改 `src-tauri/capabilities/default.json` 时注意 `windows` 字段需包含 `reader-*`，否则阅读窗口会缺少窗口控制权限。
- 修改朗读引擎时同时更新 `tauri.conf.json` 的资源清单，否则打包后找不到脚本。

## 许可证

未指定。