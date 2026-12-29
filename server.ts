import { execFile, spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, realpathSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { collect, expand, find, uses } from './components';
import { isDoc, outline, readBoard, readDesign, type runOps } from './doc';
import { commit, history, PORT, revert, ROOT, serial, SHOT_HEADERS, validProject } from './store';

export { PORT };
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROJECTS = join(ROOT, 'projects');
// 全新克隆后开发模式首次启动时，自动初始化 projects/ 与示例项目
if (!existsSync(PROJECTS)) {
  mkdirSync(PROJECTS, { recursive: true });
  const tpl = join(ROOT, 'template', 'example');
  if (existsSync(tpl)) cpSync(tpl, join(PROJECTS, 'example'), { recursive: true });
}
// 导出目录：app 里跑时是 ~/Downloads/Design Board，开发时是仓库里的 shots/
const SHOTS = process.env.DB_SHOTS ?? join(ROOT, 'shots');
const SHOT = 'http://127.0.0.1:5198'; // app 内置的截图服务（app/shot.swift）

type Comment = { id: string; board: string; x: number; y: number; text: string; at: string };

/** 从 ?p= 取项目，只认 projects/ 下已有的目录 */
const projectOf = (req: IncomingMessage) => {
  const p = new URL(req.url ?? '', 'http://x').searchParams.get('p') ?? '';
  return validProject(p) ? p : null;
};
const commentsFile = (p: string) => join(PROJECTS, p, 'comments.json');
const readComments = (p: string): Comment[] => (existsSync(commentsFile(p)) ? JSON.parse(readFileSync(commentsFile(p), 'utf8')) : []);
class BadRequest extends Error {}
const body = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((ok, fail) => {
    // 按字节收齐再解码：直接拼字符串会把跨块的中文切坏
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('error', fail);
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
        if (!v || typeof v !== 'object') throw new Error();
        ok(v);
      } catch {
        fail(new BadRequest('请求内容不是合法的 JSON 对象'));
      }
    });
  });
const send = (res: ServerResponse, data: unknown, code = 200) => {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
};
const viaApp = async () => fetch(`${SHOT}/ping`).then((r) => r.ok, () => false);
const chrome = (args: string[]) => new Promise<void>((ok, fail) => execFile(CHROME, ['--headless', '--hide-scrollbars', '--virtual-time-budget=4000', ...args], (e) => (e ? fail(e) : ok())));
const safeDir = (d: unknown) => String(d).replace(/[^\w.\u4e00-\u9fa5-]/g, '_');
const validIds = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.every((i) => /^[\w-]+$/.test(i));

// 改动通知：页面每秒问一次 /__poll?since=序号。不用 SSE：同域最多 6 条连接，每个窗口长占一条，开到第 6 个就全卡住
// boot 每次启动都不同，页面发现变了就知道服务重启过，全部重读
const boot = Date.now().toString(36);
let events: { seq: number; event: string; data: unknown }[] = [];
let seq = 0;
const notify = (event: string, data: unknown) => {
  events = [...events, { seq: ++seq, event, data }].slice(-200);
};
type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
/** 只认本机程序和自己的页面：别的网站发来的请求（含把域名解析到 127.0.0.1 的）一律拒绝 */
export const trusted = (req: IncomingMessage) => {
  const { host, origin } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (!HOSTS.has(host ?? '')) return false;
  if (origin !== undefined && origin !== `http://${host}`) return false;
  return site === undefined || site === 'same-origin' || site === 'none';
};

/** 路由表：前缀 → 处理函数；handler 里的 req.url 已去掉前缀（同 connect 的 use） */
export const routes: [string, Handler][] = [];
// 所有接口都从这里过：先查来源；出错回 4xx / 5xx，不让一个坏请求带崩整个服务
const use = (path: string, h: Handler) =>
  routes.push([
    path,
    async (req, res) => {
      if (!trusted(req)) return send(res, { error: '拒绝来自其他网站的请求' }, 403);
      try {
        await h(req, res);
      } catch (e) {
        const bad = e instanceof BadRequest;
        if (!bad) console.error(req.method, path, e);
        if (res.headersSent) res.end();
        else send(res, { error: bad ? e.message : `服务出错：${(e as Error).message}` }, bad ? 400 : 500);
      }
    },
  ]);

// 在受限子进程里跑操作脚本（见 ops.ts）；它的输出当作不可信数据，只收设计稿自己的文件
const OPS = [join(ROOT, 'ops.mjs'), join(ROOT, 'app', '.cache', 'ops.mjs')].find((f) => existsSync(f)) ?? '';
const CHANGE = /^(design\.json|boards\/[\w-]+\.json)$/;
const runScript = (dir: string, code: string) =>
  new Promise<ReturnType<typeof runOps>>((ok, fail) => {
    const real = realpathSync(dir);
    const self = realpathSync(OPS);
    const p = spawn(process.execPath, ['--permission', `--allow-fs-read=${self}`, `--allow-fs-read=${join(real, '*')}`, self], { env: {}, cwd: real, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 10000);
    p.stdout.on('data', (c: Buffer) => out.push(c));
    p.stderr.on('data', (c: Buffer) => (err += c));
    p.stdin.on('error', () => undefined); // 进程提前退出时写不进去，由 close 报错
    p.on('error', fail);
    p.on('close', () => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(Buffer.concat(out).toString('utf8'));
        if (!r.ok) return fail(new Error(r.error));
        if (!r.result.changes.every((c: { path: string }) => CHANGE.test(c.path))) return fail(new Error('改动超出了设计稿范围'));
        ok(r.result);
      } catch {
        fail(new Error(err.trim().split('\n').slice(0, 5).join(' ') || '脚本超时或异常退出'));
      }
    });
    p.stdin.end(JSON.stringify({ dir: real, code }));
  });

use('/__poll', (req, res) => {
  const since = Number(new URL(req.url ?? '', 'http://x').searchParams.get('since') ?? seq);
  send(res, { boot, seq, events: events.filter((e) => e.seq > since) });
});
use('/__new-project', async (req, res) => {
  const { id, name } = (await body(req)) as { id: string; name: string };
  if (!/^[a-z0-9-]+$/.test(id ?? '')) return send(res, { error: 'id 只能用小写字母、数字和 -' }, 400);
  const dir = join(PROJECTS, id);
  if (existsSync(dir)) return send(res, { error: '已有同名项目' }, 409);
  cpSync(join(ROOT, 'template', 'example'), dir, { recursive: true });
  writeFileSync(join(dir, 'project.json'), `${JSON.stringify({ name: String(name || id).trim() || id })}\n`);
  send(res, { ok: true, id });
});

// Agent 接入：查看 / 安装 design-board skill（逻辑在 bin/dboard.mjs，这里只转调）
use('/__agents', (req, res) => {
  const run = (cmd: string, then: () => void) => execFile(process.execPath, [join(ROOT, 'bin', 'dboard.mjs'), cmd], (e, _o, err) => (e ? send(res, { error: String(err || e.message).trim() }, 500) : then()));
  const status = () => execFile(process.execPath, [join(ROOT, 'bin', 'dboard.mjs'), 'status'], (e, out, err) => {
    if (e) return send(res, { error: String(err || e.message).trim() }, 500);
    send(res, out.trim().split('\n').map((l) => {
      const [name, state, path, found] = l.split('\t');
      return { name, ok: state === '已安装', path, found: found === 'found' };
    }));
  });
  req.method === 'POST' ? run('install', status) : status();
});

// 设计稿目录：app 里 projects 是软链，指向用户选的目录；更改由 app 弹系统选择框完成
use('/__data-dir', (_req, res) => {
  send(res, { path: realpathSync(PROJECTS), app: lstatSync(PROJECTS).isSymbolicLink() });
});

use('/__comments', async (req, res) => {
  const p = projectOf(req);
  if (!p) return send(res, { error: '未知项目' }, 400);
  const list = readComments(p);
  if (req.method === 'GET') return send(res, list);
  const b = await body(req);
  const next =
    req.method === 'POST'
      ? [...list, { ...(b as Omit<Comment, 'id' | 'at'>), id: Date.now().toString(36), at: new Date().toISOString() }]
      : list.filter((c) => c.id !== b.id);
  writeFileSync(commentsFile(p), `${JSON.stringify(next, null, 2)}\n`);
  send(res, next);
});

use('/__undo', async (req, res) => {
  const p = projectOf(req);
  if (!p) return send(res, { error: '未知项目' }, 400);
  const r = await revert(p, undefined, notify);
  send(res, r, 'error' in r ? 409 : 200);
});

// ── Agent 操作 app 的接口（dboard 调用）：读随便读，写全部经过 commit 校验并记历史 ──
use('/__api', async (req, res) => {
  const url = new URL(req.url ?? '', 'http://x');
  const b = req.method === 'POST' ? await body(req) : Object.fromEntries(url.searchParams);
  const route = `${req.method} ${url.pathname}`;
  const fail = (error: string, code = 400) => send(res, { error }, code);
  if (route === 'POST /project/create') {
    const { id, name } = b as { id: string; name: string };
    if (!/^[a-z0-9-]+$/.test(id ?? '')) return fail('id 只能用小写字母、数字和 -');
    if (existsSync(join(PROJECTS, id))) return fail('已有同名项目', 409);
    cpSync(join(ROOT, 'template', 'example'), join(PROJECTS, id), { recursive: true });
    writeFileSync(join(PROJECTS, id, 'project.json'), `${JSON.stringify({ name: String(name || id).trim() || id })}\n`);
    notify('db:changed', { p: id, by: String(b.by ?? 'Agent'), summary: '新建项目', boards: [] });
    return send(res, { ok: true, id });
  }
  if (route === 'GET /projects') {
    return send(res, readdirSync(PROJECTS).filter(validProject).map((id) => ({ id, name: JSON.parse(readFileSync(join(PROJECTS, id, 'project.json'), 'utf8')).name, editable: isDoc(join(PROJECTS, id)) })));
  }
  const p = String(b.p ?? '');
  if (!validProject(p)) return fail(`没有项目 ${p}`);
  const dir = join(PROJECTS, p);
  const doc = isDoc(dir);
  const done = (r: { error?: string }) => send(res, r, r.error ? 422 : 200);
  const boardIds = () => (doc ? readDesign(dir).pages.flatMap((pg) => pg.boards) : []);
  const allBoards = () => boardIds().map((bid) => readBoard(dir, bid));
  // 节点所在画板（实例展开后找，所以「实例id/组件内id」也能找到）
  const locate = (id: string) => {
    const all = allBoards();
    const comps = collect(all);
    for (const root of all) {
      const n = find(expand(root, comps), id);
      if (n) return { board: root.id, node: n };
    }
    return null;
  };
  if (req.method === 'GET') {
    if (url.pathname === '/history') return send(res, history(p).map(({ files, ...h }) => ({ ...h, files: files.map((f) => f.path) })).reverse());
    if (!doc) return fail('这个项目还不是图层格式');
    if (url.pathname === '/design') {
      const d = readDesign(dir);
      return send(res, {
        vars: d.vars ?? {},
        themes: d.themes ?? {},
        pages: d.pages.map((pg) => ({
          name: pg.name,
          boards: pg.boards.map((id) => {
            const n = existsSync(join(dir, 'boards', `${id}.json`)) ? readBoard(dir, id) : null;
            return { id, title: n?.name ?? id, w: Number(n?.width) || 1440, h: Number(n?.height) || 900 };
          }),
        })),
      });
    }
    if (url.pathname === '/board') {
      if (!boardIds().includes(String(b.id))) return fail(`项目 ${p} 里没有画板 ${b.id}`);
      return send(res, readBoard(dir, String(b.id)));
    }
    if (url.pathname === '/node') {
      const hit = locate(String(b.id));
      return hit ? send(res, { board: hit.board, node: hit.node }) : fail(`找不到节点 ${b.id}`);
    }
    if (url.pathname === '/components') {
      const all = allBoards();
      const n = uses(all);
      const pages = readDesign(dir).pages;
      return send(res, all.flatMap((root) => [...collect([root]).values()].map((c) => ({ id: c.id, name: c.name ?? c.id, board: root.id, page: pages.find((pg) => pg.boards.includes(root.id))?.name, uses: n.get(c.id) ?? 0 }))));
    }
    if (url.pathname === '/tree') {
      const depth = b.depth ? Number(b.depth) : 99;
      if (!b.id) {
        const d = readDesign(dir);
        const themes = Object.entries(d.themes ?? {}).map(([k, v]) => `${k}: ${v.join(' / ')}`);
        return send(res, { text: [...(themes.length ? [`风格维度（第一个是默认）：${themes.join('；')}`] : []), ...d.pages.map((pg) => [`# ${pg.name}`, ...pg.boards.map((id) => outline(readBoard(dir, id), 0).join('\n'))].join('\n'))].join('\n\n') });
      }
      const hit = locate(String(b.id));
      return hit ? send(res, { board: hit.board, text: outline(hit.node, depth).join('\n') }) : fail(`找不到节点 ${b.id}`);
    }
    return fail('not found', 404);
  }
  if (url.pathname === '/focus') {
    notify('db:focus', { p, board: b.id ? (boardIds().includes(String(b.id)) ? b.id : locate(String(b.id))?.board) : undefined, node: b.id });
    return send(res, { ok: true });
  }
  if (url.pathname === '/revert') return done(await revert(p, b.id ? String(b.id) : undefined, notify));
  // 唯一的写操作：跑一段操作脚本（I / U / R / D / M / C / V / P），校验通过才落盘
  if (url.pathname === '/design') {
    if (!doc) return fail('这个项目还不是图层格式，不能改');
    const summary = String(b.summary ?? '').trim();
    if (!summary) return fail('写操作要带 -m "这次改了什么"，会显示在 app 的历史里');
    if (typeof b.code !== 'string' || !b.code.trim()) return fail('需要操作脚本（从标准输入传入）');
    const code = b.code;
    // 从读设计稿到写入是一整段，两个 Agent 同时改也不会互相覆盖
    return serial(async () => {
      let r: ReturnType<typeof runOps>;
      try {
        r = await runScript(dir, code);
      } catch (e) {
        return send(res, { error: `操作脚本出错，什么都没改：${(e as Error).message}` }, 422);
      }
      if (r.errs.length) return send(res, { error: '节点结构不对，什么都没改', details: r.errs.slice(0, 30) }, 422);
      if (!r.changes.length) return send(res, { ok: true, log: r.log, note: '没有改动' });
      const c = await commit(p, r.changes, { by: String(b.by ?? 'Agent'), summary, boards: r.boards, validate: b.validate !== false }, notify);
      return send(res, { ...c, log: r.log, boards: r.boards }, 'error' in c && c.error ? 422 : 200);
    });
  }
  fail('not found', 404);
});

use('/__export', async (req, res) => {
  const p = projectOf(req);
  if (!p) return send(res, { error: '未知项目' }, 400);
  const { ids, dir, format, heights = {}, widths = {}, scale, theme } = (await body(req)) as { ids: string[]; dir: string; format: 'png' | 'pdf'; heights?: Record<string, number>; widths?: Record<string, number>; scale?: number; theme?: string };
  const dpr = [1, 2, 3].includes(Number(scale)) ? Number(scale) : 2;
  const hOf = (id: string) => Math.min(Math.max(Number(heights[id]) || 900, 100), 8000);
  const wOf = (id: string) => Math.min(Math.max(Number(widths[id]) || 1440, 100), 8000);
  if (!validIds(ids)) return send(res, { error: 'bad ids' }, 400);
  const base = join(SHOTS, p);
  mkdirSync(base, { recursive: true });
  const app = await viaApp();
  const show = (f: string) => (f.startsWith(ROOT) ? relative(ROOT, f) : f);
  // 按发起导出的窗口当前的风格出图
  const look = theme ? `&theme=${encodeURIComponent(theme)}` : '';
  const boardUrl = (id: string) => `http://localhost:${PORT}/?p=${p}&board=${id}${look}`;
  if (format === 'pdf') {
    const out = join(base, `${safeDir(dir)}.pdf`);
    if (app) {
      const r = await fetch(`${SHOT}/pdf`, { method: 'POST', headers: SHOT_HEADERS, body: JSON.stringify({ out, items: ids.map((id) => ({ url: boardUrl(id), w: wOf(id), h: hOf(id) })) }) }).then((x) => x.json());
      if (r.error) return send(res, r, 500);
    } else await chrome(['--no-pdf-header-footer', `--print-to-pdf=${out}`, `http://localhost:${PORT}/?p=${p}&print=${ids.join(',')}${look}`]);
    return send(res, { path: show(out), count: ids.length });
  }
  const outDir = join(base, safeDir(dir));
  mkdirSync(outDir, { recursive: true });
  if (app) {
    for (const id of ids) {
      const q = new URLSearchParams({ url: boardUrl(id), w: String(wOf(id)), h: String(hOf(id)), scale: String(dpr), out: join(outDir, `${id}.png`) });
      const r = await fetch(`${SHOT}/shot?${q}`, { headers: SHOT_HEADERS }).then((x) => x.json());
      if (r.error) return send(res, { error: `${id}：${r.error}` }, 500);
    }
    return send(res, { path: show(outDir), count: ids.length });
  }
  // 没有 app（npm run dev 开发时）退回 headless Chrome，4 路并发
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(
      ids.slice(i, i + 4).map((id) => chrome([`--window-size=${wOf(id)},${hOf(id)}`, `--force-device-scale-factor=${dpr}`, `--screenshot=${join(outDir, `${id}.png`)}`, boardUrl(id)])),
    );
  }
  send(res, { path: show(outDir), count: ids.length });
});

/** 开发时（pnpm dev）挂到 vite 上 */
export const designApi = (): Plugin => ({
  name: 'design-api',
  configureServer: (s) => {
    for (const [path, h] of routes) s.middlewares.use(path, h);
  },
});
