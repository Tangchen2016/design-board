// 组件和实例（同 Pen）：节点标 reusable: true 就是组件；实例写成
//   { type: 'ref', ref: 组件id, ...覆盖属性, descendants: { 组件内节点id: 覆盖属性 } }
// 渲染、校验、给 Agent 看的树都先 expand：实例内节点的 id 是「实例id/组件内id」（嵌套实例继续加一层）
// 服务端和页面共用，不依赖 node 或 DOM

export type N = { id: string; type: string; name?: string; children?: N[]; [k: string]: unknown };
type Props = Record<string, unknown>;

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

const OWN = new Set(['id', 'type', 'ref', 'descendants']);

/** 展开节点里的所有实例；组件缺失或循环引用时 broken 里记原因，节点画成占位框 */
export function expand(n: N, comps: Map<string, N>, broken: string[] = [], stack: string[] = []): N {
  if (n.type !== 'ref') return n.children ? { ...n, children: n.children.map((c) => expand(c, comps, broken, stack)) } : n;
  const c = comps.get(String(n.ref));
  if (!c || stack.includes(c.id)) {
    broken.push(`${n.id}：${c ? `组件 ${n.ref} 循环引用了自己` : `找不到组件 ${n.ref}（组件要标 reusable: true）`}`);
    return { id: n.id, type: 'frame', name: `缺少组件 ${n.ref}`, width: n.width ?? 80, height: n.height ?? 24, fill: '#ff4d4f22', stroke: '#ff4d4f', strokeWidth: 1, ...pick(n, ['x', 'y', 'layoutPosition']) };
  }
  // 先展开组件自身（里面的嵌套实例），id 还是相对组件的
  const body = expand(c, comps, broken, [...stack, c.id]);
  const desc = (n.descendants ?? {}) as Record<string, Props>;
  const prefix = (x: N): N => {
    const y: N = { ...x, ...(desc[x.id] ?? {}), id: `${n.id}/${x.id}` };
    if (x.children) y.children = x.children.map(prefix);
    return y;
  };
  const out: N = { ...body, id: n.id, ref: c.id, children: body.children?.map(prefix) };
  delete out.reusable;
  for (const [k, v] of Object.entries(n)) if (!OWN.has(k)) out[k] = v;
  return out;
}

const pick = (n: N, keys: string[]) => Object.fromEntries(keys.filter((k) => n[k] !== undefined).map((k) => [k, n[k]]));

/** 统计每个组件被用了几次 */
export function uses(roots: Iterable<N>) {
  const m = new Map<string, number>();
  const walk = (n: N) => {
    if (n.type === 'ref') m.set(String(n.ref), (m.get(String(n.ref)) ?? 0) + 1);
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
