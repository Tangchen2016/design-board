// 图层格式（同 Pen）：design 记页面和变量，boards 存每块画板的节点树（纯内存执行，无文件系统依赖）
// 改动统一走操作脚本（同 Pen 的 batch_design）：I 插入、U 更新、R 替换、D 删除、M 移动、C 复制、G 读取、V 变量、P 页面
import { runInNewContext } from 'node:vm';
import { buildCatalog, collect, expand, find, resolveComp, type Themes, uses } from './components';
import type { OpChange } from './db';

export type Node = { id: string; type: string; name?: string; children?: Node[]; [k: string]: unknown };
export type Design = { vars?: Record<string, { type: string; value: unknown }>; themes?: Themes; pages: { name: string; boards: string[] }[] };
export type SnapshotLibrary = { id: string; name?: string; boards: Record<string, Node> };
export type ProjectSnapshot = { design: Design; boards: Record<string, Node>; libraries?: SnapshotLibrary[] };

const TYPES = new Set(['frame', 'text', 'rectangle', 'ellipse', 'path', 'svg', 'ref', 'code']);
const SIZE = (v: unknown) => v === undefined || typeof v === 'number' || v === 'fit_content' || v === 'fill_container';

/** 结构校验：类型、尺寸取值、children 只在 frame 上、id 不重复；all 是整个项目的画板，libraries 是所属组绑定的外部组件库 */
export function validate(boards: Node[], all: Node[] = boards, libraries: SnapshotLibrary[] = []) {
  const errs: string[] = [];
  const seen = new Set<string>();
  const catalog = buildCatalog(all, libraries.map((l) => ({ id: l.id, name: l.name, roots: Object.values(l.boards) })));
  const walk = (n: Node, path: string) => {
    const at = `${path}/${n.id ?? '?'}`;
    if (typeof n.id !== 'string' || !n.id) errs.push(`${at}：缺少 id`);
    else if (seen.has(n.id)) errs.push(`${at}：id 重复`);
    seen.add(n.id);
    if (!TYPES.has(n.type)) errs.push(`${at}：type 只能是 ${[...TYPES].join(' / ')}，现在是 ${n.type}`);
    for (const k of ['width', 'height'] as const) if (!SIZE(n[k])) errs.push(`${at}：${k} 只能是数字、fit_content 或 fill_container`);
    if (n.layout !== undefined && !['horizontal', 'vertical', 'none'].includes(String(n.layout))) errs.push(`${at}：layout 只能是 horizontal / vertical / none`);
    if (n.type === 'text' && typeof n.content !== 'string') errs.push(`${at}：text 要有 content`);
    if (typeof n.id === 'string' && (n.id.includes('/') || n.id.includes(':'))) errs.push(`${at}：id 不能带 / 或 :（/ 表示实例内节点，: 表示跨库引用）`);
    if (n.type === 'ref') {
      if (n.children) errs.push(`${at}：实例不能有 children，要改里面的节点用 descendants`);
      const hit = resolveComp(String(n.ref ?? ''), catalog);
      if (hit) {
        const expanded = expand(hit.node, catalog, [], [], hit.libId);
        for (const k of Object.keys((n.descendants as object) ?? {})) if (!find(expanded, k)) errs.push(`${at}：descendants 里的 ${k} 不是组件 ${hit.key} 里的节点`);
      }
    }
    if (n.type === 'code') {
      if (n.children) errs.push(`${at}：code 组件节点不能有 children，文本请写 childrenText`);
      const hasComp = typeof n.component === 'string' && n.component.trim().length > 0;
      const hasRef = typeof n.ref === 'string' && n.ref.trim().length > 0;
      if (!hasComp && !hasRef) errs.push(`${at}：code 节点需要 component 或 ref`);
      if (n.props !== undefined && (!n.props || typeof n.props !== 'object' || Array.isArray(n.props))) errs.push(`${at}：code 节点的 props 必须是对象`);
      if (n.styleOverrides !== undefined && (!n.styleOverrides || typeof n.styleOverrides !== 'object' || Array.isArray(n.styleOverrides)))
        errs.push(`${at}：styleOverrides 必须是对象`);
    }
    if (n.children) {
      if (n.type !== 'frame') errs.push(`${at}：只有 frame 能有 children`);
      else n.children.forEach((c) => walk(c, at));
    }
  };
  for (const b of boards) {
    walk(b, '');
    const broken: string[] = [];
    expand(b, catalog, broken);
    errs.push(...broken);
    if (typeof b.width !== 'number' || typeof b.height !== 'number') errs.push(`${b.id}：画板要有固定的 width、height`);
  }
  return errs;
}

/** 在项目快照上跑一段操作脚本（纯内存），返回结构化变更和改到的画板 */
export function runOps(snapshot: ProjectSnapshot, code: string) {
  const design = structuredClone(snapshot.design);
  const libraries = snapshot.libraries ?? [];
  const extLibs = libraries.map((l) => ({ id: l.id, name: l.name, roots: Object.values(l.boards) }));
  const boards = new Map<string, Node>();
  const initialBoards = new Set<string>();
  for (const pg of design.pages) {
    for (const b of pg.boards) {
      if (snapshot.boards[b]) {
        boards.set(b, structuredClone(snapshot.boards[b]));
        initialBoards.add(b);
      }
    }
  }
  const byId = new Map<string, Node>();
  const parentOf = new Map<string, Node | null>();
  const boardOf = new Map<string, string>();
  const index = (n: Node, parent: Node | null, board: string) => {
    byId.set(n.id, n);
    parentOf.set(n.id, parent);
    boardOf.set(n.id, board);
    for (const c of n.children ?? []) index(c, n, board);
  };
  for (const [id, b] of boards) index(b, null, id);

  const touched = new Set<string>();
  const removed = new Set<string>();
  let designChanged = false;
  const out: string[] = [];
  const nid = () => {
    let s: string;
    do s = Math.random().toString(36).slice(2, 7);
    while (byId.has(s));
    return s;
  };
  const get = (id: unknown) => {
    const n = byId.get(String(id));
    if (!n) throw new Error(`找不到节点 ${String(id)}，先用 dboard tree 看 id`);
    return n;
  };
  const pageOf = (board: string) => design.pages.find((p) => p.boards.includes(board));
  const page = (name: string) => {
    let p = design.pages.find((x) => x.name === name);
    if (!p) {
      p = { name, boards: [] };
      design.pages.push(p);
    }
    designChanged = true;
    return p;
  };
  /** 新节点：补 id（子节点一起），登记 */
  const adopt = (raw: Record<string, unknown>, parent: Node | null, board: string): Node => {
    const { children, ...rest } = raw;
    const n = { ...rest, id: typeof rest.id === 'string' && !byId.has(rest.id) ? rest.id : nid() } as Node;
    index({ ...n, children: undefined }, parent, board);
    byId.set(n.id, n);
    if (Array.isArray(children)) n.children = children.map((c) => adopt(c as Record<string, unknown>, n, board));
    return n;
  };
  const detach = (n: Node) => {
    const p = parentOf.get(n.id);
    if (p?.children) p.children = p.children.filter((c) => c !== n);
  };
  const forget = (n: Node) => {
    byId.delete(n.id);
    parentOf.delete(n.id);
    boardOf.delete(n.id);
    for (const c of n.children ?? []) forget(c);
  };
  const reboard = (n: Node, board: string) => {
    boardOf.set(n.id, board);
    for (const c of n.children ?? []) reboard(c, board);
  };
  const strip = (n: Node): Record<string, unknown> => {
    const { id: _id, children, ...rest } = structuredClone(n);
    return { ...rest, ...(children ? { children: children.map((c) => strip(c as Node)) } : {}) };
  };
  const insertAt = (parent: Node, n: Node, at?: number) => {
    if (parent.type !== 'frame') throw new Error(`${parent.id} 是 ${parent.type}，只能往 frame 里放东西`);
    parent.children ??= [];
    if (at == null || at >= parent.children.length) parent.children.push(n);
    else parent.children.splice(Math.max(0, at), 0, n);
    parentOf.set(n.id, parent);
  };

  const api = {
    /** I(父节点 id, 节点, 位置?)：插入，返回新 id。父节点写成 page("页面名") 就是新建一块画板 */
    I(parent: unknown, node: Record<string, unknown>, at?: number) {
      if (parent && typeof parent === 'object' && 'page' in parent) {
        const p = page(String((parent as { page: string }).page));
        const id = typeof node.id === 'string' && /^[\w-]+$/.test(node.id) && !boards.has(node.id) ? node.id : nid();
        const n = adopt({ type: 'frame', width: 1440, height: 900, layout: 'none', fill: '#ffffff', ...node, id }, null, id);
        boards.set(id, n);
        p.boards.splice(at ?? p.boards.length, 0, id);
        touched.add(id);
        return id;
      }
      const par = get(parent);
      const board = boardOf.get(par.id) as string;
      const n = adopt(node, par, board);
      insertAt(par, n, at);
      touched.add(board);
      return n.id;
    },
    /** U(id, 属性)：合并更新；属性值写 null 表示删掉这个属性 */
    U(id: unknown, props: Record<string, unknown>) {
      // 实例里的节点（实例id/组件内id）：记成这个实例的覆盖，不动组件
      const path = String(id);
      if (path.includes('/')) {
        const [head, ...rest] = path.split('/');
        const inst = get(head);
        if (inst.type !== 'ref') throw new Error(`${head} 不是组件实例`);
        if ('children' in props || 'id' in props || 'type' in props) throw new Error('实例里的节点只能改属性');
        const desc = ((inst.descendants ??= {}) as Record<string, Record<string, unknown>>);
        const key = rest.join('/');
        const o = (desc[key] ??= {});
        for (const [k, v] of Object.entries(props)) v === null ? delete o[k] : (o[k] = v);
        if (!Object.keys(o).length) delete desc[key];
        if (!Object.keys(desc).length) delete inst.descendants;
        touched.add(boardOf.get(inst.id) as string);
        return path;
      }
      const n = get(id);
      if ('children' in props || 'id' in props) throw new Error('U 不能改 id 和 children，用 I / D / M / R');
      for (const [k, v] of Object.entries(props)) v === null ? delete n[k] : (n[k] = v);
      touched.add(boardOf.get(n.id) as string);
      return n.id;
    },
    /** R(id, 节点)：整个替换（保留 id 和位置） */
    R(id: unknown, node: Record<string, unknown>) {
      const old = get(id);
      const board = boardOf.get(old.id) as string;
      const parent = parentOf.get(old.id) ?? null;
      forget(old);
      const n = adopt({ ...node, id: old.id }, parent, board);
      if (parent?.children) parent.children = parent.children.map((c) => (c === old ? n : c));
      else boards.set(board, n);
      touched.add(board);
      return n.id;
    },
    /** D(id)：删除节点；删画板就传画板 id */
    D(id: unknown) {
      const n = get(id);
      const board = boardOf.get(n.id) as string;
      // 删的东西里有组件、别处还在用，先拦下
      const gone = collect([n]);
      if (gone.size) {
        const n2 = uses(boards.values());
        const own = uses([n]);
        const busy = [...gone.values()].map((c) => [c, (n2.get(c.id) ?? 0) - (own.get(c.id) ?? 0)] as const).filter(([, k]) => k > 0);
        if (busy.length) throw new Error(`${busy.map(([c, k]) => `组件「${c.name ?? c.id}」还有 ${k} 个实例`).join('、')}，先 X(实例id) 解除关联或删掉实例`);
      }
      if (n.id !== board) detach(n); // 先从父节点摘掉，forget 会清掉父节点登记
      forget(n);
      if (n.id === board) {
        boards.delete(board);
        removed.add(board);
        for (const p of design.pages) p.boards = p.boards.filter((b) => b !== board);
        design.pages = design.pages.filter((p) => p.boards.length);
        designChanged = true;
      } else touched.add(board);
    },
    /** M(id, 新父节点, 位置?)：移动；画板换页面写 M(画板 id, page("页面名"), 位置?) */
    M(id: unknown, parent: unknown, at?: number) {
      const n = get(id);
      if (parent && typeof parent === 'object' && 'page' in parent) {
        if (boardOf.get(n.id) !== n.id) throw new Error('只有画板能移到页面');
        const from = pageOf(n.id);
        if (from) from.boards = from.boards.filter((b) => b !== n.id);
        page(String((parent as { page: string }).page)).boards.splice(at ?? 1e9, 0, n.id);
        design.pages = design.pages.filter((p) => p.boards.length);
        return n.id;
      }
      const par = get(parent);
      for (let p: Node | null | undefined = par; p; p = parentOf.get(p.id)) if (p === n) throw new Error('不能把节点移到它自己里面');
      const fromBoard = boardOf.get(n.id) as string;
      detach(n);
      insertAt(par, n, at);
      reboard(n, boardOf.get(par.id) as string);
      touched.add(fromBoard);
      touched.add(boardOf.get(par.id) as string);
      return n.id;
    },
    /** C(id, 父节点, 覆盖属性?)：复制一份（含子节点），返回新 id */
    C(id: unknown, parent: unknown, over?: Record<string, unknown>) {
      return api.I(parent, { ...strip(get(id)), ...(over ?? {}) });
    },
    /** G(id)：读节点（返回副本）；实例里的节点按展开后的样子读 */
    G(id: unknown) {
      const path = String(id);
      if (!path.includes('/')) return structuredClone(get(id));
      const cat = buildCatalog(boards.values(), extLibs);
      const hit = find(expand(get(path.split('/')[0]), cat), path);
      if (!hit) throw new Error(`找不到节点 ${path}`);
      return structuredClone(hit);
    },
    /** X(实例id)：解除关联，把实例换成组件当前样子的普通节点（之后改组件不再影响它） */
    X(id: unknown) {
      const n = get(id);
      if (n.type !== 'ref') throw new Error(`${n.id} 不是组件实例`);
      const plain = (x: Node): Record<string, unknown> => {
        const { id: _id, ref: _ref, reusable: _r, __lib: _lib, children, ...rest } = x;
        return { ...rest, ...(children ? { children: children.map(plain) } : {}) };
      };
      const cat = buildCatalog(boards.values(), extLibs);
      return api.R(n.id, plain(expand(n, cat) as Node));
    },
    /** T(维度)：设置多套风格的维度，如 T({ mode: ["light", "dark"] })；每个维度第一个值是默认，变量按 theme 存多套值 */
    T(themes: Themes | null) {
      if (themes === null) delete design.themes;
      else design.themes = themes;
      designChanged = true;
    },
    /** V(变量)：设置颜色等变量，节点里用 "$名字" 引用 */
    V(vars: Record<string, unknown>) {
      design.vars ??= {};
      for (const [k, v] of Object.entries(vars)) {
        if (v === null) delete design.vars[k];
        else design.vars[k] = typeof v === 'object' && v && 'value' in v ? (v as { type: string; value: unknown }) : { type: 'color', value: v };
      }
      designChanged = true;
    },
    /** P(旧名, 新名)：页面改名；page(名字)：页面引用 */
    P(from: string, to: string) {
      const p = design.pages.find((x) => x.name === from);
      if (!p) throw new Error(`没有页面 ${from}`);
      p.name = to;
      designChanged = true;
    },
    page: (name: string) => ({ page: name }),
    log: (...a: unknown[]) => out.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')),
  };
  runInNewContext(code, { ...api }, { timeout: 2000 });

  const list = [...touched].filter((b) => boards.has(b));
  const all = [...boards.values()];
  // 组件改了或没了，用到它的画板也要校验、刷新
  const catalog = buildCatalog(all, extLibs);
  const changed = collect(list.map((b) => boards.get(b) as Node));
  const refsOf = (n: Node, acc = new Set<string>()) => {
    if (n.type === 'ref') acc.add(String(n.ref));
    for (const c of n.children ?? []) refsOf(c, acc);
    return acc;
  };
  const affected = all.filter((b) => !touched.has(b.id) && [...refsOf(b)].some((r) => changed.has(r) || !resolveComp(r, catalog)));
  const errs = validate([...list.map((b) => boards.get(b) as Node), ...affected], all, libraries);
  // 变量和风格一改，所有画板都跟着变，写坏了整个项目都打不开，所以单独查
  const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (design.themes !== undefined) {
    if (!isMap(design.themes)) errs.push('T：要传 { 维度: [取值…] }');
    else for (const [k, v] of Object.entries(design.themes)) if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === 'string')) errs.push(`T：维度 ${k} 要是非空的字符串数组，如 ["light", "dark"]`);
  }
  if (designChanged)
    for (const [k, v] of Object.entries(design.vars ?? {})) {
      if (typeof v.type !== 'string') errs.push(`V：${k} 缺少 type`);
      if (Array.isArray(v.value) ? !v.value.length || !v.value.every((x) => isMap(x) && 'value' in x) : !['string', 'number', 'boolean'].includes(typeof v.value)) errs.push(`V：${k} 的 value 只能是单个值，或 [{ value, theme }]`);
    }
  const changes: OpChange[] = [
    ...list.map((b) => ({ kind: 'board' as const, id: b, content: boards.get(b) as Node })),
    ...[...removed].map((b) => ({ kind: 'board' as const, id: b, content: null })),
    ...(designChanged || list.some((b) => !initialBoards.has(b)) ? [{ kind: 'design' as const, content: design }] : []),
  ];
  // 受影响的画板只校验不重写：页面每次刷新都会重新展开实例
  return { changes, boards: list, errs, log: out };
}

// ── 给 Agent 看的树：一行一个节点，带 id、尺寸、布局和关键样式 ──
const sz = (v: unknown) => (v === 'fill_container' ? 'fill' : v === 'fit_content' || v === undefined ? 'fit' : String(v));
export function outline(n: Node, depth = 99, d = 0): string[] {
  const bits = [`${'  '.repeat(d)}${n.id} ${n.type}${n.name ? ` "${n.name}"` : ''}`];
  if (n.reusable) bits.push('◆组件');
  if (n.type === 'code') {
    const cname = typeof n.component === 'string' ? n.component : String(n.ref ?? 'Component');
    const ov = n.styleOverrides && typeof n.styleOverrides === 'object' ? Object.keys(n.styleOverrides as object).length : 0;
    bits.push(`<${cname}>${ov ? ` 覆写${ov}` : ''}`);
  } else if (n.ref) bits.push(`◇实例→${n.ref}`);
  if (n.type !== 'text' || n.width !== undefined) bits.push(`${sz(n.width)}×${sz(n.height)}`);
  if (n.layout && n.layout !== 'none') bits.push(`${n.layout === 'vertical' ? '↓' : '→'}${n.gap ? ` gap${n.gap}` : ''}`);
  if (n.padding) bits.push(`pad${JSON.stringify(n.padding)}`);
  if (n.x !== undefined && (n.layoutPosition === 'absolute' || n.y !== undefined)) bits.push(`@${n.x},${n.y}`);
  if (n.fill && typeof n.fill === 'string') bits.push(n.fill.length > 24 ? 'fill:渐变' : `fill:${n.fill}`);
  if (n.stroke) bits.push(`stroke:${n.stroke}`);
  if (n.type === 'text') bits.push(`${n.fontSize ?? 13}px${n.fontWeight ? `/${n.fontWeight}` : ''} "${String(n.content).slice(0, 40)}"`);
  const lines = [bits.join('  ')];
  if (n.children?.length) {
    if (d >= depth) lines.push(`${'  '.repeat(d + 1)}…${n.children.length} 个子节点`);
    else for (const c of n.children) lines.push(...outline(c, depth, d + 1));
  }
  return lines;
}
