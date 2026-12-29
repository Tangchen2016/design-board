import { collect, defaultTheme, expand, find, type N, type Themes, uses } from './components';
import { type PenDoc, type PenNode, renderBoard, type Theme } from './pen-runtime';
import { type FC, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

/** w / h：画板宽高，默认 1440 × 900（规范类长页面可以更高） */
export type BoardDef = { id: string; group: string; title: string; Board: FC; w?: number; h?: number };
export const hOf = (b: BoardDef) => b.h ?? 900;
export const wOf = (b: BoardDef) => b.w ?? 1440;
export type ProjectInfo = { id: string; name: string };

// 项目 = projects/<id>/：project.json 写名称，design.json 记页面，boards/<画板>.json 是节点树
/** 图层格式（同 Pen）：design.json 记页面和变量，boards/<id>.json 是一块画板的节点树；数据从接口读，改动后原地刷新 */
type DesignInfo = { vars: PenDoc['vars']; themes: Themes; pages: { name: string; boards: { id: string; title: string; w: number; h: number }[] }[] };
const nodes = new Map<string, PenNode>(); // 原始节点树
const views = new Map<string, PenNode>(); // 展开实例后的，渲染、选中都用它
const subs = new Set<() => void>();
export let vars: PenDoc['vars'] = {};
/** 风格维度和当前预览的风格（按项目记在本机） */
export let themes: Themes = {};
export let theme: Theme = {};
const themeKey = () => `design-board.theme.${project.id}`;
// 节点里的图片写 images/x.png，按 /projects/<项目>/images/x.png 取
let images: Record<string, string> = {};
const get = async (path: string) => {
  const r = await fetch(withP(path));
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `读取失败（${r.status}）`);
  return r.json();
};
/** 变量和风格维度换成最新的；存的风格在维度里还有效才用，否则回到默认 */
const applyDesign = (d: DesignInfo) => {
  const changed = JSON.stringify([vars, themes]) !== JSON.stringify([d.vars, d.themes ?? {}]);
  vars = d.vars;
  themes = d.themes ?? {};
  // 单块画板和打印页（截图、导出用）只认网址里的 theme，不跟着窗口里的预览变
  const want = isShot ? Object.fromEntries((q.get('theme') ?? '').split(',').map((x) => x.split(':'))) : JSON.parse(localStorage.getItem(themeKey()) ?? '{}');
  theme = { ...defaultTheme(themes), ...Object.fromEntries(Object.entries(want as Theme).filter(([k, v]) => themes[k]?.includes(v))) };
  return changed;
};
/** 当前风格写成 mode:dark,accent:blue，放进画板网址 */
export const themeText = () => Object.entries(theme).map(([k, v]) => `${k}:${v}`).join(',');
/** 重新读改到的画板和变量（页面结构变了就整页刷新，由画布处理）；不传 ids 就全部重读 */
export async function refresh(d: DesignInfo, ids = d.pages.flatMap((pg) => pg.boards.map((b) => b.id))) {
  await Promise.all(ids.map(async (id) => nodes.set(id, await get(`/__api/board?id=${id}`))));
  rebuild(applyDesign(d)); // 变量变了，所有画板都要重画
}
/** 重新展开实例：组件改了，用到它的画板都要变，所以全量展开，只换掉真变了的 */
function rebuild(force = false) {
  const comps = collect(nodes.values() as Iterable<N>);
  for (const [id, n] of nodes) {
    const v = expand(n as N, comps) as PenNode;
    if (force || JSON.stringify(v) !== JSON.stringify(views.get(id))) views.set(id, { ...v }); // 换新对象，强制重画
  }
  subs.forEach((f) => f());
}
export function setTheme(t: Theme) {
  theme = t;
  localStorage.setItem(themeKey(), JSON.stringify(t));
  rebuild(true);
}
/** 组件库：项目里所有组件，带所在画板和实例数 */
export function components() {
  const n = uses(nodes.values() as Iterable<N>);
  return [...nodes.values()].flatMap((root) => [...collect([root as N]).values()].map((c) => ({ id: c.id, name: c.name ?? c.id, board: root.id, uses: n.get(c.id) ?? 0 })));
}
export const shape = (d: DesignInfo) => JSON.stringify(d.pages);
export let designShape = '';
export const fetchDesign = (): Promise<DesignInfo> => get('/__api/design');
function NodeBoard({ id }: { id: string }) {
  const n = useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => views.get(id));
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (n && ref.current) ref.current.replaceChildren(renderBoard(n, { page: { id: 'page', type: 'page' }, vars }, images, theme));
  }, [n]);
  return <div ref={ref} style={{ width: Number(n?.width) || 1440, height: Number(n?.height) || 900 }} />;
}
/** 节点 → 所在画板（画布选中、图层面板用） */
export const nodeOf = (board: string, id: string): PenNode | null => {
  const root = views.get(board);
  return root ? (find(root as N, id) as PenNode | null) : null;
};
/** 查找节点的父节点（Dev 模式推导 flex/定位布局用） */
export const parentOfNode = (board: string, id: string): PenNode | null => {
  const root = views.get(board);
  if (!root || root.id === id) return null;
  const walk = (n: PenNode): PenNode | null => {
    for (const c of n.children ?? []) {
      if (c.id === id) return n;
      const hit = walk(c);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root);
};
async function loadDesign(id: string): Promise<BoardDef[]> {
  images = new Proxy({}, { get: (_, f) => `/projects/${id}/${String(f)}` });
  const d = await fetchDesign();
  designShape = shape(d);
  const list = d.pages.flatMap((pg) => pg.boards.map((b) => ({ ...b, page: pg.name })));
  await refresh(d);
  return list.map((b) => ({ id: b.id, group: b.page, title: b.title, w: b.w, h: b.h, Board: () => <NodeBoard id={b.id} /> }));
}

export const projects: ProjectInfo[] = await fetch('/__api/projects').then((r) => r.json());

const KEY = 'design-board.project';
const q = new URLSearchParams(location.search);
if (q.has('nw')) {
  q.delete('nw');
  history.replaceState(null, '', `${location.pathname}?${q}`);
}
const want = new URLSearchParams(location.search).get('p') ?? localStorage.getItem(KEY);
export const project = projects.find((p) => p.id === want) ?? projects[0];
/** ?home 项目首页；?cover 首页卡片里的封面 iframe，两者都不改「上次打开的项目」 */
export const isHome = q.has('home') || (!location.search && JSON.parse(localStorage.getItem('design-board.settings') ?? '{}').start === 'home');
const isCover = q.has('cover');
/** 截图、导出打开的单板页：不改「上次打开的项目」，也不用窗口里预览的风格 */
const isShot = q.has('board') || q.has('print');
if (!isHome && !isCover && !isShot) localStorage.setItem(KEY, project.id);
document.title = isHome ? 'Design Board' : `${project.name} · Design Board`;

// ponytail: 只加载当前项目，切换项目整页刷新，避免不同项目的样式互相串
/** 带上当前项目的接口地址 */
export const withP = (path: string) => `${path}${path.includes('?') ? '&' : '?'}p=${project.id}`;

/** 调接口；连不上服务或返回的不是 JSON 时也返回 { error }，调用处不会漏掉失败 */
export const api = (path: string, method = 'GET', data?: unknown) =>
  fetch(withP(path), { method, headers: { 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined })
    .then((r) => r.json())
    .catch(() => ({ error: '连不上 Design Board 服务，改动没有保存' }));

// 改动通知：每秒问一次服务（原因见 server.ts 的 /__poll）。序号在读设计稿之前取，读的过程中发生的改动不会漏
type Poll = { boot: string; seq: number; events: { event: string; data: unknown }[] };
let last: Poll | null = isHome || isCover || isShot ? null : await fetch('/__poll').then((r) => r.json(), () => null);
export function watch(on: { event: (name: string, data: unknown) => unknown; online: (ok: boolean) => void; restarted: () => unknown }) {
  let stop = false;
  let fails = 0;
  const loop = async () => {
    try {
      const r = await fetch(`/__poll?since=${last?.seq ?? 0}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error();
      const p = (await r.json()) as Poll;
      if (stop) return;
      if (fails > 1) on.online(true);
      fails = 0;
      // 服务重启过：中间的改动通知已经没了，全部重读
      if (p.boot !== last?.boot) await on.restarted();
      else for (const e of p.events) await on.event(e.event, e.data);
      last = p;
    } catch {
      if (!stop && ++fails === 2) on.online(false);
    }
    if (!stop) setTimeout(loop, 1000);
  };
  loop();
  return () => {
    stop = true;
  };
}
export const boards: BoardDef[] = isHome ? [] : await loadDesign(project.id);

export const switchProject = (id: string) => {
  localStorage.setItem(KEY, id);
  location.href = `/?p=${id}`;
};
