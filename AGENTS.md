# Design Board · 给 Agent 的说明

设计稿和 Pen 一样是图层（节点树）：每块画板是一棵 frame / text / svg… 节点树，用户在 app（`~/Applications/Design Board.app`，本地服务端口 5199）里看、批注、改属性，Agent 用 `dboard` 画和改。

这个仓库是 Design Board **工具本身**的源码。Agent 画稿只通过 `dboard` 操作 app（读写走 `/__api`，改动是一段操作脚本，`doc.ts` 执行并校验节点结构，`store.ts` 写入、渲染检查、记历史、通知窗口），不直接改设计稿文件。给画设计稿的 Agent 看的说明在 `template/AGENTS.md`（会复制到用户的设计稿目录）和 `skill/design-board/SKILL.md`。

## 打包与运行

- `sh app/build.sh` 打包：原生外壳（`app/*.swift`）+ `vite build` 编译好的页面（`web/`）+ esbuild 打成单文件的服务（`serve.ts` → `server.mjs`，纯 Node）+ dboard / skill / 模板 → `Design Board.app/Contents/Resources/tool`。不带 node_modules，也不带 Node。
- `sh app/dmg.sh` 出安装包 `dist/*.dmg`：Developer ID 签名；钥匙串里存了 `design-board` 公证凭据就自动公证。
- app 首次启动从 nodejs.org 下载固定版本的 Node（版本和 sha256 写在 `app/runtime.swift`），放到 runtime/node。
- app 启动时把 tool 同步到 `~/Library/Application Support/Design Board/runtime`（`.version` 变了才同步，并重启服务），`runtime/projects` 软链到设计稿目录（`config.json` 的 `projects`，默认 `~/Design Board`，设置里可换）。空目录会放入 `template/example` 示例项目和 `template/AGENTS.md`。
- 截图、导出走 app 内置的截图服务（`app/shot.swift`，127.0.0.1:5198，后台 WKWebView 渲染）；没开 app 时退回本机 Chrome。
- 开发：仓库里 `pnpm dev`（vite，接口由 `server.ts` 的 `designApi` 挂上；`projects/` 是本机的真实设计稿目录）；改完 `sh app/build.sh` 再重开 app 生效。
- 页面 ↔ 服务：页面每秒问一次 `/__poll` 拿改动通知，开发和打包后一样（不用 SSE：同域只有 6 条连接，窗口多了会卡死）。
- 安全：`server.ts` 的 `use()` 统一查 Host / Origin / Sec-Fetch-Site，别的网站调不了接口；截图服务只认带 `X-Design-Board` 头的请求；操作脚本在受限子进程里跑（`ops.ts`，Node `--permission`，只能读本项目目录）。新接口都要走 `use()`。
- 测试：`pnpm test`（起一份临时服务测来源校验、坏请求、脚本隔离、并发写入）。

## 目录

| 位置 | 是什么 |
| --- | --- |
| `projects/<id>/project.json` | 项目名（本机设计稿目录，app 里 config 指向这里） |
| `projects/<id>/design.json` | 页面（`pages: [{ name, boards: [画板id] }]`，顺序即显示顺序）、变量（`vars`，节点里写 `$名字`，可按风格存多套值）、风格维度（`themes: { mode: ["light", "dark"] }`，第一个是默认） |
| `projects/<id>/boards/<画板id>.json` | 一块画板的节点树（Pen 格式，渲染见 `pen-runtime.tsx`） |
| `projects/<id>/images/` | 图片，节点里写 `images/x.png` |
| `projects/<id>/.history.json` | 改动历史（app「历史」页签、`dboard history/revert`），存改到的文件的前后内容 |
| `projects/<id>/comments.json` | 用户在 app 里留的批注：`{ board, x, y, text }`，坐标是画板内像素 |
| `doc.ts` | 操作脚本（I / U / R / D / M / C / G / V / P / X / T）、结构校验、`dboard tree` 的输出 |
| `components.ts` | 组件（`reusable: true`）和实例（`type: "ref"`）：展开实例（实例内 id 是 `实例id/组件内id`）、统计实例数；服务端和页面共用 |
| `inspect.tsx` | 右侧属性面板，改动同样走操作脚本 |
| `ui.css` | app 界面样式 |

## 命令行 dboard

`bin/dboard.mjs`，已链到 `~/.local/bin/dboard`，在任何目录都能用（需要 app 在跑）：

```
dboard projects / boards / tree / get / vars / components / shot / comments / history     查看
dboard design <项目> -m "…" <<'OPS' … OPS                                     改（操作脚本）
dboard revert / new-project / open / install / status
```
跑 `dboard` 看完整用法。

`skill/design-board/SKILL.md` 是给其他项目里的 Agent 用的入口说明，改了 dboard 的用法要同步改它。

## 规则

- 画设计稿（改 `projects/` 里的画板）也只用 `dboard`，照 `skill/design-board/SKILL.md` 做；直接改文件不会经过校验和历史。
- 不用原生 `<select>`；带 `hidden` 的 flex / grid 容器要写 `[hidden] { display: none }`。
- 改完必须自检：
  - `npx tsc -p .` 类型检查
  - 改了界面：浏览器或 app 里看一遍；改了 dboard / doc / store：用一个临时项目把 design（插入、更新、移动、删除、出错被拒）和 revert 跑一遍
  - 改了 `pen-runtime.tsx`：截几块画板对比改动前后
  - 改了 `app/` 或运行时代码：`sh app/build.sh` 后重开 app 实测
- 不碰 `.pen` 文件和 pencil MCP（pen.dev 额度用完了，也不要绕过）。
- 提交：用户让提交时再提交，一个功能一个 commit。
