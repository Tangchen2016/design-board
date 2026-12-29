# Design Board

**面向人机协作的 macOS 原生图层式产品设计稿工具**（兼容 Pen 节点树格式）。

在 Design Board 里，设计稿不是黑盒二进制文件，而是结构清晰、可版本控制的 JSON 图层树。**你**负责在原生桌面端浏览、批注、演示与细节微调；**AI Agent**（Claude Code、Codex、Antigravity、Gemini CLI 等）通过 `dboard` 命令行与声明式操作脚本批量出图、改稿和处理批注——每一次修改都经过结构校验、真实渲染探针检查并记入历史，支持一键撤销。

---

## 目录

- [核心特性](#核心特性)
- [架构概览](#架构概览)
- [快速开始](#快速开始)
- [接入 AI Agent](#接入-ai-agent)
- [dboard 命令行与操作脚本](#dboard-命令行与操作脚本)
- [设计稿格式与数据目录](#设计稿格式与数据目录)
- [快捷键](#快捷键)
- [源码结构](#源码结构)
- [安全与稳定性设计](#安全与稳定性设计)
- [开发与测试](#开发与测试)

---

## 核心特性

- **Pen 式图层节点树**
  - 每块画板都是一棵声明式节点树，支持 `frame`、`text`、`rectangle`、`ellipse`、`path`、`svg` 及组件实例 `ref`。
  - 原生支持 Auto Layout（水平/垂直排列、`gap`、`padding`、`alignItems`、`justifyContent`、`fill_container` / `fit_content` 以及容器内绝对定位）、圆角、多边描边、虚线、阴影、CSS 渐变与图片填充。
- **人机协作闭环**
  - 画布上按 `C` 即可在任意坐标留下批注，随后一句「处理一下批注」交由 Agent 定位并修改。
  - Agent 的修改经由本地服务统一写入，自动刷新窗口并跳转到受影响的画板，同时在「历史」面板中展示修改者与摘要（每个项目保留最近 100 条），支持随时一键撤销（`⌘Z` 或 `dboard revert`）。
- **项目组与多组件库绑定（仿 Figma Team Libraries）**
  - 支持在项目之上建立「项目组（Group）」，并将任意设计稿项目标记为组件库、同时为一个项目组绑定**多个共享组件库**（支持优先级排序）。
  - 组内所有项目可直接通过 `{ "type": "ref", "ref": "<库id>:<组件id>" }` 复用绑定组件库中的组件（支持实例子节点覆写、外部图片自动寻址、消费方变量覆盖并缺省回退库变量）；组件库更新时，已打开的组内项目窗口实时同步重绘，删除仍被组内项目引用的组件自动拦截。
- **组件库与实例覆写**
  - 任意节点标记 `reusable: true` 即成为组件，在画板中以 `{ "type": "ref", "ref": "<组件id>" }` 放置实例。
  - 修改组件本体自动同步全部实例；修改实例内部子节点（`实例id/组件内id`）仅记录在该实例的 `descendants` 覆写中。
  - 删除仍被实例引用的组件会被拦截，支持通过 `X(实例id)` 解除关联还原为普通节点。
- **设计变量与多套风格（Themes）**
  - 支持定义多维风格（如 `mode: ["light", "dark"]`）与按风格分值的变量（如 `$canvas`、`$text`、`$brand`）。
  - 底部工具栏实时切换风格预览；单块画板或节点也可通过 `theme` 属性锁定特定风格；截图支持 `--theme mode=dark` 按风格导出。
- **Design / Dev 双模式（仿 Figma Dev Mode，`⇧D` 一键切换）**
  - **Design 模式**：支持双击直接编辑文字、拖拽调整图层顺序、右侧属性面板即时修改布局/样式/颜色，所有手动微调同样纳入历史与 `⌘Z` 撤销；按住 `Alt` 测量元素间距。
  - **Dev 模式**：切换为 Figma 标志性绿色只读视图（防误改与误撤销），选中后悬停任意元素**自动显示间距标注**；右侧面板提供盒模型图示、精确 CSS（支持 `var(--token)` 与 Hex 切换）/ Tailwind / JSON 代码一键复制、颜色与全局 `:root` Tokens 速览、文案/SVG/图片一键提取及 Agent 节点引用。
- **画布检视、演示与导出**
  - 提供浅灰 / 近白 / 深色三种画布背景；内置全屏演示模式（`P`）与 1x / 2x / 3x PNG / PDF 导出。
- **轻量原生 macOS 桌面应用**
  - Swift + `WKWebView` 原生外壳，支持多窗口同时打开多个项目（`⌘N`）。
  - 安装包极致精简（约 1.5 MB）：不打入 `node_modules` 与 Node 二进制，首次启动自动从 `nodejs.org` 下载固定版本 Node（`v22.22.3`）并校验 SHA-256。
  - 后台服务（`5199`）常驻与健康看护（断线自动重启），内置无头 `WKWebView` 截图与渲染校验服务（`5198`）。

---

## 架构概览

```mermaid
flowchart LR
  User["用户（Design Board.app）"] -->|"浏览 / 批注 / 属性微调 / ⌘Z"| WebUI["WKWebView 前端<br/>(画布 / 图层 / 属性 / 历史)"]
  Agent["AI Agent<br/>(Claude Code / Codex / Antigravity / Gemini CLI)"] -->|"dboard CLI + 操作脚本"| CLI["bin/dboard.mjs"]

  WebUI <-->|"HTTP /__api & /__poll (5199)"| Server["本地服务 server.ts / server.mjs<br/>(来源校验 + 串行写入队列)"]
  CLI <-->|"HTTP /__api (5199)"| Server

  Server -->|"查库快照 & 事务写回"| DB["db.ts (node:sqlite)<br/>design-board.db (WAL)"]
  Server -->|"受限子进程<br/>node --permission (零项目文件读权限)"| Ops["ops.ts / doc.ts<br/>(纯内存执行 + 结构校验)"]
  Server -->|"渲染探针 / 截图<br/>X-Design-Board (5198)"| Shot["app/shot.swift<br/>(内置 WKWebView 截图服务)"]
```

每次通过 `dboard design` 或右侧属性面板写入时，链路如下：

1. **隔离执行**：主进程从 SQLite 取出内存快照传给受限 Node 子进程（`--permission`）；子进程**零项目文件读权限**，不能读写数据库或拉起子进程。
2. **结构校验**：`doc.ts` 纯内存校验节点树结构、组件引用完整性、变量与主题合法性；单段脚本要么全部生效，要么整体失败。
3. **事务写入 + 渲染校验**：`store.ts` 在单次 SQLite 事务内写入变更与历史快照，随后调用内置截图服务对受影响画板做渲染探针检查；若渲染异常则在事务内自动还原并撤销该条历史。
4. **清理与推送**：校验通过后按项目裁剪保留最新 100 条历史，并通过 `/__poll` 通知所有已打开的窗口刷新并高亮定位。

---

## 快速开始

### 环境要求

- **操作系统**：macOS（支持 Apple Silicon 与 Intel）
- **开发 / 构建依赖**：
  - Node.js 22+（操作脚本隔离依赖 `--permission` 标志）
  - pnpm（或 npm）
  - Xcode Command Line Tools（用于 `swiftc` 编译 macOS 原生外壳）

### 1. 本地开发模式

```bash
git clone git@github.com:Tangchen2016/design-board.git
cd design-board
pnpm install
pnpm dev
```

启动后访问 `http://localhost:5199` 即可在浏览器中查看和调试（开发模式下直接读写仓库的 `projects/` 目录）。

### 2. 构建并运行 macOS App

```bash
pnpm app
# 等价于 sh app/build.sh
```

脚本会依次编译 Swift 原生外壳、构建前端静态资源、通过 `esbuild` 打包单文件服务端与脚本执行器，并生成应用图标，最终输出到：

```text
~/Applications/Design Board.app
```

首次启动 App 时会自动下载并校验固定版本的 Node 运行时到 `~/Library/Application Support/Design Board/runtime/node`，并在默认设计稿目录 `~/Design Board`（可在 App 设置中切换）初始化示例项目和 `AGENTS.md`。

### 3. 打包分发 DMG（可选）

```bash
sh app/dmg.sh
```

会在 `dist/` 目录生成 `DesignBoard-<日期>-<commit>.dmg`：
- 默认打未签名本地安装包；通过环境变量 `SIGN_ID="Developer ID Application: Your Name (TEAMID)"` 可启用 hardened runtime 签名；
- 启用签名且钥匙串中已配置公证凭据（默认 profile 名为 `design-board`，可通过 `NOTARY_PROFILE` 覆盖）时，会自动完成 Apple 公证与装订（staple）。

---

## 接入 AI Agent

Design Board 内置对主流本地编码 Agent 的一键接入，将 `dboard` 安装到 `~/.local/bin/dboard`，并将仓库内的 [`skill/design-board`](skill/design-board/SKILL.md) 软链到各 Agent 的 Skills 目录：

| Agent | Skill 目录 |
| --- | --- |
| Claude Code | `~/.claude/skills/design-board` |
| Codex | `~/.codex/skills/design-board` |
| Antigravity | `~/.gemini/config/skills/design-board` |
| Gemini CLI | `~/.gemini/skills/design-board` |

### 安装方式

- **方式一（推荐）**：打开 Design Board App，按 `⌘,` 进入 **设置 → Agent**，点击「一键安装到全部 Agent」。
- **方式二（命令行）**：
  ```bash
  node bin/dboard.mjs install
  dboard status
  ```

> `dboard` 包装脚本会自动优先使用 Design Board 内置下载的 Node 运行时，即使系统 PATH 未安装 Node 也能正常执行；App 升级后 Skill 和命令也会自动同步更新。

### 常用协作提示词

接入后，在任意项目里都可以直接对 Agent 说：

- **新增画板**：「在设计稿 `example` 项目的「主界面」页加一块画板，展示登录空状态与错误提示」
- **修改画板**：「改一下设计稿 `example` 的首页画板，把顶栏高度调到 44 并加大搜索框圆角」
- **处理批注**：「处理一下设计稿 `example` 的批注」
- **视觉自检**：「检查设计稿 `example` 这一页有没有没对齐、文字溢出或异常折行的地方并修掉」
- **照图还原**：「照这张截图在设计稿 `example` 的首页画一块高保真画板」

---

## `dboard` 命令行与操作脚本

所有读写均通过本地 Design Board 服务（`http://localhost:5199`）完成，**请始终通过 `dboard` 操作设计稿，不要直接手改 JSON 文件**。

### 常用命令

```bash
# ── 查看与检查 ────────────────────────────────────────────────
dboard projects                                # 列出所有项目
dboard boards <项目> [关键字]                   # 列出画板（id / 尺寸 / 页面与标题）
dboard tree <项目> [画板或节点id] [--depth N]   # 紧凑输出节点树
dboard get <项目> <节点id>                      # 查看节点完整 JSON
dboard vars <项目>                             # 查看风格维度与变量定义
dboard components <项目>                       # 查看组件库与各组件实例数
dboard shot <项目> <画板> [out.png] [--theme mode=dark]  # 截图并输出 PNG 路径
dboard comments <项目> [画板]                   # 查看用户留下的批注与画板坐标
dboard history <项目>                          # 查看改动历史

# ── 修改与版本回退 ────────────────────────────────────────────
dboard design <项目> -m "改动摘要" <<'OPS'      # 执行一段原子操作脚本
  ...
OPS
dboard revert <项目> [历史id]                   # 撤销最近一次或回退到指定历史之前
dboard new-project <id> [名称]                 # 创建新项目

# ── 项目组（Team）与多组件库 ──────────────────────────────────
dboard groups                                  # 列出所有 Team 及绑定的组件库
dboard group create <id> <名称> [--desc 说明]   # 新建 Team
dboard group delete <id>                       # 删除 Team（组内项目变为未分组）
dboard group assign <项目> <组id|none>         # 分配项目到 Team 或移出
dboard group bind-lib <组id> <库项目id>        # 为 Team 绑定组件库（可绑定多个）
dboard group unbind-lib <组id> <库项目id>      # 解除组件库绑定
dboard group set-libs <组id> <库1,库2|none>    # 按优先级顺序一次性配置多个组件库
  dboard new-library <id> <名称> [--preset antd|shadcn|element-plus|apple]   # 新建独立组件库（支持官方预设派生）
  dboard presets                                 # 列出内置官方组件库预设（Ant Design 5 / shadcn/ui / Element Plus / Apple HIG）
  dboard add-preset <预设id> [--id 新id]         # 一键添加内置组件库到工作区
  dboard lib-config <库id> [--react-pkg 包] [--vue-pkg 包]   # 配置组件库多框架 Code Targets（React / Vue）
  dboard lib-runtime <库id> <bundle.js> [bundle.css]         # 上传真实组件库 ESM Runtime Bundle 启用画布 L1 渲染
  dboard code <项目> [画板或节点id] [--target react|vue]      # 按组件契约输出真实 React / Vue 业务代码
dboard library <项目> <on|off>                 # 将已有项目转入/移出组件库

# ── 资源管理与单项目导入导出 ──────────────────────────────────
dboard asset list <项目>                       # 查看项目图片资源
dboard asset add <项目> <本地文件> [images/目标名]   # 上传图片到项目资源表
dboard asset rm <项目> <images/文件名>          # 删除项目图片资源
dboard export-project <项目> [out.dboard]       # 导出独立 .dboard 单文件（标准 SQLite）
dboard import-project <file.dboard> [--id 新id] [--overwrite]   # 导入 .dboard 文件
dboard dump-dir <项目> <输出目录>               # 双向导出为 JSON 目录结构
dboard migrate <旧目录> [--id 新id] [--overwrite]   # 迁移旧 JSON 目录项目到 SQLite

# ── App 联动与环境管理 ────────────────────────────────────────
dboard open <项目> [画板或节点id]               # 唤起 App 并聚焦到指定画板或节点
dboard install                                 # 安装 dboard 命令与各 Agent Skill
dboard status                                  # 查看命令与各 Agent 接入状态
```

> 可通过 `--by <名字>` 或环境变量 `DBOARD_AGENT` 指定历史记录中显示的改动者；未指定时会自动识别 `Claude Code`、`Codex`、`Antigravity` 等环境。

### 操作脚本原语

`dboard design` 从标准输入接收一段 JavaScript 操作脚本（语义对标 Pen 的 `batch_design`），整段脚本原子生效：

| 原语 | 说明 |
| --- | --- |
| `I(parentId, node, index?)` | 插入节点（支持嵌套 `children`）并返回新 `id`；传 `page("页面名")` 可新建画板 |
| `U(id, props)` | 合并更新节点属性；属性值为 `null` 表示删除该属性；支持 `"实例id/组件内id"` 覆写实例节点 |
| `R(id, node)` | 整体替换节点（保留原 `id` 与在父容器中的位置） |
| `D(id)` | 删除节点；传入画板 `id` 则删除整块画板 |
| `M(id, newParentId, index?)` | 移动节点顺序或跨容器移动；`M(画板id, page("目标页"), index?)` 调整画板归属与顺序 |
| `C(id, newParentId, overrides?)` | 深拷贝节点或画板，并可附加覆盖属性，返回新 `id` |
| `G(id)` | 读取节点当前数据 |
| `V({ name: value })` | 新增或更新设计变量（支持按风格维度存多套值） |
| `T({ axis: [values...] })` | 定义或更新风格维度（如 `T({ mode: ["light", "dark"] })`，首项为默认值） |
| `P(oldName, newName)` | 重命名页面 |
| `X(instanceId)` | 解除组件实例关联，展开为独立普通节点 |
| `log(...)` | 输出调试日志到命令标准输出 |

### 操作脚本示例

```bash
dboard design example -m "配置明暗变量并添加主操作按钮" <<'OPS'
// 1. 定义风格维度与多主题颜色变量
T({ mode: ["light", "dark"] })
V({
  brand: "#00aeec",
  text: {
    type: "color",
    value: [
      { value: "#18191c", theme: { mode: "light" } },
      { value: "#e3e5e7", theme: { mode: "dark" } }
    ]
  }
})

// 2. 更新已有文本并插入带 Auto Layout 的按钮
U("hero-title", { content: "欢迎使用 Design Board", fill: "$text", fontSize: 28 })
const btn = I("hero-actions", {
  type: "frame",
  name: "主要按钮",
  layout: "horizontal",
  alignItems: "center",
  padding: [10, 20],
  cornerRadius: 8,
  fill: "$brand",
  children: [
    { type: "text", content: "立即开始", fontSize: 14, fontWeight: "600", fill: "#ffffff" }
  ]
})
log("已创建按钮:", btn)
OPS
```

---

## 数据存储与目录结构

Design Board 使用 **Node 22 原生 `node:sqlite`（零外部依赖）**，以单工作区数据库 `design-board.db`（WAL 模式）存储全部项目数据，同时支持导出/导入单项目 `.dboard` 文件（同 Schema 独立 SQLite）或双向还原为 JSON 目录。

### SQLite 表结构（`design-board.db`）

| 表名 | 用途 |
| --- | --- |
| `groups` / `group_libraries` | 项目组定义及组 ↔ 多组件库多对多绑定关系（含 `sort_order` 优先级） |
| `projects` | 项目名称、所属分组（`group_id`）、组件库标记（`is_library`）、页面编排（`pages_json`）、变量（`vars_json`）与风格维度（`themes_json`） |
| `boards` | 画板节点树（`tree_json`），并冗余 `name` / `width` / `height` 标量列实现亚毫秒级列表查询 |
| `assets` | 项目图片资源（`BLOB`、`mime`、`size`、`sha256`），HTTP 响应附带 `ETag` / 304 缓存 |
| `comments` | 画布批注与像素坐标 |
| `history` / `history_items` | 改动历史主表（项目内单调 `seq`）与快照明细表（每项目保留最新 100 条） |

### 运行态路径（打包 App）

| 路径 | 用途 |
| --- | --- |
| `~/Applications/Design Board.app` | macOS 原生应用本体 |
| `~/Library/Application Support/Design Board/config.json` | 配置文件（记录自定义设计稿数据目录路径） |
| `~/Library/Application Support/Design Board/runtime/` | 同步后的运行目录与自动下载校验的 `node` 二进制 |
| `~/Design Board/design-board.db` | 默认工作区数据库（可在设置中更改数据目录；旧目录项目首次启动会自动无损迁移） |
| `~/Downloads/Design Board/` | App 内导出 PNG 的默认保存目录 |

> 仓库仅包含工具代码与默认示例模板 [`template/example/`](template/example/)，本地 `projects/` 目录已加入 `.gitignore` 不会上传。开发模式下首次启动会自动用示例模板初始化 `projects/design-board.db`（若已有旧目录项目则自动无损迁入）。

---

## 快捷键

### 画布视图

| 快捷键 | 功能 |
| --- | --- |
| `⇧D` | 切换 Design / Dev 模式 |
| `V` | 选择工具 |
| `C` | 批注工具（点击画板任意位置留言） |
| `P` | 进入全屏演示模式 |
| `双击文字` | 直接在画布上编辑文本内容（Design 模式） |
| `按住 Alt` | 测量选中元素与周边元素的像素间距（Dev 模式自动测距） |
| `⌘Z` | 撤销上一次改动 |
| `⌥↑` / `⌥↓` | 切换上一页 / 下一页 |
| `⌘0` / `⇧1` | 缩放到 100% / 适应选中图层或画布 |
| `⌘\` | 显示或隐藏左右侧边栏 |
| `⌘N` | 新建窗口（多窗口独立查看不同项目） |
| `⌘,` | 打开设置 |

### 演示模式

| 快捷键 | 功能 |
| --- | --- |
| `→` / `Space` | 下一块画板 |
| `←` | 上一块画板 |
| `Esc` | 退出演示模式 |

---

## 源码结构

| 路径 | 职责 |
| --- | --- |
| `app/main.swift` | macOS 原生多窗口外壳、`WKWebView` 集成与原生消息桥接 |
| `app/runtime.swift` | 运行时同步、Node 自动下载与 SHA-256 校验、后台服务保活与目录切换 |
| `app/shot.swift` | 内置截图与渲染校验服务（`127.0.0.1:5198`，后台无头 `WKWebView`） |
| `app/splash.swift` / `app/icon.swift` | 启动进度页与代码生成应用图标 |
| `app/build.sh` / `app/dmg.sh` | App 构建脚本与签名/公证 DMG 打包脚本 |
| `db.ts` | 基于 Node 22 原生 `node:sqlite` 的存储层（6 张 STRICT 表、WAL 事务、`.dboard` 导入导出与旧目录无损迁移） |
| `server.ts` / `serve.ts` | 本地 HTTP 接口（`5199`）、图片资源 ETag 服务、来源校验、受限脚本调度与 `/__poll` 变更通知 |
| `store.ts` | 唯一写入口：串行队列、事务写入、渲染探针验证与自动回滚 |
| `doc.ts` / `ops.ts` | 纯内存操作脚本引擎（`I/U/R/D/M/C/G/V/P/X/T`）、结构校验与受限子进程入口 |
| `components.ts` | 组件收集、实例展开（`实例id/组件内id`）与引用统计（前后端共用） |
| `pen-runtime.tsx` | Pen 节点树到 React DOM 的渲染引擎（含变量与多主题解析） |
| `canvas.tsx` / `layers.tsx` / `inspect.tsx` | 无限画布交互、图层树、右侧属性检查面板 |
| `panels.tsx` / `present.tsx` / `settings.tsx` / `help.tsx` | 历史/组件/批注面板、演示模式、设置与 Agent 接入界面 |
| `bin/dboard.mjs` | `dboard` 命令行工具实现 |
| `skill/design-board/SKILL.md` | 提供给 AI Agent 的 Design Board 规范与使用技能 |
| `test/server.test.mjs` | 服务接口、安全边界、沙箱隔离与并发写入自动化测试 |

---

## 安全与稳定性设计

- **跨站与 DNS Rebinding 防护**：`server.ts` 所有接口统一经 `use()` 校验 `Host`、`Origin` 与 `Sec-Fetch-Site`，拒绝任意第三方网页发起的跨站请求；内置截图服务强制要求自定义请求头 `X-Design-Board`。
- **操作脚本权限沙箱**：不依赖不具备安全边界的纯 `node:vm`，而是由主进程将内存快照传入 `node --permission` 独立子进程，子进程仅允许读取 `ops.mjs` 本身（**零项目文件与数据库读权限**）并设置 10 秒超时强杀，从系统层阻止写文件、执行命令和读取任何用户数据；返回结果亦仅接受严格校验后的结构化变更。
- **并发与容错**：服务端通过串行锁（`serial`）排队处理写入，避免多个 Agent 并发修改互相覆盖；任何畸形 JSON 或损坏数据仅返回 4xx/5xx，不会导致常驻服务崩溃。
- **短轮询代替 SSE**：页面与服务采用每秒 `/__poll` 增量拉取变更事件，避免浏览器/WebView 同域 6 条长连接限制导致多窗口卡死。

---

## 开发与测试

```bash
# TypeScript 类型检查
npx tsc -p .

# 运行自动化测试（临时端口 5399 + 临时目录，不影响本地项目）
pnpm test

# 构建 macOS App 并安装到 ~/Applications/Design Board.app
pnpm app
```

自动化测试（[`test/server.test.mjs`](test/server.test.mjs)）覆盖以下场景：
- 跨站 `Origin` / `Host` / `Sec-Fetch-Site` 拦截；
- 畸形请求体、非法编码 URL 与损坏项目 JSON 容错；
- 操作脚本尝试逃逸 `vm` 写文件、执行系统命令、越权读文件与死循环超时拦截；
- 8 路并发写入不互相覆盖；
- 非法主题维度与变量结构校验拦截；
- `/__poll` 实时变更事件拉取。
