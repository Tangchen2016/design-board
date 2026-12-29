import { buildCatalog, collect, defaultTheme, expand, find, type N, resolveComp, type Themes, uses } from './components';
import type { ComponentCodeSpec } from './code-connect';
import type { LibraryCodeConfig, LibraryRuntimeConfig } from './db';
import { type PenDoc, type PenNode, renderBoard, type Theme } from './pen-runtime';
import { unmountCodeRoots } from './runtime-loader';
import { type FC, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

/** w / h：画板宽高，默认 1440 × 900（规范类长页面可以更高） */
export type BoardDef = { id: string; group: string; title: string; Board: FC; w?: number; h?: number };
export const hOf = (b: BoardDef) => b.h ?? 900;
export const wOf = (b: BoardDef) => b.w ?? 1440;
export type ProjectInfo = {
  id: string;
  name: string;
  groupId?: string | null;
  groupName?: string | null;
  isLibrary?: boolean;
  componentCount?: number;
  boundGroups?: { id: string; name: string }[];
  codeConfig?: LibraryCodeConfig | null;
};
export type GroupInfo = { id: string; name: string; description: string; projectCount: number; libraries: { id: string; name: string; sortOrder: number }[] };
export type LibraryCompDef = { id: string; name: string; board: string; page: string; node: PenNode };
export type LibraryInfo = { id: string; name: string; vars: PenDoc['vars']; themes: Themes; codeConfig?: LibraryCodeConfig | null; components: LibraryCompDef[] };

// 项目数据存储在 SQLite（design-board.db）；数据从接口读，改动后原地刷新
type DesignInfo = {
  group?: { id: string; name: string } | null;
  isLibrary?: boolean;
  codeConfig?: LibraryCodeConfig | null;
  libraries?: LibraryInfo[];
  vars: PenDoc['vars'];
  themes: Themes;
  pages: { name: string; boards: { id: string; title: string; w: number; h: number }[] }[];
};
const nodes = new Map<string, PenNode>(); // 原始节点树
const views = new Map<string, PenNode>(); // 展开实例后的，渲染、选中都用它
const subs = new Set<() => void>();
export let vars: PenDoc['vars'] = {};
/** 风格维度和当前预览的风格（按项目记在本机） */
export let themes: Themes = {};
export let theme: Theme = {};
export let projectGroup: { id: string; name: string } | null = null;
export let projectIsLibrary = false;
export let projectCodeConfig: LibraryCodeConfig | null = null;
export let libraries: LibraryInfo[] = [];
const themeKey = () => `design-board.theme.${project.id}`;
// 节点里的图片写 images/x.png，按 /projects/<项目>/images/x.png 取
let images: Record<string, string> = {};
const get = async (path: string) => {
  const r = await fetch(withP(path));
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `读取失败（${r.status}）`);
  return r.json();
};
/** 变量、组件库和风格维度换成最新的；消费项目变量覆盖组件库变量 */
const applyDesign = (d: DesignInfo) => {
  const nextLibs = d.libraries ?? [];
  // 合并变量：低优先级库在前、高优先级库在后、当前项目最高优先
  const mergedVars: PenDoc['vars'] = {};
  for (let i = nextLibs.length - 1; i >= 0; i--) Object.assign(mergedVars, nextLibs[i].vars ?? {});
  Object.assign(mergedVars, d.vars ?? {});
  const mergedThemes: Themes = {};
  for (let i = nextLibs.length - 1; i >= 0; i--) Object.assign(mergedThemes, nextLibs[i].themes ?? {});
  Object.assign(mergedThemes, d.themes ?? {});

  const changed = JSON.stringify([vars, themes, libraries, projectCodeConfig]) !== JSON.stringify([mergedVars, mergedThemes, nextLibs, d.codeConfig ?? null]);
  projectGroup = d.group ?? null;
  projectIsLibrary = Boolean(d.isLibrary);
  projectCodeConfig = d.codeConfig ?? null;
  libraries = nextLibs;
  vars = mergedVars;
  themes = mergedThemes;
  // 单块画板和打印页（截图、导出用）只认网址里的 theme，不跟着窗口里的预览变
  const want = isShot ? Object.fromEntries((q.get('theme') ?? '').split(',').map((x) => x.split(':'))) : JSON.parse(localStorage.getItem(themeKey()) ?? '{}');
  theme = { ...defaultTheme(themes), ...Object.fromEntries(Object.entries(want as Theme).filter(([k, v]) => themes[k]?.includes(v))) };
  return changed;
};
/** 当前风格写成 mode:dark,accent:blue，放进画板网址 */
export const themeText = () => Object.entries(theme).map(([k, v]) => `${k}:${v}`).join(',');
/** 重新读改到的画板和变量（页面结构变了就整页刷新，由画布处理）；不传 ids 就全部重读 */
export async function refresh(d: DesignInfo, ids = d.pages.flatMap((pg) => pg.boards.map((b) => b.id)), force = false) {
  await Promise.all(ids.map(async (id) => nodes.set(id, await get(`/__api/board?id=${id}`))));
  rebuild(applyDesign(d) || force); // 变量或组件库变了，所有画板都要重画
}
const currentCatalog = () =>
  buildCatalog(
    nodes.values() as Iterable<N>,
    libraries.map((l) => ({ id: l.id, name: l.name, roots: l.components.map((c) => c.node as N) })),
  );
/** 重新展开实例：组件或外部组件库改了，用到它的画板都要变，所以全量展开，只换掉真变了的 */
function rebuild(force = false) {
  const catalog = currentCatalog();
  for (const [id, n] of nodes) {
    const v = expand(n as N, catalog) as PenNode;
    if (force || JSON.stringify(v) !== JSON.stringify(views.get(id))) views.set(id, { ...v }); // 换新对象，强制重画
  }
  subs.forEach((f) => f());
}
export function setTheme(t: Theme) {
  theme = t;
  localStorage.setItem(themeKey(), JSON.stringify(t));
  rebuild(true);
}
/** 本项目组件库：项目里所有组件，带所在画板和实例数 */
export function components() {
  const cat = currentCatalog();
  const n = uses(nodes.values() as Iterable<N>, cat);
  return [...nodes.values()].flatMap((root) =>
    [...collect([root as N]).values()].map((c) => ({ id: c.id, ref: c.id, name: c.name ?? c.id, board: root.id, uses: n.get(c.id) ?? 0 })),
  );
}
/** 所属组绑定的外部组件库列表（含每个组件在当前项目里的实例数） */
export function externalLibraries() {
  const cat = currentCatalog();
  const n = uses(nodes.values() as Iterable<N>, cat);
  return libraries.map((l) => ({
    id: l.id,
    name: l.name,
    components: l.components.map((c) => {
      const ref = `${l.id}:${c.id}`;
      return { id: c.id, ref, name: c.name, board: c.board, page: c.page, library: l.id, libraryName: l.name, uses: n.get(ref) ?? 0 };
    }),
  }));
}
/** 解析任意 ref（本项或 lib:comp）的名称和来源库信息 */
export function refMeta(ref: string) {
  const sep = ref.indexOf(':');
  if (sep > 0) {
    const libId = ref.slice(0, sep);
    const compId = ref.slice(sep + 1);
    const lib = libraries.find((l) => l.id === libId);
    const comp = lib?.components.find((c) => c.id === compId);
    return { libId, libName: lib?.name ?? libId, compId, compName: comp?.name ?? compId };
  }
  const local = components().find((c) => c.id === ref);
  if (local) return { libId: undefined, libName: undefined, compId: local.id, compName: local.name };
  for (const lib of libraries) {
    const comp = lib.components.find((c) => c.id === ref);
    if (comp) return { libId: lib.id, libName: lib.name, compId: comp.id, compName: comp.name };
  }
  return { libId: undefined, libName: undefined, compId: ref, compName: ref };
}
/** 获取任意节点（type=code 或 ref 实例）对应的组件代码契约与所属组件库配置 */
export function codeSpecOf(n: PenNode): {
  spec: ComponentCodeSpec | null;
  codeConfig: LibraryCodeConfig | null;
  libId?: string;
  libName?: string;
} {
  const ref = typeof n.ref === 'string' ? n.ref : '';
  const libIdFromNode = typeof n.lib === 'string' ? n.lib : undefined;
  if (ref) {
    const cat = currentCatalog();
    const hit = resolveComp(ref, cat);
    if (hit) {
      const spec = (hit.node.code as ComponentCodeSpec | undefined) ?? null;
      if (hit.libId) {
        const lib = libraries.find((l) => l.id === hit.libId);
        return { spec, codeConfig: lib?.codeConfig ?? null, libId: hit.libId, libName: lib?.name ?? hit.libId };
      }
      return { spec, codeConfig: projectCodeConfig, libId: project.id, libName: project.name };
    }
  }
  if (libIdFromNode) {
    const lib = libraries.find((l) => l.id === libIdFromNode);
    return { spec: (n.code as ComponentCodeSpec | undefined) ?? null, codeConfig: lib?.codeConfig ?? (libIdFromNode === project.id ? projectCodeConfig : null), libId: libIdFromNode, libName: lib?.name ?? libIdFromNode };
  }
  return { spec: (n.code as ComponentCodeSpec | undefined) ?? null, codeConfig: projectCodeConfig };
}

export const shape = (d: DesignInfo) => JSON.stringify(d.pages);
export let designShape = '';
export const fetchDesign = (): Promise<DesignInfo> => get('/__api/design');
function NodeBoard({ id }: { id: string }) {
  const n = useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => views.get(id));
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!n || !host) return;
    const runtimes = new Map<string, LibraryRuntimeConfig>();
    if (projectCodeConfig?.runtime) runtimes.set(project.id, projectCodeConfig.runtime);
    for (const l of libraries) if (l.codeConfig?.runtime) runtimes.set(l.id, l.codeConfig.runtime);
    const cat = currentCatalog();
    unmountCodeRoots(host);
    host.replaceChildren(
      renderBoard(n, { page: { id: 'page', type: 'page' }, vars }, images, theme, {
        boardHost: host,
        runtimes,
        resolveFallback: (r) => {
          const hit = resolveComp(r, cat);
          return hit ? (expand(hit.node, cat, [], [], hit.libId) as PenNode) : null;
        },
      }),
    );
    return () => unmountCodeRoots(host);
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
