// 组件和实例（同 Pen，并支持多组件库跨项目引用）：
// - 本项目组件：节点标 reusable: true；实例写 { type: 'ref', ref: '组件id' }
// - 组绑定组件库：实例写 { type: 'ref', ref: '库id:组件id' }（无前缀时优先查本项目，再按组绑定顺序回退组件库）
// - 展开后实例内节点 id 为「实例id/组件内id」（嵌套实例继续加一层），服务端和页面共用，不依赖 node 或 DOM

export type N = { id: string; type: string; name?: string; children?: N[]; [k: string]: unknown };
type Props = Record<string, unknown>;

export type ExternalLib = { id: string; name?: string; roots: Iterable<N> };
export type Catalog = {
  local: Map<string, N>;
  libs: Map<string, Map<string, N>>;
  libOrder: string[];
};
export type ResolvedComp = { node: N; libId?: string; key: string };

/** 收集组件：id → 定义节点 */
export function collect(roots: Iterable<N>) {
  const m = new Map<string, N>();
  const walk = (n: N) => {
    if (n.reusable) m.set(n.id, n);
    n.children?.forEach(walk);
  };
  for (const r of roots) walk(r);
  return m;
}

/** 构建组件目录：本项目组件 + 所属组绑定的多个外部组件库 */
export function buildCatalog(localRoots: Iterable<N>, externalLibs: ExternalLib[] = []): Catalog {
  const local = collect(localRoots);
  const libs = new Map<string, Map<string, N>>();
  const libOrder: string[] = [];
  for (const lib of externalLibs) {
    if (libs.has(lib.id)) continue;
    libs.set(lib.id, collect(lib.roots));
    libOrder.push(lib.id);
  }
  return { local, libs, libOrder };
}

const isCatalog = (x: Map<string, N> | Catalog): x is Catalog => 'local' in x && 'libs' in x;
const toCatalog = (x: Map<string, N> | Catalog): Catalog => (isCatalog(x) ? x : { local: x, libs: new Map(), libOrder: [] });

/** 解析 ref（支持 "compId" 与 "libId:compId"） */
export function resolveComp(ref: string, compsOrCatalog: Map<string, N> | Catalog, currentLib?: string): ResolvedComp | null {
  const cat = toCatalog(compsOrCatalog);
  const sep = ref.indexOf(':');
  if (sep > 0) {
    const libId = ref.slice(0, sep);
    const compId = ref.slice(sep + 1);
    const hit = cat.libs.get(libId)?.get(compId);
    return hit ? { node: hit, libId, key: `${libId}:${compId}` } : null;
  }
  // 在某个外部库组件内部展开嵌套短引用时，优先在当前库自身解析
  if (currentLib) {
    const inSame = cat.libs.get(currentLib)?.get(ref);
    if (inSame) return { node: inSame, libId: currentLib, key: `${currentLib}:${ref}` };
  } else {
    const inLocal = cat.local.get(ref);
    if (inLocal) return { node: inLocal, key: ref };
  }
  // 按组绑定的组件库优先级顺序回退
  for (const libId of cat.libOrder) {
    const hit = cat.libs.get(libId)?.get(ref);
    if (hit) return { node: hit, libId, key: `${libId}:${ref}` };
  }
  if (currentLib) {
    const inLocal = cat.local.get(ref);
    if (inLocal) return { node: inLocal, key: ref };
  }
  return null;
}

const OWN = new Set(['id', 'type', 'ref', 'descendants']);

/** 将外部库组件中的相对图片路径改写为该库的资源路径，保证跨项目渲染不丢图 */
function rewriteFillForLib(fill: unknown, libId: string): unknown {
  if (!fill || typeof fill !== 'object') return fill;
  if (Array.isArray(fill)) return fill.map((f) => rewriteFillForLib(f, libId));
  const f = fill as Record<string, unknown>;
  if (f.type === 'image' && typeof f.url === 'string') {
    const clean = f.url.replace(/^\.\//, '');
    if (clean && !/^(\/|https?:|data:)/.test(clean)) return { ...f, url: `/projects/${libId}/${clean}` };
  }
  return fill;
}

/** 展开节点里的所有实例；组件缺失或循环引用时 broken 里记原因，节点画成占位框 */
export function expand(n: N, compsOrCatalog: Map<string, N> | Catalog, broken: string[] = [], stack: string[] = [], currentLib?: string): N {
  const cat = toCatalog(compsOrCatalog);
  if (n.type !== 'ref') {
    const base: N = currentLib && n.fill ? { ...n, fill: rewriteFillForLib(n.fill, currentLib) } : n;
    return base.children ? { ...base, children: base.children.map((c) => expand(c, cat, broken, stack, currentLib)) } : base;
  }
  const refStr = String(n.ref ?? '');
  const hit = resolveComp(refStr, cat, currentLib);
  if (!hit || stack.includes(hit.key)) {
    broken.push(`${n.id}：${hit ? `组件 ${refStr} 循环引用了自己` : `找不到组件 ${refStr}（需在当前项目或所属组绑定的组件库中标 reusable: true）`}`);
    return {
      id: n.id,
      type: 'frame',
      name: `缺少组件 ${refStr}`,
      width: n.width ?? 80,
      height: n.height ?? 24,
      fill: '#ff4d4f22',
      stroke: '#ff4d4f',
      strokeWidth: 1,
      ...pick(n, ['x', 'y', 'layoutPosition']),
    };
  }
  // 先展开组件自身（里面的嵌套实例），id 还是相对组件的；外部库组件在对应库上下文展开
  const body = expand(hit.node, cat, broken, [...stack, hit.key], hit.libId);
  const desc = (n.descendants ?? {}) as Record<string, Props>;
  const prefix = (x: N): N => {
    const y: N = { ...x, ...(desc[x.id] ?? {}), id: `${n.id}/${x.id}` };
    if (x.children) y.children = x.children.map(prefix);
    return y;
  };
  const out: N = { ...body, id: n.id, ref: hit.key, children: body.children?.map(prefix) };
  if (hit.libId) out.__lib = hit.libId;
  else delete out.__lib;
  delete out.reusable;
  for (const [k, v] of Object.entries(n)) if (!OWN.has(k)) out[k] = v;
  return out;
}

const pick = (n: N, keys: string[]) => Object.fromEntries(keys.filter((k) => n[k] !== undefined).map((k) => [k, n[k]]));

/** 统计每个组件被用了几次（传 catalog 时同时归一化为规范键 compId 或 libId:compId） */
export function uses(roots: Iterable<N>, compsOrCatalog?: Map<string, N> | Catalog) {
  const cat = compsOrCatalog ? toCatalog(compsOrCatalog) : null;
  const m = new Map<string, number>();
  const walk = (n: N) => {
    if (n.type === 'ref') {
      const raw = String(n.ref ?? '');
      const key = cat ? (resolveComp(raw, cat)?.key ?? raw) : raw;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
    n.children?.forEach(walk);
  };
  for (const r of roots) walk(r);
  return m;
}

/** 在节点树里找 id（含实例内的路径 id，需先 expand） */
export function find(n: N, id: string): N | null {
  if (n.id === id) return n;
  for (const c of n.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return null;
}

// ── 多套风格：design.themes = { 维度: [取值…] }，每个维度第一个值是默认 ──
export type Themes = Record<string, string[]>;
export const defaultTheme = (t: Themes = {}) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v[0]]));
