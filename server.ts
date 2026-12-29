import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { collect, expand, find, uses } from './components';
import {
  addComment,
  createProject,
  DATA_DIR,
  db,
  DB_FILE,
  deleteAsset,
  deleteComment,
  dumpProjectToDir,
  exportProjectToDboard,
  getAsset,
  getBoard,
  getDesign,
  getProjectSnapshot,
  importProjectFromDboard,
  IS_APP,
  listAssets,
  listBoardMeta,
  listComments,
  listProjects,
  migrateLegacyDir,
  type OpChange,
  putAsset,
} from './db';
import { outline, type ProjectSnapshot, type runOps } from './doc';
import { commit, history, PORT, revert, ROOT, serial, SHOT_HEADERS, validProject } from './store';

export { PORT };
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// 导出目录：app 里跑时是 ~/Downloads/Design Board，开发时是仓库里的 shots/
const SHOTS = process.env.DB_SHOTS ?? join(ROOT, 'shots');
const SHOT = 'http://127.0.0.1:5198'; // app 内置的截图服务（app/shot.swift）

/** 从 ?p= 取项目，只认数据库里已有的项目 */
const projectOf = (req: IncomingMessage) => {
  const p = new URL(req.url ?? '', 'http://x').searchParams.get('p') ?? '';
  return validProject(p) ? p : null;
};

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
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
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

// 在受限子进程里跑操作脚本（见 ops.ts）：零项目文件读权限，仅允许读取 ops.mjs 本身，输出按不可信数据严格校验
const OPS = [join(ROOT, 'ops.mjs'), join(ROOT, 'app', '.cache', 'ops.mjs')].find((f) => existsSync(f)) ?? '';
const validChange = (c: unknown): c is OpChange => {
  if (!c || typeof c !== 'object') return false;
  const x = c as Record<string, unknown>;
  if (x.kind === 'design') return Boolean(x.content && typeof x.content === 'object' && !Array.isArray(x.content));
  if (x.kind === 'board') return typeof x.id === 'string' && /^[\w-]+$/.test(x.id) && (x.content === null || (typeof x.content === 'object' && !Array.isArray(x.content)));
  return false;
};
const runScript = (snapshot: ProjectSnapshot, code: string) =>
  new Promise<ReturnType<typeof runOps>>((ok, fail) => {
    const self = realpathSync(OPS);
    const p = spawn(process.execPath, ['--permission', `--allow-fs-read=${self}`, self], { env: {}, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 10000);
    p.stdout.on('data', (c: Buffer) => out.push(c));
    p.stderr.on('data', (c: Buffer) => (err += c));
    p.stdin.on('error', () => undefined);
    p.on('error', fail);
    p.on('close', () => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(Buffer.concat(out).toString('utf8'));
        if (!r.ok) return fail(new Error(r.error));
        if (!Array.isArray(r.result?.changes) || !r.result.changes.every(validChange)) return fail(new Error('改动超出了设计稿范围'));
        ok(r.result);
      } catch {
        fail(new Error(err.trim().split('\n').slice(0, 5).join(' ') || '脚本超时或异常退出'));
      }
    });
    p.stdin.end(JSON.stringify({ design: snapshot.design, boards: snapshot.boards, code }));
  });

// 项目图片资源：/projects/<项目>/<相对路径>，从 SQLite assets 表读取并附带 ETag 缓存
use('/projects', (req, res) => {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  } catch {
    res.statusCode = 400;
    return res.end();
  }
  const m = /^\/([^/]+)\/(.+)$/.exec(pathname);
  if (!m || !validProject(m[1])) {
    res.statusCode = 404;
    return res.end();
  }
  const asset = getAsset(m[1], m[2]);
  if (!asset) {
    res.statusCode = 404;
    return res.end();
  }
  const etag = `"${asset.sha256}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', asset.mime);
  res.setHeader('Content-Length', asset.size);
  if (req.method === 'HEAD') return res.end();
  res.end(Buffer.from(asset.data));
});

use('/__poll', (req, res) => {
  const since = Number(new URL(req.url ?? '', 'http://x').searchParams.get('since') ?? seq);
  send(res, { boot, seq, events: events.filter((e) => e.seq > since) });
});

use('/__new-project', async (req, res) => {
  const { id, name } = (await body(req)) as { id: string; name: string };
  if (!/^[a-z0-9-]+$/.test(id ?? '')) return send(res, { error: 'id 只能用小写字母、数字和 -' }, 400);
  if (validProject(id)) return send(res, { error: '已有同名项目' }, 409);
  createProject(id, name);
  send(res, { ok: true, id });
});

// Agent 接入：查看 / 安装 design-board skill（逻辑在 bin/dboard.mjs，这里只转调）
use('/__agents', (req, res) => {
  const run = (cmd: string, then: () => void) => execFile(process.execPath, [join(ROOT, 'bin', 'dboard.mjs'), cmd], (e, _o, err) => (e ? send(res, { error: String(err || e.message).trim() }, 500) : then()));
  const status = () =>
    execFile(process.execPath, [join(ROOT, 'bin', 'dboard.mjs'), 'status'], (e, out, err) => {
      if (e) return send(res, { error: String(err || e.message).trim() }, 500);
      send(
        res,
        out
          .trim()
          .split('\n')
          .map((l) => {
            const [name, state, path, found] = l.split('\t');
            return { name, ok: state === '已安装', path, found: found === 'found' };
          }),
      );
    });
  req.method === 'POST' ? run('install', status) : status();
});

// 数据目录与 SQLite 库路径：app 里通过 DB_DATA_DIR 传入，更改由 app 弹系统选择框完成
use('/__data-dir', (_req, res) => {
  send(res, { path: DATA_DIR, db: DB_FILE, app: IS_APP });
});

use('/__comments', async (req, res) => {
  const p = projectOf(req);
  if (!p) return send(res, { error: '未知项目' }, 400);
  if (req.method === 'GET') return send(res, listComments(p));
  const b = await body(req);
  if (req.method === 'POST') return send(res, addComment(p, { board: String(b.board ?? ''), x: Number(b.x) || 0, y: Number(b.y) || 0, text: String(b.text ?? '') }));
  return send(res, deleteComment(p, String(b.id ?? '')));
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
  const b = req.method === 'POST' || req.method === 'DELETE' ? await body(req) : Object.fromEntries(url.searchParams);
  const route = `${req.method} ${url.pathname}`;
  const fail = (error: string, code = 400) => send(res, { error }, code);

  if (route === 'POST /project/create') {
    const { id, name } = b as { id: string; name: string };
    if (!/^[a-z0-9-]+$/.test(id ?? '')) return fail('id 只能用小写字母、数字和 -');
    if (validProject(id)) return fail('已有同名项目', 409);
    createProject(id, name);
    notify('db:changed', { p: id, by: String(b.by ?? 'Agent'), summary: '新建项目', boards: [] });
    return send(res, { ok: true, id });
  }
  if (route === 'GET /projects') return send(res, listProjects());
  if (route === 'POST /project/import') {
    const file = String(b.file ?? '');
    if (!file) return fail('缺少文件路径 file');
    return serial(async () => {
      try {
        const imported = importProjectFromDboard(file, { id: b.id ? String(b.id) : undefined, overwrite: Boolean(b.overwrite) });
        for (const item of imported) notify('db:changed', { p: item.id, by: String(b.by ?? 'Agent'), summary: '导入项目', boards: [] });
        return send(res, { ok: true, projects: imported });
      } catch (e) {
        return fail((e as Error).message, 422);
      }
    });
  }
  if (route === 'POST /migrate') {
    const dir = String(b.dir ?? DATA_DIR);
    return serial(async () => {
      try {
        const reports = migrateLegacyDir(dir, { id: b.id ? String(b.id) : undefined, overwrite: Boolean(b.overwrite) });
        for (const r of reports) notify('db:changed', { p: r.id, by: String(b.by ?? 'Agent'), summary: '迁移旧目录', boards: [] });
        return send(res, { ok: true, reports });
      } catch (e) {
        return fail((e as Error).message, 422);
      }
    });
  }

  const p = String(b.p ?? '');
  if (!validProject(p)) return fail(`没有项目 ${p}`);
  const done = (r: Record<string, unknown>) => send(res, r, 'error' in r && r.error ? 422 : 200);

  const locate = (id: string) => {
    const { design, boards } = getProjectSnapshot(p);
    const all = design.pages.flatMap((pg) => pg.boards.map((bid) => boards[bid]).filter(Boolean));
    const comps = collect(all);
    for (const root of all) {
      const n = find(expand(root, comps), id);
      if (n) return { board: root.id, node: n };
    }
    return null;
  };

  if (req.method === 'GET') {
    if (url.pathname === '/history') return send(res, history(p).reverse());
    if (url.pathname === '/assets') return send(res, listAssets(p));
    if (url.pathname === '/design') {
      const d = getDesign(p);
      const metaMap = new Map(listBoardMeta(p).map((m) => [m.id, m]));
      return send(res, {
        vars: d.vars ?? {},
        themes: d.themes ?? {},
        pages: d.pages.map((pg) => ({
          name: pg.name,
          boards: pg.boards.map((id) => {
            const m = metaMap.get(id);
            return { id, title: m?.name ?? id, w: m?.width ?? 1440, h: m?.height ?? 900 };
          }),
        })),
      });
    }
    if (url.pathname === '/board') {
      const id = String(b.id ?? '');
      const node = getBoard(p, id);
      if (!node) return fail(`项目 ${p} 里没有画板 ${id}`);
      return send(res, node);
    }
    if (url.pathname === '/node') {
      const hit = locate(String(b.id ?? ''));
      return hit ? send(res, { board: hit.board, node: hit.node }) : fail(`找不到节点 ${b.id}`);
    }
    if (url.pathname === '/components') {
      const { design, boards } = getProjectSnapshot(p);
      const all = design.pages.flatMap((pg) => pg.boards.map((bid) => boards[bid]).filter(Boolean));
      const n = uses(all);
      return send(
        res,
        all.flatMap((root) =>
          [...collect([root]).values()].map((c) => ({
            id: c.id,
            name: c.name ?? c.id,
            board: root.id,
            page: design.pages.find((pg) => pg.boards.includes(root.id))?.name,
            uses: n.get(c.id) ?? 0,
          })),
        ),
      );
    }
    if (url.pathname === '/tree') {
      const depth = b.depth ? Number(b.depth) : 99;
      if (!b.id) {
        const { design, boards } = getProjectSnapshot(p);
        const themes = Object.entries(design.themes ?? {}).map(([k, v]) => `${k}: ${v.join(' / ')}`);
        return send(res, {
          text: [
            ...(themes.length ? [`风格维度（第一个是默认）：${themes.join('；')}`] : []),
            ...design.pages.map((pg) => [`# ${pg.name}`, ...pg.boards.filter((id) => boards[id]).map((id) => outline(boards[id], 0).join('\n'))].join('\n')),
          ].join('\n\n'),
        });
      }
      const hit = locate(String(b.id));
      return hit ? send(res, { board: hit.board, text: outline(hit.node, depth).join('\n') }) : fail(`找不到节点 ${b.id}`);
    }
    return fail('not found', 404);
  }

  if (route === 'POST /asset') {
    const assetPath = String(b.path ?? '');
    const dataBase64 = String(b.dataBase64 ?? '');
    if (!assetPath || !dataBase64) return fail('缺少 path 或 dataBase64');
    try {
      const meta = putAsset(p, assetPath, Buffer.from(dataBase64, 'base64'), b.mime ? String(b.mime) : undefined);
      notify('db:changed', { p, by: String(b.by ?? 'Agent'), summary: `上传资源 ${meta.path}`, boards: [] });
      return send(res, { ok: true, asset: meta });
    } catch (e) {
      return fail((e as Error).message, 422);
    }
  }
  if (route === 'DELETE /asset') {
    const assetPath = String(b.path ?? '');
    if (!assetPath) return fail('缺少 path');
    try {
      const ok = deleteAsset(p, assetPath);
      if (!ok) return fail(`找不到资源 ${assetPath}`, 404);
      notify('db:changed', { p, by: String(b.by ?? 'Agent'), summary: `删除资源 ${assetPath}`, boards: [] });
      return send(res, { ok: true });
    } catch (e) {
      return fail((e as Error).message, 422);
    }
  }
  if (route === 'POST /project/export') {
    const out = String(b.out ?? '');
    if (!out) return fail('缺少输出路径 out');
    try {
      return send(res, { ok: true, ...exportProjectToDboard(p, out) });
    } catch (e) {
      return fail((e as Error).message, 422);
    }
  }
  if (route === 'POST /project/dump-dir') {
    const outDir = String(b.outDir ?? '');
    if (!outDir) return fail('缺少输出目录 outDir');
    try {
      return send(res, { ok: true, ...dumpProjectToDir(p, outDir) });
    } catch (e) {
      return fail((e as Error).message, 422);
    }
  }

  if (url.pathname === '/focus') {
    const { design } = getProjectSnapshot(p);
    const boardIds = design.pages.flatMap((pg) => pg.boards);
    notify('db:focus', { p, board: b.id ? (boardIds.includes(String(b.id)) ? b.id : locate(String(b.id))?.board) : undefined, node: b.id });
    return send(res, { ok: true });
  }
  if (url.pathname === '/revert') return done(await revert(p, b.id ? String(b.id) : undefined, notify));

  // 唯一的写操作：跑一段操作脚本（I / U / R / D / M / C / V / P / X / T），校验通过才落盘
  if (url.pathname === '/design') {
    const summary = String(b.summary ?? '').trim();
    if (!summary) return fail('写操作要带 -m "这次改了什么"，会显示在 app 的历史里');
    if (typeof b.code !== 'string' || !b.code.trim()) return fail('需要操作脚本（从标准输入传入）');
    const code = b.code;
    // 从读设计稿到写入是一整段，两个 Agent 同时改也不会互相覆盖
    return serial(async () => {
      const snapshot = getProjectSnapshot(p);
      let r: ReturnType<typeof runOps>;
      try {
        r = await runScript(snapshot, code);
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
  const { ids, dir, format, heights = {}, widths = {}, scale, theme } = (await body(req)) as {
    ids: string[];
    dir: string;
    format: 'png' | 'pdf';
    heights?: Record<string, number>;
    widths?: Record<string, number>;
    scale?: number;
    theme?: string;
  };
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
    db();
    for (const [path, h] of routes) s.middlewares.use(path, h);
  },
});
