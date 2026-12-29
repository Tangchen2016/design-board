---
name: design-board
description: 画、改、检查用户的产品设计稿（Design Board，和 Pen 一样的图层式设计稿）。用户说画设计稿、出 UI 稿、加一块画板、改设计稿、处理设计稿批注、看看某个页面的设计、照截图还原界面，或提到 Design Board / dboard / 画板时使用。不用于改正式产品代码。
---

# Design Board

用户的设计稿在 Design Board app（macOS）里，格式和 Pen 一样：每块画板是一棵节点树（frame / text / rectangle / ellipse / path / svg）。用户在 app 里看、批注、直接改属性；你通过 `dboard` 命令操作 app 来画和改。

**只用 dboard，不要直接读写设计稿目录里的文件。** 每次修改 app 都会先校验节点结构、渲染改到的画板，不通过不会写入并返回错误；通过后记入 app 的「历史」，用户能看到是谁改了什么、一键撤销，窗口会自动刷新并跳到改动的画板。

## dboard

app「设置 → Agent」里安装，在 `~/.local/bin/dboard`。跑 `dboard` 看全部用法。

- `command not found`：请用户在 app「设置 → Agent」里安装；或调用 `"$HOME/Library/Application Support/Design Board/runtime/node" "$HOME/Library/Application Support/Design Board/runtime/bin/dboard.mjs"`。
- 「Design Board 没在运行」：请用户打开 app，不要自己启动服务。

```bash
# 查看
dboard projects                          # 项目列表
dboard boards <项目> [关键字]             # 画板 id、尺寸、页面 / 标题
dboard tree <项目> [画板或节点id] [--depth N]   # 节点树，一行一个节点：id 类型 "名字" 宽×高 布局 样式 文字
dboard get <项目> <节点id>                # 节点完整 JSON
dboard vars <项目>                        # 风格维度和变量（节点里写 "$名字" 引用）
dboard components <项目>                  # 组件库：组件 id、名称、实例数
dboard shot <项目> <画板>                 # 截图，打印 PNG 路径（打开看）；--theme mode=dark 截指定风格，不写就是默认风格
dboard comments <项目> [画板]             # 用户批注（画板内坐标）
dboard history <项目>                     # 改动历史

# 修改：一段操作脚本从标准输入传入，-m 用中文一句话写改了什么
dboard design <项目> -m "登录卡片加标题和按钮" <<'OPS'
U("k3x9a", { content: "欢迎回来", fontSize: 24 })
const btn = I("card1", { type: "frame", layout: "horizontal", padding: [10, 20], cornerRadius: 8, fill: "$brand",
  children: [{ type: "text", content: "登录", fontSize: 14, fill: "#ffffff" }] })
OPS
dboard revert <项目> [历史id]             # 撤销自己刚才的改动
dboard asset list|add|rm <项目> ...      # 管理项目图片资源（节点里写 "images/x.png"）
dboard export-project <项目> [out.dboard] # 导出单项目 .dboard 文件
dboard import-project <file.dboard>      # 导入单项目 .dboard 文件
dboard groups                            # 列出 Team 及各自绑定的多个组件库
dboard group create|delete|assign|bind-lib|unbind-lib|set-libs ...  # 管理 Team 与多组件库绑定
dboard presets · dboard add-preset <antd|shadcn|element-plus|apple>   # 查看/一键添加官方内置组件库
dboard new-library <id> <名称> [--preset ...]            # 新建独立组件库
dboard lib-config · dboard lib-runtime <库id> <bundle.js>  # 配置多框架代码映射与真实组件 Runtime
dboard code <项目> [画板或节点id] [--target react|vue]   # 输出真实 React/Vue 业务代码（Design-to-Code）
dboard library <项目> on|off             # 将已有项目转入/移出组件库
dboard open <项目> [画板或节点id]          # 让 app 跳过去给用户看
```

### 操作脚本（同 Pen 的 batch_design，一段脚本整体生效或整体不生效）

| 操作 | 说明 |
| --- | --- |
| `I(父id, 节点, 位置?)` | 插入，返回新 id；节点可带 `children` 一次插一整棵。`I(page("页面名"), { id: "login", name: "01 登录", width: 1440, height: 900, … })` 新建画板 |
| `U(id, 属性)` | 合并更新属性，值写 `null` 删掉该属性；不能改 id / children |
| `R(id, 节点)` | 整个替换（保留 id 和位置） |
| `D(id)` | 删除节点；传画板 id 删画板 |
| `M(id, 新父id, 位置?)` | 移动；`M(画板id, page("页面"), 位置?)` 换页面 / 调顺序 |
| `C(id, 新父id, 覆盖属性?)` | 复制（含子节点），返回新 id |
| `G(id)` · `V({ 名字: "#色值" })` · `P("旧页名", "新页名")` · `log(…)` | 读节点 · 设变量 · 页面改名 · 打印 |
| `X(实例id)` | 解除组件关联，实例变成普通节点 |
| `T({ 维度: [取值…] })` | 设多套风格的维度，如 `T({ mode: ["light", "dark"] })`，第一个值是默认 |

## 组件库（同 Pen 的 reusable / ref）

每个项目有一个组件库页（如「00 组件库」「10 组件」），先 `dboard components <项目>` 看有哪些组件。

- 组件：节点标 `reusable: true`。改组件本身（`U(组件id, …)`），所有实例一起变。
- 实例：`{ type: "ref", ref: 组件id, …覆盖属性 }`，画按钮、标签、导航项这类元素优先放实例，不要复制一份。
- **跨组件库引用**：项目归属到某个项目组且该组绑定了多个组件库后，可用 `dboard components <项目>` 查看到所有绑定的外部组件库组件（引用格式为 `库id:组件id`），直接写 `{ type: "ref", ref: "库id:组件id" }` 即可跨项目复用，组件库更新会实时同步。
- 实例里的节点 id 是 `实例id/组件内id`（`dboard tree` 里能看到）。`U("实例id/组件内id", { content: "保存" })` 只改这个实例，存在实例的 `descendants` 里。
- 还有实例在用的组件删不掉；先 `X(实例id)` 解除关联或删掉实例。
- 新的可复用元素：先在组件库页画好并标 `reusable: true`，再到画板里放实例。

## 多套风格

`dboard vars` 里 `themes` 是风格维度（如 `mode: light / dark`），变量的 `value` 可以按风格存多套值：

```js
V({ text: { type: "color", value: [{ value: "#18191c", theme: { mode: "light" } }, { value: "#e3e5e7", theme: { mode: "dark" } }] } })
```

- 颜色一律用变量（`"$text"`），不要写死色值，否则切风格时不跟着变。
- 用户在 app 右下角「风格」切换预览；某块画板或某个节点要固定用一套，写 `theme: { mode: "dark" }`。

## 节点属性（同 Pen）

- 通用：`id`（不写自动生成）、`type`、`name`、`width` / `height`（数字、`"fill_container"` 撑满父容器、`"fit_content"` 或不写 = 跟随内容）、`opacity`、`rotation`。
- frame：`layout`（`horizontal` 横排 / `vertical` 竖排 / `none` 子节点用 `x` `y` 绝对定位）、`gap`、`padding`（数字、`[上下, 左右]` 或 `[上, 右, 下, 左]`）、`alignItems` / `justifyContent`（`start` `center` `end`，后者还有 `space_between`）、`fill`、`stroke` + `strokeWidth`（数字或 `{ top, bottom, … }`）+ `strokeStyle: "dashed"`、`cornerRadius`（数字或四角数组）、`effect`（阴影 `{ type: "shadow", offset: {x, y}, blur, spread, color }`）、`clip`、`children`。auto layout 里的子节点要绝对定位就写 `layoutPosition: "absolute"` + `x` `y`。
- text：`content`、`fontSize`、`fontWeight`（`"600"`）、`fontFamily`、`fill`（文字色）、`lineHeight`（倍数）、`letterSpacing`、`textAlign`；要换行就设 `textGrowth: "fixed-width"` 和宽度。
- rectangle / ellipse：`fill`、`stroke`、`cornerRadius`；图片：`fill: { type: "image", url: "images/x.png", mode: "cover" }`。
- svg：图标，`content` 是整段 `<svg>`，`fill` 是颜色（svg 里用 `currentColor`）。
- 颜色：`#rrggbb` / `#rrggbbaa`、`"$变量名"`；渐变可以直接写 CSS `linear-gradient(...)`。
- 画板就是页面里的顶层 frame，要有固定的 `width`、`height`（常用 1440 × 900，长页面加高）。

## 流程

1. `dboard projects` → `dboard boards <项目>`；用户说的项目对不上就列出来问。
2. 看「设计规范」和「组件库」页（`dboard components <项目>`、`dboard vars <项目>`），颜色用变量、元素用组件实例；没有规范页先和用户确认风格。
3. 改之前 `dboard tree <项目> <画板> --depth 3` 看结构，找到要改的节点 id；需要时 `tree` 某个节点看更深、`get` 看完整属性。新画板可以先 `C` 复制相近的画板再改。
4. 写操作脚本跑 `dboard design`。被拒绝就按返回的错误修脚本重试（整段不生效，不会改一半）。
5. 自检：`dboard shot` 打开图片看对齐、溢出、折行，不对就继续改。
6. `dboard open <项目> <画板>`，告诉用户改了哪个页面的哪块画板；处理批注时说清改了哪几条（批注由用户在 app 里删）。

不要碰 `.pen` 文件和 pencil MCP。
