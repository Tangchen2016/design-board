#!/usr/bin/env node
// Design Board 命令行：Agent 通过它操作 app。读写都走 app 的接口（写入由 app 校验、记历史），不直接碰数据库或文件
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const URL_ = 'http://localhost:5199';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [cmd, ...args] = process.argv.slice(2);

// Agent 接入：把 skill/design-board 软链到各 Agent 的 skills 目录，改仓库里的 SKILL.md 就自动生效
const SKILL = join(ROOT, 'skill', 'design-board');
const AGENTS = [
  ['Claude Code', join(homedir(), '.claude', 'skills'), join(homedir(), '.claude')],
  ['Codex', join(homedir(), '.codex', 'skills'), join(homedir(), '.codex')],
  // 新版 Antigravity 读 ~/.gemini/config/skills；Gemini CLI 读 ~/.gemini/skills
  ['Antigravity', join(homedir(), '.gemini', 'config', 'skills'), join(homedir(), '.gemini', 'antigravity')],
  ['Gemini CLI', join(homedir(), '.gemini', 'skills'), join(homedir(), '.gemini')],
];
const BIN = join(homedir(), '.local', 'bin', 'dboard');
const cliOk = () => existsSync(BIN) && readFileSync(BIN, 'utf8').includes(join(ROOT, 'bin', 'dboard.mjs'));
const linked = (dir) => {
  try {
    return realpathSync(join(dir, 'design-board')) === realpathSync(SKILL);
  } catch {
    return false;
  }
};

const die = (m) => {
  console.error(m);
  process.exit(1);
};
const SHOT = 'http://127.0.0.1:5198'; // app 内置截图服务（app/shot.swift），没有 app 时退回本机 Chrome
const viaApp = async () => fetch(`${SHOT}/ping`).then((r) => r.ok, () => false);
const chrome = (a) => {
  if (!existsSync(CHROME)) die('截图需要打开 Design Board app（或本机装有 Google Chrome）');
  return execFileSync(CHROME, ['--headless', '--hide-scrollbars', '--virtual-time-budget=5000', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
};
const call = async (path) => {
  const r = await fetch(`${SHOT}${path}`, { headers: { 'X-Design-Board': '1' } }).then((x) => x.json());
  if (r.error) die(r.error);
  return r;
};
const alive = async () => {
  try {
    await fetch(URL_);
  } catch {
    die('Design Board 没在运行：请打开 Design Board app');
  }
};

// 谁在改：显示在 app 的历史里。--by 优先，其次按环境变量猜
const BOOL_FLAGS = new Set(['overwrite', 'library']);
const flags = {};
const pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-m') flags.summary = args[++i];
  else if (a.startsWith('--')) {
    const k = a.slice(2);
    if (BOOL_FLAGS.has(k)) flags[k] = true;
    else flags[k] = args[++i];
  } else pos.push(a);
}
const env = process.env;
const by = flags.by ?? env.DBOARD_AGENT ?? (env.CLAUDECODE ? 'Claude Code' : env.CODEX_SANDBOX || env.CODEX_HOME || env.CODEX_MANAGED_BY_NPM ? 'Codex' : env.ANTIGRAVITY_AGENT || /antigravity/i.test(env.TERM_PROGRAM ?? '') ? 'Antigravity' : 'Agent');

const api = async (path, data, method) => {
  await alive();
  const m = method ?? (data ? 'POST' : 'GET');
  const opts = data ? { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by, ...data }) } : { method: m };
  const r = await fetch(`${URL_}/__api${path}`, opts).then((x) => x.json());
  if (r?.error) die([r.error, ...(r.details ?? []).map((d) => `  ${d}`)].join('\n'));
  return r;
};

const need = async (p) => {
  if (!p) die('缺少项目 id，先跑 dboard projects');
  const list = await api('/projects');
  if (!list.some((x) => x.id === p)) die(`没有项目 ${p}，可选：${list.map((x) => x.id).join(', ')}`);
  return p;
};

const stdin = async () => {
  if (process.stdin.isTTY) die('从标准输入传入操作脚本，例如：dboard design <项目> -m "说明" <<\'OPS\' … OPS');
  let s = '';
  for await (const c of process.stdin) s += c;
  if (!s.trim()) die('标准输入是空的');
  return s;
};

const HELP = `dboard — 操作 Design Board app 的命令行（需要 app 开着）

设计稿存储在 SQLite（design-board.db），格式同 Pen 图层节点树：frame / text / rectangle / ellipse / path / svg，
画板就是页面里的顶层 frame。读用 tree / get，改用 design 跑一段操作脚本。

查看
  dboard projects                         项目列表（可改 / 只读）
  dboard boards <项目> [关键字]            画板：id  尺寸  页面 / 标题
  dboard tree <项目> [画板或节点id] [--depth N]   节点树：一行一个节点，带 id、尺寸、布局、样式
  dboard get <项目> <节点id>               节点完整 JSON（含子节点）
  dboard vars <项目>                      风格维度和变量（颜色、圆角、字体…）
  dboard components <项目>                组件库：组件 id、名称、实例数
  dboard shot <项目> <画板> [out.png] [--theme mode=dark]   截图，打印图片路径（不写 --theme 就是默认风格）
  dboard comments <项目> [画板]            用户批注（坐标是画板内像素）
  dboard history <项目>                    改动历史

修改（操作脚本从标准输入传入；-m 写这次改了什么，显示在 app 的历史里）
  dboard design <项目> -m "…" <<'OPS'
    U("ab12c", { content: "新文字", fill: "#18191c" })     更新属性（值写 null 删掉属性）
    const card = I("ab12c", { type: "frame", layout: "vertical", gap: 8, padding: 16, children: [ … ] })
    I(page("01 登录"), { id: "login", name: "01 登录页", width: 1440, height: 900, … })   新建画板
    R(id, 节点) 整个替换 · D(id) 删除（画板也是） · M(id, 新父, 位置?) 移动 · M(画板, page("页面")) 换页面
    C(id, 新父, 覆盖属性?) 复制 · G(id) 读 · V({ brand: "#00aeec" }) 变量 · P("旧页名", "新页名") · log(…)
    组件：U(id, { reusable: true }) 设为组件；I(父, { type: "ref", ref: 组件id }) 放实例
          U("实例id/组件内id", { content: "保存" }) 改实例里的节点（只记在这个实例上）；改组件本身则所有实例跟着变
    风格：T({ mode: ["light", "dark"] }) 设维度；V({ text: { type: "color", value: [{ value: "#111", theme: { mode: "light" } }, { value: "#eee", theme: { mode: "dark" } }] } })
          节点写 theme: { mode: "dark" } 固定用某套风格
  OPS
  dboard revert <项目> [历史id]            撤销最近一次（或撤到某条历史之前）
  dboard new-project <id> <名称> [--group 组id]
  dboard new-library <id> <名称> [--preset antd|shadcn|element-plus|apple]   新建组件库（可基于官方预设派生）
  dboard presets                           列出内置官方组件库预设（Ant Design 5 / shadcn/ui / Element Plus / Apple HIG）
  dboard add-preset <预设id> [--id 新id] [--name 新名]          一键添加内置组件库到工作区
  dboard lib-config <库id> [--react-pkg 包] [--vue-pkg 包] [--default react|vue]   查看或配置多框架代码映射
  dboard lib-runtime <库id> <bundle.js> [bundle.css]            上传真实组件库 ESM Runtime Bundle 并启用画布 L1 渲染
  dboard code <项目> [画板或节点id] [--target react|vue]         按组件契约输出真实 React / Vue 业务代码（供 Agent 使用）

项目组与多组件库
  dboard groups                            列出所有项目组及绑定的组件库
  dboard group create <id> <名称> [--desc 说明]   新建项目组
  dboard group delete <id>                 删除项目组（组内项目变为未分组）
  dboard group assign <项目> <组id|none>   分配项目到指定分组（none 移出分组）
  dboard group bind-lib <组id> <库项目id>  为项目组绑定组件库（可多次绑定多个）
  dboard group unbind-lib <组id> <库项目id> 解除组件库绑定
  dboard group set-libs <组id> <库1,库2>   按顺序一次性配置多个组件库（none 清空）
  dboard library <项目> <on|off>           标记/取消项目为组件库
  （跨库引用实例写法：I(父id, { type: "ref", ref: "库id:组件id" })）

资源与导入导出
  dboard asset list <项目>                 查看项目图片资源
  dboard asset add <项目> <本地文件> [images/目标名]   上传图片到项目资源表
  dboard asset rm <项目> <images/文件名>   删除项目图片资源
  dboard export-project <项目> [out.dboard]            导出单项目 .dboard 文件（独立 SQLite）
  dboard import-project <file.dboard> [--id 新id] [--overwrite]   导入 .dboard 文件
  dboard dump-dir <项目> <输出目录>        无损导出为旧 JSON 目录结构
  dboard migrate <旧目录> [--id 新id] [--overwrite]    迁移旧 JSON 项目目录到 SQLite

app
  dboard open <项目> [画板或节点id]        让 app 跳到这里
  dboard install · dboard status         安装命令和 skill / 查看安装状态

每次修改都由 app 先校验节点结构、渲染改到的画板，不通过不会写入。--by <名字> 指定显示的改动者。`;

const design = async (p) => api(`/design?p=${p}`);

switch (cmd) {
  case 'projects':
    for (const x of await api('/projects')) {
      const tags = [x.isLibrary ? '◆组件库' : '', x.groupId ? `组:${x.groupName ?? x.groupId}(${x.groupId})` : ''].filter(Boolean).join('  ');
      console.log(`${x.id}\t${x.name}\t${x.editable ? '可改' : '只读'}${tags ? `\t${tags}` : ''}`);
    }
    break;
  case 'boards': {
    const [rawP, kw] = pos;
    const p = await need(rawP);
    for (const pg of (await design(p)).pages)
      for (const b of pg.boards) if (!kw || pg.name.includes(kw) || b.title.includes(kw) || b.id.includes(kw)) console.log(`${b.id}\t${b.w}x${b.h}\t${pg.name} / ${b.title}`);
    break;
  }
  case 'tree': {
    const [rawP, id] = pos;
    const p = await need(rawP);
    const r = await api(`/tree?${new URLSearchParams({ p, ...(id ? { id } : {}), ...(flags.depth ? { depth: flags.depth } : {}) })}`);
    console.log(r.board && r.board !== id ? `# 在画板 ${r.board} 里\n${r.text}` : r.text);
    break;
  }
  case 'get': {
    const [rawP, id] = pos;
    const p = await need(rawP);
    const r = await api(`/node?${new URLSearchParams({ p, id: id ?? '' })}`);
    console.log(JSON.stringify(r.node, null, 1));
    break;
  }
  case 'vars': {
    const p = await need(pos[0]);
    const d = await design(p);
    console.log(JSON.stringify({ themes: d.themes, vars: d.vars }, null, 1));
    break;
  }
  case 'components': {
    const p = await need(pos[0]);
    const list = await api(`/components?p=${p}`);
    if (!list.length) console.log('还没有组件。给节点加 reusable: true 就成了组件，或给所属项目组绑定组件库');
    for (const c of list) {
      const src = c.library ? `组件库:${c.libraryName ?? c.library}` : '本项目';
      console.log(`${c.ref ?? c.id}\t${c.name}\t${c.uses} 处实例\t${src}\t${c.page ?? ''} / ${c.board}`);
    }
    break;
  }
  case 'design': {
    const p = await need(pos[0]);
    const r = await api('/design', { p, summary: flags.summary, code: await stdin() });
    for (const l of r.log ?? []) console.log(l);
    console.log(r.note ?? `已改 ${r.boards.length > 6 ? `${r.boards.slice(0, 6).join(', ')} 等 ${r.boards.length} 块画板` : r.boards.join(', ')}（app 已校验并记入历史 ${r.history}，窗口会自动刷新；不满意可以 dboard revert）`);
    break;
  }
  case 'shot': {
    const [rawP, id, out] = pos;
    const p = await need(rawP);
    const d = await design(p);
    const theme = Object.fromEntries((flags.theme ?? '').split(',').filter(Boolean).map((x) => x.split(/[=:]/)));
    for (const [k, v] of Object.entries(theme))
      if (!d.themes[k]?.includes(v)) die(`没有风格 ${k}=${v}，可选：${Object.entries(d.themes).map(([a, vs]) => `${a}=${vs.join('|')}`).join('，') || '（这个项目没设风格）'}`);
    const look = Object.entries(theme).map(([k, v]) => `${k}:${v}`).join(',');
    const b = d.pages.flatMap((pg) => pg.boards).find((x) => x.id === id) ?? die(`项目 ${p} 里没有画板 ${id}，用 dboard boards ${p} 查`);
    const file = resolve(out ?? join(ROOT, 'shots', p, `${id}${look && `@${Object.values(theme).join('-')}`}.png`));
    mkdirSync(dirname(file), { recursive: true });
    const url = `${URL_}/?p=${p}&board=${id}${look && `&theme=${encodeURIComponent(look)}`}`;
    if (await viaApp()) await call(`/shot?${new URLSearchParams({ url, w: b.w, h: b.h, scale: 1, out: file })}`);
    else chrome([`--window-size=${b.w},${b.h}`, '--force-device-scale-factor=1', `--screenshot=${file}`, url]);
    console.log(file);
    break;
  }
  case 'comments': {
    const [rawP, id] = pos;
    const p = await need(rawP);
    const list = (await fetch(`${URL_}/__comments?p=${p}`).then((x) => x.json())).filter((c) => !id || c.board === id);
    if (!list.length) console.log('没有批注');
    for (const c of list) console.log(`${c.id}\t${c.board}\t(${Math.round(c.x)}, ${Math.round(c.y)})\t${c.text}`);
    break;
  }
  case 'history': {
    const p = await need(pos[0]);
    const h = await api(`/history?p=${p}`);
    if (!h.length) console.log('还没有改动记录');
    for (const x of h) console.log(`${x.id}\t${new Date(x.at).toLocaleString('zh-CN')}\t${x.by}\t${x.summary}${x.boards.length ? `\t[${x.boards.join(', ')}]` : ''}`);
    break;
  }
  case 'revert': {
    const p = await need(pos[0]);
    const r = await api('/revert', { p, id: pos[1] });
    console.log(`已撤销 ${r.count} 次改动`);
    break;
  }
  case 'new-project': {
    const [id, name] = pos;
    await api('/project/create', { id, name: name ?? id, groupId: flags.group ?? null, isLibrary: Boolean(flags.library) });
    console.log(`已新建项目 ${id}`);
    break;
  }
  case 'new-library': {
    const [id, name] = pos;
    await api('/project/create', { id, name: name ?? id, isLibrary: true, ...(flags.preset ? { preset: flags.preset } : {}) });
    console.log(`已新建组件库 ${id}${flags.preset ? `（基于预设 ${flags.preset}）` : ''}`);
    break;
  }
  case 'presets': {
    for (const p of await api('/library-presets')) {
      console.log(`${p.id}\t${p.name}\t${p.componentCount} 组件\t${p.installed ? '已添加' : '未添加'}\t${p.category}`);
    }
    break;
  }
  case 'add-preset': {
    const [preset] = pos;
    if (!preset) die('用法：dboard add-preset <antd|shadcn|element-plus|apple> [--id 自定义id] [--name 自定义名]');
    const r = await api('/project/create', { preset, ...(flags.id ? { id: flags.id } : {}), ...(flags.name ? { name: flags.name } : {}), isLibrary: true });
    console.log(`已添加内置组件库 ${r.id}`);
    break;
  }
  case 'lib-config': {
    const p = await need(pos[0]);
    const hasChanges = flags['react-pkg'] || flags['vue-pkg'] || flags.default || flags['runtime-js'] || flags['runtime-css'];
    const cur = (await api(`/library/code-config?p=${p}`)).codeConfig ?? { targets: {} };
    if (!hasChanges) {
      console.log(JSON.stringify(cur, null, 2));
      break;
    }
    const next = {
      ...cur,
      targets: { ...(cur.targets ?? {}) },
      ...(flags.default ? { defaultTarget: flags.default } : {}),
    };
    if (flags['react-pkg']) next.targets.react = { ...(next.targets.react ?? {}), package: flags['react-pkg'], framework: 'react' };
    if (flags['vue-pkg']) next.targets.vue = { ...(next.targets.vue ?? {}), package: flags['vue-pkg'], framework: 'vue' };
    if (flags['runtime-js'] || flags['runtime-css']) {
      next.runtime = {
        ...(next.runtime ?? {}),
        ...(flags['runtime-js'] ? { entry: flags['runtime-js'] } : {}),
        ...(flags['runtime-css'] ? { css: flags['runtime-css'] } : {}),
      };
    }
    await api('/library/code-config', { p, codeConfig: next });
    console.log(`已更新 ${p} 代码映射配置：\n${JSON.stringify(next, null, 2)}`);
    break;
  }
  case 'lib-runtime': {
    const [rawP, jsFile, cssFile] = pos;
    const p = await need(rawP);
    if (!jsFile) die('用法：dboard lib-runtime <组件库id> <bundle.js> [bundle.css]');
    const jsPath = resolve(jsFile);
    if (!existsSync(jsPath)) die(`找不到文件：${jsPath}`);
    await api('/asset', { p, path: 'runtime/bundle.js', dataBase64: readFileSync(jsPath).toString('base64'), mime: 'text/javascript; charset=utf-8' });
    let cssTarget;
    if (cssFile) {
      const cssPath = resolve(cssFile);
      if (!existsSync(cssPath)) die(`找不到 CSS 文件：${cssPath}`);
      cssTarget = 'runtime/bundle.css';
      await api('/asset', { p, path: cssTarget, dataBase64: readFileSync(cssPath).toString('base64'), mime: 'text/css; charset=utf-8' });
    }
    const cur = (await api(`/library/code-config?p=${p}`)).codeConfig ?? { targets: {} };
    const next = { ...cur, runtime: { entry: 'runtime/bundle.js', ...(cssTarget ? { css: cssTarget } : cur.runtime?.css ? { css: cur.runtime.css } : {}) } };
    await api('/library/code-config', { p, codeConfig: next });
    console.log(`已上传并启用 ${p} 真实 Runtime Bundle（runtime/bundle.js${cssTarget ? ` + ${cssTarget}` : ''}）`);
    break;
  }
  case 'code': {
    const [rawP, id] = pos;
    const p = await need(rawP);
    const q = new URLSearchParams({ p, ...(id ? { id } : {}), ...(flags.target ? { target: flags.target } : {}) });
    const r = await api(`/code?${q}`);
    if (r.imports?.length) console.log(`${r.imports.join('\n')}\n`);
    console.log((r.lines ?? []).join('\n'));
    break;
  }
  case 'groups': {
    const list = await api('/groups');
    if (!list.length) console.log('还没有项目组，运行 dboard group create <id> <名称> 创建');
    for (const g of list) {
      const libs = g.libraries.length ? `组件库: ${g.libraries.map((l) => `${l.name}(${l.id})`).join(', ')}` : '未绑定组件库';
      console.log(`${g.id}\t${g.name}\t${g.projectCount} 个项目\t${libs}`);
    }
    break;
  }
  case 'group': {
    const [sub, a1, a2] = pos;
    if (sub === 'create') {
      if (!a1) die('用法：dboard group create <id> <名称> [--desc 说明]');
      await api('/group/create', { id: a1, name: a2 ?? a1, description: flags.desc ?? '' });
      console.log(`已新建项目组 ${a1}`);
    } else if (sub === 'update') {
      if (!a1) die('用法：dboard group update <id> [--name 新名] [--desc 新说明]');
      await api('/group/update', { id: a1, ...(flags.name !== undefined ? { name: flags.name } : {}), ...(flags.desc !== undefined ? { description: flags.desc } : {}) });
      console.log(`已更新项目组 ${a1}`);
    } else if (sub === 'delete') {
      if (!a1) die('用法：dboard group delete <id>');
      await api('/group', { id: a1 }, 'DELETE');
      console.log(`已删除项目组 ${a1}`);
    } else if (sub === 'assign') {
      if (!a1 || !a2) die('用法：dboard group assign <项目id> <组id|none>');
      const p = await need(a1);
      await api('/project/group', { p, groupId: a2 === 'none' ? null : a2 });
      console.log(a2 === 'none' ? `已将项目 ${p} 移出分组` : `已将项目 ${p} 加入分组 ${a2}`);
    } else if (sub === 'bind-lib') {
      if (!a1 || !a2) die('用法：dboard group bind-lib <组id> <组件库项目id>');
      await api('/group/bind-lib', { groupId: a1, libraryId: a2 });
      console.log(`已为分组 ${a1} 绑定组件库 ${a2}`);
    } else if (sub === 'unbind-lib') {
      if (!a1 || !a2) die('用法：dboard group unbind-lib <组id> <组件库项目id>');
      await api('/group/unbind-lib', { groupId: a1, libraryId: a2 });
      console.log(`已为分组 ${a1} 解除组件库 ${a2}`);
    } else if (sub === 'set-libs') {
      if (!a1 || !a2) die('用法：dboard group set-libs <组id> <库1,库2|none>');
      const libraries = a2 === 'none' ? [] : a2.split(',').map((s) => s.trim()).filter(Boolean);
      await api('/group/libraries', { groupId: a1, libraries });
      console.log(`已更新分组 ${a1} 的组件库：${libraries.join(', ') || '（无）'}`);
    } else {
      die('用法：dboard group <create|update|delete|assign|bind-lib|unbind-lib|set-libs> ...');
    }
    break;
  }
  case 'library': {
    const [rawP, state] = pos;
    const p = await need(rawP);
    if (!['on', 'off'].includes(state ?? '')) die('用法：dboard library <项目id> <on|off>');
    await api('/project/library', { p, isLibrary: state === 'on' });
    console.log(state === 'on' ? `已将 ${p} 标记为组件库` : `已取消 ${p} 的组件库标记`);
    break;
  }
  case 'asset': {
    const [sub, rawP, arg1, arg2] = pos;
    if (sub === 'list') {
      const p = await need(rawP);
      const list = await api(`/assets?p=${p}`);
      if (!list.length) console.log('没有图片资源');
      for (const a of list) console.log(`${a.path}\t${a.mime}\t${a.size} B\t${a.sha256.slice(0, 12)}`);
    } else if (sub === 'add') {
      const p = await need(rawP);
      if (!arg1) die('用法：dboard asset add <项目> <本地文件> [images/目标名]');
      const file = resolve(arg1);
      if (!existsSync(file)) die(`找不到文件：${file}`);
      const target = arg2 ?? `images/${basename(file)}`;
      const r = await api('/asset', { p, path: target, dataBase64: readFileSync(file).toString('base64') });
      console.log(`已上传 ${r.asset.path}（${r.asset.size} B，sha256:${r.asset.sha256.slice(0, 12)}）`);
    } else if (sub === 'rm') {
      const p = await need(rawP);
      if (!arg1) die('用法：dboard asset rm <项目> <images/文件名>');
      await api('/asset', { p, path: arg1 }, 'DELETE');
      console.log(`已删除资源 ${arg1}`);
    } else {
      die('用法：dboard asset <list|add|rm> <项目> ...');
    }
    break;
  }
  case 'export-project': {
    const [rawP, out] = pos;
    const p = await need(rawP);
    const target = resolve(out ?? `${p}.dboard`);
    const r = await api('/project/export', { p, out: target });
    console.log(`已导出 ${r.path}（${r.boards} 画板，${r.assets} 资源，${r.comments} 批注，${r.history} 历史）`);
    break;
  }
  case 'import-project': {
    const [file] = pos;
    if (!file) die('用法：dboard import-project <file.dboard> [--id 新id] [--overwrite]');
    const r = await api('/project/import', { file: resolve(file), id: flags.id, overwrite: Boolean(flags.overwrite) });
    for (const x of r.projects) console.log(`已导入 ${x.id}（${x.name}：${x.boards} 画板，${x.assets} 资源，${x.comments} 批注，${x.history} 历史）`);
    break;
  }
  case 'dump-dir': {
    const [rawP, outDir] = pos;
    const p = await need(rawP);
    if (!outDir) die('用法：dboard dump-dir <项目> <输出目录>');
    const r = await api('/project/dump-dir', { p, outDir: resolve(outDir) });
    console.log(`已导出目录 ${r.path}（${r.boards} 画板，${r.assets} 资源，${r.comments} 批注，${r.history} 历史）`);
    break;
  }
  case 'migrate': {
    const [dir] = pos;
    if (!dir) die('用法：dboard migrate <旧目录> [--id 新id] [--overwrite]');
    const r = await api('/migrate', { dir: resolve(dir), id: flags.id, overwrite: Boolean(flags.overwrite) });
    if (!r.reports.length) console.log('没有需要迁移的新项目（已存在同名项目，如需覆盖请加 --overwrite）');
    for (const x of r.reports) console.log(`已迁移 ${x.id}（${x.name}：${x.boards} 画板 / ${x.nodes} 节点 / ${x.assets} 资源 / ${x.comments} 批注 / ${x.history} 历史）`);
    break;
  }
  case 'open': {
    const p = await need(pos[0]);
    await api('/focus', { p, id: pos[1] });
    execFileSync('open', ['-a', 'Design Board']);
    break;
  }
  case 'install': {
    // 命令行：~/.local/bin/dboard 包一层，用 Design Board 自带的 Node，机器上不装 Node 也能用
    const node = existsSync(join(ROOT, 'node')) ? join(ROOT, 'node') : process.execPath;
    mkdirSync(dirname(BIN), { recursive: true });
    rmSync(BIN, { force: true });
    writeFileSync(BIN, `#!/bin/sh\nexec "${node}" --no-warnings=ExperimentalWarning "${join(ROOT, 'bin', 'dboard.mjs')}" "$@"\n`, { mode: 0o755 });
    console.log(`dboard\t已安装\t${BIN}`);
    for (const [name, dir, home] of AGENTS) {
      if (!existsSync(home)) {
        console.log(`${name}\t未检测到\t${join(dir, 'design-board')}`);
        continue;
      }
      const dst = join(dir, 'design-board');
      mkdirSync(dir, { recursive: true });
      if (!linked(dir)) {
        if (existsSync(dst) || lstatSync(dst, { throwIfNoEntry: false })) {
          if (!lstatSync(dst).isSymbolicLink()) die(`${dst} 已存在且不是软链，先手动处理`);
          rmSync(dst);
        }
        symlinkSync(SKILL, dst);
      }
      console.log(`${name}\t已安装\t${dst}`);
    }
    break;
  }
  case 'status':
    console.log(`dboard\t${cliOk() ? '已安装' : '未安装'}\t${BIN}\tfound`);
    // 第 4 列：这台机器上有没有这个 Agent（看它的配置目录在不在）
    for (const [name, dir, home] of AGENTS) console.log(`${name}\t${linked(dir) ? '已安装' : '未安装'}\t${join(dir, 'design-board')}\t${existsSync(home) ? 'found' : 'missing'}`);
    break;
  default:
    console.log(HELP);
}
