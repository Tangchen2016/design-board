// 设计稿的唯一写入口：Agent（dboard）和 app 里的小改都走这里
// 写入 → 校验（渲染受影响的画板；结构校验在 doc.ts）→ 不过就原样还原；通过就记一条历史，并通知打开的窗口
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readBoard, readDesign } from './doc';

// 工具根目录：开发时是仓库，app 里是 runtime（都从这里启动）
export const ROOT = process.cwd();
export const PROJECTS = join(ROOT, 'projects');
const SHOT = 'http://127.0.0.1:5198';
export const PORT = Number(process.env.DB_PORT) || 5199; // DB_PORT 只给测试用
/** 调截图服务要带的头：网页跨站带自定义头会先被预检拦下，所以只有本机程序能调 */
export const SHOT_HEADERS = { 'X-Design-Board': '1' };

export type Change = { path: string; content: string | null }; // 相对项目目录；null = 删除
export type Hist = { id: string; at: string; by: string; summary: string; boards: string[]; files: { path: string; before: string | null; after: string | null }[] };
type Notify = (event: string, data: unknown) => void;

const dir = (p: string) => join(PROJECTS, p);
export const validProject = (p: unknown): p is string => typeof p === 'string' && /^[\w-]+$/.test(p) && existsSync(join(dir(p), 'project.json'));
export const projectDir = dir;
const read = (p: string, path: string) => (existsSync(join(dir(p), path)) ? readFileSync(join(dir(p), path), 'utf8') : null);
/** 项目里的画板和尺寸（渲染检查用） */
const entries = (p: string) =>
  readDesign(dir(p)).pages.flatMap((pg) =>
    pg.boards.filter((id) => existsSync(join(dir(p), 'boards', `${id}.json`))).map((id) => {
      const n = readBoard(dir(p), id);
      return { id, w: Number(n.width) || 1440, h: Number(n.height) || 900 };
    }),
  );

// ── 历史：每个项目一个 .history.json，最多留 100 条 ──
const histFile = (p: string) => join(dir(p), '.history.json');
export const history = (p: string): Hist[] => (existsSync(histFile(p)) ? JSON.parse(readFileSync(histFile(p), 'utf8')) : []);
const saveHistory = (p: string, h: Hist[]) => writeFileSync(histFile(p), `${JSON.stringify(h.slice(-100), null, 1)}\n`);

const apply = (p: string, files: { path: string; content: string | null }[]) => {
  for (const f of files) {
    const full = join(dir(p), f.path);
    if (f.content === null) rmSync(full, { force: true });
    else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, f.content);
    }
  }
};

// ── 校验：结构校验在 doc.ts（runOps）里做，这里渲染一遍改到的画板 ──
const probe = async (p: string, e: { id: string; w: number; h: number }) => {
  const q = new URLSearchParams({ url: `http://localhost:${PORT}/?p=${p}&board=${e.id}`, w: String(e.w), h: String(e.h) });
  const r = await fetch(`${SHOT}/probe?${q}`, { headers: SHOT_HEADERS }).then(
    (x) => x.json(),
    () => null,
  );
  return r?.error ? `${e.id}：${r.error}` : null; // ponytail: 没开 app（没有截图服务）就只做结构校验
};
// 写入一次只做一件事，避免两个 Agent 同时改互相覆盖
let chain: Promise<unknown> = Promise.resolve();
export const serial = <T>(fn: () => Promise<T>) => {
  const r = chain.then(fn, fn);
  chain = r.catch(() => undefined);
  return r;
};

/** 写入并记历史；调用方要包在 serial 里（读设计稿、算改动、写入必须是一整段） */
export async function commit(p: string, changes: Change[], meta: { by: string; summary: string; boards?: string[]; validate?: boolean }, notify: Notify) {
  const before = changes.map((c) => ({ path: c.path, content: read(p, c.path) }));
  apply(p, changes);
  if (meta.validate !== false && meta.boards?.length) {
    const all = entries(p);
    const render = (await Promise.all(all.filter((e) => meta.boards?.includes(e.id)).map((e) => probe(p, e)))).filter(Boolean) as string[];
    if (render.length) {
      apply(p, before);
      return { error: '画板渲染出错，改动已撤回', details: render.slice(0, 30) };
    }
  }
  const h: Hist = {
    id: Date.now().toString(36),
    at: new Date().toISOString(),
    by: meta.by,
    summary: meta.summary,
    boards: meta.boards ?? [],
    files: changes.map((c, i) => ({ path: c.path, before: before[i].content, after: c.content })),
  };
  saveHistory(p, [...history(p), h]);
  notify('db:changed', { p, id: h.id, by: h.by, summary: h.summary, boards: h.boards });
  return { ok: true as const, history: h.id };
}

/** 撤销到某条历史之前：从最新一条往回，逐条还原到改动前 */
export function revert(p: string, id: string | undefined, notify: Notify) {
  return serial(async () => {
    const h = history(p);
    const at = id ? h.findIndex((x) => x.id === id) : h.length - 1;
    if (at < 0) return { error: id ? '找不到这条历史' : '没有可撤销的改动' };
    const undone = h.slice(at).reverse();
    for (const x of undone) apply(p, x.files.map((f) => ({ path: f.path, content: f.before })));
    saveHistory(p, h.slice(0, at));
    notify('db:changed', { p, by: '撤销', summary: `撤销了 ${undone.length} 次改动：${undone.map((x) => x.summary).join('；')}`, boards: undone.flatMap((x) => x.boards) });
    return { ok: true as const, count: undone.length };
  });
}
