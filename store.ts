// 设计稿的唯一写入口：Agent（dboard）和 app 里的小改都走这里
// 事务写入并记历史 → 校验（渲染受影响的画板；结构校验在 doc.ts）→ 不过就原事务回滚；通过就清理超限旧历史并通知窗口
import { applyAndRecord, hasProject, listBoardMeta, listHistory, type OpChange, pruneHistory, revertTo, rollbackHistoryEntry, ROOT } from './db';

export { ROOT };
const SHOT = 'http://127.0.0.1:5198';
export const PORT = Number(process.env.DB_PORT) || 5199; // DB_PORT 只给测试用
/** 调截图服务要带的头：网页跨站带自定义头会先被预检拦下，所以只有本机程序能调 */
export const SHOT_HEADERS = { 'X-Design-Board': '1' };

export type Change = OpChange;
type Notify = (event: string, data: unknown) => void;

export const validProject = hasProject;
export const history = listHistory;

// ── 校验：结构校验在 doc.ts（runOps）里做，这里渲染一遍改到的画板 ──
const probe = async (p: string, e: { id: string; width: number; height: number }) => {
  const q = new URLSearchParams({ url: `http://localhost:${PORT}/?p=${p}&board=${e.id}`, w: String(e.width), h: String(e.height) });
  const r = await fetch(`${SHOT}/probe?${q}`, { headers: SHOT_HEADERS }).then(
    (x) => x.json(),
    () => null,
  );
  return r?.error ? `${e.id}：${r.error}` : null; // 没开 app（没有截图服务）就只做结构校验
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
  const boards = meta.boards ?? [];
  const { historyId } = applyAndRecord(p, changes, { by: meta.by, summary: meta.summary, boards });
  if (meta.validate !== false && boards.length) {
    const all = listBoardMeta(p);
    const render = (await Promise.all(all.filter((e) => boards.includes(e.id)).map((e) => probe(p, e)))).filter(Boolean) as string[];
    if (render.length) {
      rollbackHistoryEntry(p, historyId);
      return { error: '画板渲染出错，改动已撤回', details: render.slice(0, 30) };
    }
  }
  pruneHistory(p, 100);
  notify('db:changed', { p, id: historyId, by: meta.by, summary: meta.summary, boards });
  return { ok: true as const, history: historyId };
}

/** 撤销到某条历史之前：从最新一条往回，逐条还原到改动前 */
export function revert(p: string, id: string | undefined, notify: Notify) {
  return serial(async () => {
    const r = revertTo(p, id);
    if ('error' in r) return r;
    notify('db:changed', { p, by: '撤销', summary: `撤销了 ${r.count} 次改动：${r.summaries.join('；')}`, boards: r.boards });
    return { ok: true as const, count: r.count };
  });
}
