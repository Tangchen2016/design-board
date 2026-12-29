import { type PointerEvent as RPointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, boards, designShape, fetchDesign, hOf, libraries, nodeOf, project, refresh, setTheme, shape, theme, themes, themeText, watch, wOf } from './project';
import { type Box, boxOf, type Comment, Sidebar } from './panels';
import type { Where } from './layers';
import { Inspect } from './inspect';
import { DevEmpty, DevInspect } from './dev';
import { detachDomToPenNode } from './dom-detach';
import { Present } from './present';
import { Icon } from './icons';
import { Settings, settings } from './settings';

const GAP_X = 120;
const GAP_Y = 260;
const PER_ROW = 5;
const SIDE = 248;
const PANEL = 280;

type View = { x: number; y: number; s: number };
type Pick = { board: string; el: HTMLElement };
type Draft = { board: string; x: number; y: number; sx: number; sy: number };
type Edit = Pick & { old: string; draft?: string }; // draft：上次没存上的内容

// Figma 式：项目 → 页面（BoardDef.group）→ 画板；画布一次只摆一个页面
export const pages = [...new Set(boards.map((b) => b.group))];
const PAGE_KEY = `design-board.page.${project.id}`;

// 页面内的坐标：每行最多 PER_ROW 块，一行按最高的那块排
const layouts = new Map(
  pages.map((g) => {
    const list = boards.filter((b) => b.group === g);
    const pos = new Map<string, { x: number; y: number }>();
    let y = 0;
    let width = 0;
    for (let r = 0; r < list.length; r += PER_ROW) {
      const row = list.slice(r, r + PER_ROW);
      let x = 0;
      for (const b of row) {
        pos.set(b.id, { x, y });
        x += wOf(b) + GAP_X;
      }
      width = Math.max(width, x - GAP_X);
      y += Math.max(...row.map(hOf)) + GAP_Y;
    }
    return [g, { list, pos, width, height: y - GAP_Y }];
  }),
);
const pageOf = (id: string) => boards.find((b) => b.id === id)?.group ?? pages[0];

const PROP: Record<string, string> = { content: '文字', fontSize: '字号', fontWeight: '字重', lineHeight: '行高', letterSpacing: '字距', fill: '填充', stroke: '描边', strokeWidth: '描边宽', cornerRadius: '圆角', opacity: '不透明度', width: '宽', height: '高', x: 'X', y: 'Y', layout: '布局', gap: '间距', padding: '内边距', alignItems: '对齐', justifyContent: '分布', name: '名称' };

/** Alt 测距：a 是选中元素，b 是悬停元素，返回要画的标注线 */
function measure(a: Box, b: Box) {
  const lines: { x: number; y: number; w: number; h: number; v: number }[] = [];
  const inside = (p: Box, q: Box) => q.x <= p.x && q.y <= p.y && q.x + q.w >= p.x + p.w && q.y + q.h >= p.y + p.h;
  const [inner, outer] = inside(a, b) ? [a, b] : inside(b, a) ? [b, a] : [null, null];
  if (inner && outer) {
    const cy = inner.y + inner.h / 2;
    const cx = inner.x + inner.w / 2;
    lines.push({ x: outer.x, y: cy, w: inner.x - outer.x, h: 0, v: Math.round(inner.x - outer.x) });
    lines.push({ x: inner.x + inner.w, y: cy, w: outer.x + outer.w - inner.x - inner.w, h: 0, v: Math.round(outer.x + outer.w - inner.x - inner.w) });
    lines.push({ x: cx, y: outer.y, w: 0, h: inner.y - outer.y, v: Math.round(inner.y - outer.y) });
    lines.push({ x: cx, y: inner.y + inner.h, w: 0, h: outer.y + outer.h - inner.y - inner.h, v: Math.round(outer.y + outer.h - inner.y - inner.h) });
    return lines.filter((l) => l.v > 0);
  }
  const cy = a.y + a.h / 2;
  const cx = a.x + a.w / 2;
  if (b.x >= a.x + a.w) lines.push({ x: a.x + a.w, y: cy, w: b.x - a.x - a.w, h: 0, v: Math.round(b.x - a.x - a.w) });
  if (b.x + b.w <= a.x) lines.push({ x: b.x + b.w, y: cy, w: a.x - b.x - b.w, h: 0, v: Math.round(a.x - b.x - b.w) });
  if (b.y >= a.y + a.h) lines.push({ x: cx, y: a.y + a.h, w: 0, h: b.y - a.y - a.h, v: Math.round(b.y - a.y - a.h) });
  if (b.y + b.h <= a.y) lines.push({ x: cx, y: b.y + b.h, w: 0, h: a.y - b.y - b.h, v: Math.round(a.y - b.y - b.h) });
  return lines.filter((l) => l.v > 0);
}

export function Canvas() {
  const ref = useRef<HTMLDivElement>(null);
  const frames = useRef(new Map<string, HTMLDivElement>());
  const [view, setView] = useState<View>({ x: SIDE + 40, y: 80, s: 0.25 });
  const [workspace, setWorkspace] = useState<'design' | 'dev'>(() => (localStorage.getItem('design-board.workspace') === 'dev' ? 'dev' : 'design'));
  const dev = workspace === 'dev';
  const [mode, setMode] = useState<'select' | 'comment'>('select');
  const [comments, setComments] = useState<Comment[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openPin, setOpenPin] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [offline, setOffline] = useState(false);
  const [hover, setHover] = useState<Pick | null>(null);
  const [sel, setSel] = useState<Pick | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [alt, setAlt] = useState(false);
  const [space, setSpace] = useState(false);
  const [present, setPresent] = useState<number | null>(null);
  const [ui, setUi] = useState(true); // ⌘\ 隐藏两侧面板
  const [page, setPage] = useState(() => {
    const p = localStorage.getItem(PAGE_KEY);
    return p && pages.includes(p) ? p : pages[0];
  });
  const layout = layouts.get(page) ?? layouts.get(pages[0])!;
  const side = ui ? SIDE : 0;
  const panel = ui ? PANEL : 0;
  const [, tick] = useState(0);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const switchWorkspace = (next: 'design' | 'dev') => {
    setWorkspace(next);
    localStorage.setItem('design-board.workspace', next);
    if (next === 'dev') setEdit(null);
  };

  const say = (t: string, ms = 4000) => {
    setToast(t);
    if (ms) setTimeout(() => setToast((cur) => (cur === t ? '' : cur)), ms);
  };

  const fit = useCallback(
    (g = page, target?: HTMLElement | null) => {
      const el = ref.current;
      const l = layouts.get(g);
      if (!el || !l) return;
      // 有选中就适应选中的图层（画板或任意节点），最大 200%
      if (target?.isConnected) {
        const r = target.getBoundingClientRect();
        const c = el.getBoundingClientRect();
        const x = (r.left - c.left - view.x) / view.s;
        const y = (r.top - c.top - view.y) / view.s;
        const w = r.width / view.s;
        const h = r.height / view.s;
        const vw = el.clientWidth - side - panel;
        const s = Math.min((vw - 80) / w, (el.clientHeight - 140) / h, 2);
        setView({ s, x: side + (vw - w * s) / 2 - x * s, y: (el.clientHeight - h * s) / 2 - y * s });
        return;
      }
      // 按宽高一起适应并居中，最大 100%；画板标题在画板上方约 20 单位
      const vw = el.clientWidth - side - panel;
      const H = l.height + 20;
      const s = Math.min((vw - 80) / l.width, (el.clientHeight - 140) / H, 1);
      setView({ s, x: side + (vw - l.width * s) / 2, y: (el.clientHeight - H * s) / 2 + 20 * s });
    },
    [side, panel, page, view],
  );

  const goPage = (g: string) => {
    localStorage.setItem(PAGE_KEY, g);
    setPage(g);
    setSel(null);
    setHover(null);
    fit(g);
  };

  /** 跨项目打开组件库定义并定位到对应组件 */
  const openLibraryNode = (libId: string, compId: string) => {
    window.open(`/?p=${encodeURIComponent(libId)}&node=${encodeURIComponent(compId)}&nw=1`, '_blank');
  };

  /** 选中任意节点（组件库、跳到组件用）：先跳到它的画板，等挂载后再选 */
  const selectNode = (id: string) => {
    const sep = id.indexOf(':');
    if (sep > 0) {
      openLibraryNode(id.slice(0, sep), id.slice(sep + 1));
      return;
    }
    const board = boards.find((b) => nodeOf(b.id, id))?.id;
    if (!board) return;
    jump(board);
    setTimeout(() => {
      const el = frames.current.get(board)?.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (el) setSel({ board, el: el as HTMLElement });
    }, 80);
  };

  const jump = (id: string) => {
    const el = ref.current;
    const g = pageOf(id);
    if (g !== page) {
      localStorage.setItem(PAGE_KEY, g);
      setPage(g);
    }
    const p = layouts.get(g)?.pos.get(id);
    const b = boards.find((x) => x.id === id);
    if (!el || !p || !b) return;
    const H = hOf(b);
    const W = wOf(b);
    const vw = el.clientWidth - side - panel;
    const s = Math.min((vw - 80) / W, (el.clientHeight - 140) / H);
    setView({ s, x: side + (vw - W * s) / 2 - p.x * s, y: (el.clientHeight - H * s) / 2 - (p.y + 20) * s });
  };

  // Agent 通过 dboard 操作 app：改完跳到那块画板并提示是谁改的；dboard open 让 app 跳过去
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  useEffect(() => {
    const show = (h: { id: string; by: string; summary: string; boards: string[] }) => {
      if (sessionStorage.getItem('db.seen') === h.id) return;
      sessionStorage.setItem('db.seen', h.id);
      const b = h.boards.find((id) => boards.some((x) => x.id === id));
      if (b && h.by !== '你') jumpRef.current(b); // 自己在面板里改的不挪视图
      say(`${h.by}：${h.summary}`, 6000);
      dispatchEvent(new Event('db-history'));
    };
    // 改了画板登记会整页刷新，事件可能丢：刷新后看最近一条历史是不是刚发生的
    api('/__api/history').then((h) => Array.isArray(h) && h[0] && Date.now() - Date.parse(h[0].at) < 10000 && show(h[0]));
    const want = sessionStorage.getItem('db.jump');
    if (want) {
      sessionStorage.removeItem('db.jump');
      if (boards.some((x) => x.id === want)) setTimeout(() => jumpRef.current(want), 100);
    }
    const onChanged = async (d: { p: string; id?: string; by: string; summary: string; boards: string[] }) => {
      if (d.p !== project.id) {
        // 所属组绑定的组件库有更新：实时拉取最新组件并重绘当前画布
        const hitLib = libraries.find((l) => l.id === d.p);
        if (hitLib) {
          const design = await fetchDesign();
          await refresh(design, [], true);
          say(`组件库「${hitLib.name}」已实时同步：${d.summary}`, 4500);
        }
        return;
      }
      // 画板、页面增删或尺寸变了 → 整页刷新；否则只重画改到的画板，视图和选中都不动
      const design = await fetchDesign();
      if (shape(design) !== designShape) {
        sessionStorage.setItem('db.jump', d.boards[0] ?? '');
        return location.reload();
      }
      await refresh(design, d.boards.filter((id) => boards.some((b) => b.id === id)));
      show({ ...d, id: d.id ?? String(Date.now()) });
    };
    const onGroupsChanged = async () => {
      const design = await fetchDesign();
      await refresh(design, [], true);
    };
    const onFocus = (d: { p: string; board?: string; node?: string }) => {
      if (d.p !== project.id) {
        if (d.board) sessionStorage.setItem('db.jump', d.board);
        location.href = `/?p=${d.p}${d.node ? `&node=${encodeURIComponent(d.node)}` : ''}`;
      } else if (d.node) selectNode(d.node);
      else if (d.board) jumpRef.current(d.board);
    };
    return watch({
      event: (name, data) =>
        name === 'db:changed'
          ? onChanged(data as Parameters<typeof onChanged>[0])
          : name === 'db:groups'
            ? onGroupsChanged()
            : name === 'db:focus'
              ? onFocus(data as Parameters<typeof onFocus>[0])
              : undefined,
      online: (ok) => setOffline(!ok),
      restarted: async () => {
        const design = await fetchDesign();
        if (shape(design) !== designShape) return location.reload();
        await refresh(design);
        dispatchEvent(new Event('db-history'));
      },
    });
  }, []);

  useEffect(() => {
    const qNode = new URLSearchParams(location.search).get('node');
    if (qNode) {
      const u = new URL(location.href);
      u.searchParams.delete('node');
      history.replaceState(null, '', u.pathname + u.search);
      selectNode(qNode);
    } else {
      fit();
    }
    api('/__comments').then((r) => Array.isArray(r) && setComments(r));
  }, []); // 只在首次进入时适应；⌘\ 切换面板不重置视图

  // 画板重画后选中框要跟着重新量
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);

  // 滚轮平移，⌘/Ctrl + 滚轮（含触控板捏合）以光标为中心缩放；要非 passive 才能 preventDefault
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.cv-side, .cv-inspect, .present')) return;
      e.preventDefault();
      setView((v) => {
        if (!(e.ctrlKey || e.metaKey)) return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
        const s = Math.min(2, Math.max(0.05, v.s * Math.exp(-e.deltaY * 0.01)));
        const r = el.getBoundingClientRect();
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        return { s, x: cx - ((cx - v.x) * s) / v.s, y: cy - ((cy - v.y) * s) / v.s };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomTo = (s: number) => {
    const el = ref.current;
    if (!el) return;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    setView((v) => ({ s, x: cx - ((cx - v.x) * s) / v.s, y: cy - ((cy - v.y) * s) / v.s }));
  };

  const undo = async () => {
    const r = await api('/__undo', 'POST');
    say(r.error ?? `已撤销：${r.count} 次改动`);
  };

  const startPresent = () => setPresent(boards.findIndex((b) => b.id === (sel?.board ?? layout.list[0].id)));

  useEffect(() => {
    const typing = (e: KeyboardEvent) => ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName);
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAlt(true);
      if (present !== null || typing(e)) return;
      if (e.key === ' ') {
        e.preventDefault();
        setSpace(true);
      }
      // 单字母快捷键：按着 ⌘ / ⌃ / ⌥ 时不算（⌘C 是复制，不是批注）
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.shiftKey && e.key.toLowerCase() === 'd') {
          e.preventDefault();
          switchWorkspace(dev ? 'design' : 'dev');
          return;
        }
        if (e.key === 'c') setMode((m) => (m === 'comment' ? 'select' : 'comment'));
        if (e.key === 'v') setMode('select');
        if (e.key === 'p') startPresent();
      }
      if (e.key === 'Escape') {
        setMode('select');
        setDraft(null);
        setSel(null);
        setOpenPin(null);
      }
      if (e.key === 'z' && (e.metaKey || e.ctrlKey)) {
        if (dev) return;
        e.preventDefault();
        undo();
      }
      if (e.key === '\\' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setUi((u) => !u);
      }
      if (e.key === '0' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        zoomTo(1);
      }
      if (e.key === '!' || (e.key === '1' && e.shiftKey)) fit(page, sel?.el);
      // ⌥↑ / ⌥↓ 切换页面
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const i = pages.indexOf(page) + (e.key === 'ArrowUp' ? -1 : 1);
        if (pages[i]) goPage(pages[i]);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAlt(false);
      if (e.key === ' ') setSpace(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  });

  // 空白处拖动、按住空格拖动、中键拖动 → 平移
  const onDown = (e: RPointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('.cv-ui, .pin, .pin-pop, .present')) return;
    if (!space && e.button !== 1 && t.closest('.cv-frame')) return;
    drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (!t.closest('.cv-frame')) setSel(null);
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (d) setView((v) => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y }));
  };
  const onUp = () => {
    drag.current = null;
  };

  const pickFrom = (board: string, e: React.MouseEvent): Pick | null => {
    const t = e.target as HTMLElement;
    if (t.closest('.pin, .cv-ov')) return null;
    const el = t.closest<HTMLElement>('[data-id]');
    return el ? { board, el } : null;
  };

  const onFrameClick = (board: string, e: React.MouseEvent) => {
    if (space) return;
    if (mode === 'comment') {
      if ((e.target as HTMLElement).closest('.pin')) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const host = ref.current?.getBoundingClientRect();
      setOpenPin(null);
      setDraft({ board, x: Math.round((e.clientX - r.left) / view.s), y: Math.round((e.clientY - r.top) / view.s), sx: e.clientX - (host?.left ?? 0), sy: e.clientY - (host?.top ?? 0) });
      return;
    }
    setSel(pickFrom(board, e));
  };

  /** 改动都走操作脚本：和 Agent 用的是同一个入口，进历史、可撤销 */
  const ops = async (code: string, summary: string) => {
    const r = await api('/__api/design', 'POST', { p: project.id, by: '你', summary, code, validate: false });
    if (r.error) say(`没改成：${r.error}${r.details ? ` · ${r.details[0]}` : ''}`, 6000);
    return r;
  };
  const idOf = (el: Element) => (el as HTMLElement).dataset.id ?? '';
  const setProps = (id: string, props: Record<string, unknown>) => {
    const name = nodeOf(sel?.board ?? '', id)?.name ?? id;
    return ops(`U(${JSON.stringify(id)}, ${JSON.stringify(props)})`, `${name}：${Object.keys(props).map((k) => PROP[k] ?? k).join('、')}`);
  };

  const detachCodeNode = async () => {
    if (!sel) return;
    const f = frames.current.get(sel.board);
    const id = idOf(sel.el);
    const cur = nodeOf(sel.board, id);
    if (!f || !cur) return;
    const detached = detachDomToPenNode(sel.el, f, {
      name: cur.name ?? String(cur.component ?? '已脱离组件'),
      detachedFrom: String(cur.ref ?? cur.component ?? ''),
    });
    await ops(`R(${JSON.stringify(id)}, ${JSON.stringify(detached)})`, `L3 脱离代码组件：${cur.name ?? id}`);
  };

  const startEdit = (p: Pick | null) => {
    if (!p) return;
    const n = nodeOf(p.board, idOf(p.el));
    if (n?.type !== 'text') return say('双击文字图层改字');
    setSel(p);
    setEdit({ ...p, old: String(n.content ?? '') });
  };

  const saveEdit = async (next: string) => {
    const e = edit;
    setEdit(null);
    if (!e || next === e.old) return;
    const r = await ops(`U(${JSON.stringify(idOf(e.el))}, { content: ${JSON.stringify(next)} })`, `改字：${e.old.slice(0, 20)} → ${next.slice(0, 20)}`);
    if (r.error) setEdit({ ...e, draft: next }); // 没存上：输入框重新打开，字还在
  };

  // 图层拖拽：移动节点（同 Pen 的 M）
  const moveLayer = async (a: Element, b: Element, where: Where) => {
    const parent = where === 'inside' ? b : b.parentElement?.closest('[data-id]');
    if (!parent) return;
    const sibs = [...parent.children].filter((c) => (c as HTMLElement).dataset.id && c !== a);
    const at = where === 'inside' ? sibs.length : sibs.indexOf(b) + (where === 'after' ? 1 : 0);
    await ops(`M(${JSON.stringify(idOf(a))}, ${JSON.stringify(idOf(parent))}, ${at})`, '调整图层');
  };

  const saveDraft = async (text: string) => {
    if (!draft || !text.trim()) return setDraft(null);
    const r = await api('/__comments', 'POST', { board: draft.board, x: draft.x, y: draft.y, text: text.trim() });
    if (r.error) return say(`批注没保存：${r.error}`, 6000);
    setComments(r);
    setDraft(null);
  };
  const resolve = async (id: string) => {
    const r = await api('/__comments', 'DELETE', { id });
    if (r.error) return say(r.error, 6000);
    setComments(r);
    setOpenPin(null);
  };

  const doExport = async (ids: string[], dir: string, format: 'png' | 'pdf') => {
    say(`正在导出 ${ids.length} 块 ${format.toUpperCase()}…`, 0);
    const r = await api('/__export', 'POST', { ids, dir, format, theme: themeText(), scale: Number(settings.scale), heights: Object.fromEntries(boards.map((b) => [b.id, hOf(b)])), widths: Object.fromEntries(boards.map((b) => [b.id, wOf(b)])) });
    say(r.error ? `导出失败：${r.error}` : `已导出 ${r.count} 块 → ${r.path}`, 6000);
  };

  const numbered = new Map(comments.map((c, i) => [c.id, i + 1]));
  // 画板重画后元素换了一批：按 data-id 找回来
  const live = (p: Pick | null): Pick | null => {
    if (!p || p.el.isConnected) return p;
    const el = frames.current.get(p.board)?.querySelector<HTMLElement>(`[data-id="${idOf(p.el)}"]`);
    return el ? { board: p.board, el } : null;
  };
  if (sel && !sel.el.isConnected) {
    const s2 = live(sel);
    if (s2) sel.el = s2.el;
  }
  const boxIn = (p: Pick | null) => {
    const f = p && frames.current.get(p.board);
    return p && f && p.el.isConnected ? boxOf(p.el, f, view.s) : null;
  };
  const selBox = boxIn(sel);
  const hovBox = hover?.el !== sel?.el ? boxIn(hover) : null;
  const k = 1 / view.s;

  return (
    <div
      ref={ref}
      className={`cv ${dev ? 'cv-dev' : ''} ${mode === 'comment' ? 'cv-comment' : ''} ${space ? 'cv-space' : ''} ${drag.current ? 'cv-drag' : ''}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
    >
      <div className="cv-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}>
        {layout.list.map((b) => {
          const p = layout.pos.get(b.id);
          if (!p) return null;
          return (
            <div key={b.id} className="cv-board" style={{ left: p.x, top: p.y, width: wOf(b) }}>
              <a className="cv-title" href={`?p=${project.id}&board=${b.id}&theme=${encodeURIComponent(themeText())}`} target="_blank" rel="noreferrer">
                {b.title}
                <span className="cv-id">{b.id}</span>
              </a>
              <div
                className="cv-frame"
                ref={(el) => {
                  if (el) frames.current.set(b.id, el);
                }}
                onClick={(e) => onFrameClick(b.id, e)}
                onDoubleClick={(e) => !dev && mode === 'select' && startEdit(pickFrom(b.id, e))}
                onPointerMove={(e) => mode === 'select' && !space && setHover(pickFrom(b.id, e))}
                onPointerLeave={() => setHover(null)}
              >
                <b.Board />
                {hovBox && hover?.board === b.id && (
                  <div className="cv-ov hov" style={{ left: hovBox.x, top: hovBox.y, width: hovBox.w, height: hovBox.h, outlineWidth: k, outlineOffset: -0.5 * k }} />
                )}
                {selBox && sel?.board === b.id && (
                  <div className="cv-ov sel" style={{ left: selBox.x, top: selBox.y, width: selBox.w, height: selBox.h, outlineWidth: 1.5 * k, outlineOffset: -0.75 * k }}>
                    <span className="cv-size" style={{ top: `calc(100% + ${4 * k}px)`, transform: `translateX(-50%) scale(${k})` }}>
                      {Math.round(selBox.w)} × {Math.round(selBox.h)}
                    </span>
                  </div>
                )}
                {(alt || dev) &&
                  selBox &&
                  hovBox &&
                  hover?.board === b.id &&
                  sel?.board === b.id &&
                  measure(selBox, hovBox).map((l) => (
                    <div key={`${l.x}-${l.y}-${l.w}-${l.h}`} className="cv-ov meas" style={{ left: l.x, top: l.y, width: l.w || k, height: l.h || k }}>
                      <span className="cv-meas" style={{ transform: `translate(-50%, -50%) scale(${k})` }}>
                        {l.v}
                      </span>
                    </div>
                  ))}
                {comments
                  .filter((c) => c.board === b.id)
                  .map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      className={`pin ${openPin === c.id ? 'on' : ''}`}
                      style={{ left: c.x, top: c.y, transform: `scale(${k})` }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenPin(openPin === c.id ? null : c.id);
                      }}
                    >
                      {numbered.get(c.id)}
                    </button>
                  ))}
              </div>
            </div>
          );
        })}
      </div>

      {openPin &&
        (() => {
          const c = comments.find((x) => x.id === openPin);
          const p = c && layout.pos.get(c.board);
          if (!c || !p) return null;
          return (
            <div className="pin-pop cv-ui" style={{ left: view.x + (p.x + c.x) * view.s + 20, top: view.y + (p.y + 44 + c.y) * view.s }}>
              <div className="faint" style={{ fontSize: 11 }}>
                #{numbered.get(c.id)} · {new Date(c.at).toLocaleString('zh-CN', { hour12: false })}
              </div>
              <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0 10px' }}>{c.text}</div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn sm" onClick={() => setOpenPin(null)}>
                  关闭
                </button>
                <button type="button" className="btn sm primary" onClick={() => resolve(c.id)}>
                  解决
                </button>
              </div>
            </div>
          );
        })()}

      {draft && <NoteBox at={{ left: draft.sx + 12, top: draft.sy + 12 }} onSave={saveDraft} onCancel={() => setDraft(null)} />}
      {edit && <EditBox edit={edit} view={view} host={ref.current} onSave={saveEdit} onCancel={() => setEdit(null)} />}

      {ui && <Sidebar
        onSelectNode={selectNode}
        page={page}
        onPage={goPage}
        comments={comments}
        current={sel?.board}
        onJump={jump}
        frameOf={(id) => {
          const f = frames.current.get(id);
          return f?.isConnected ? f : undefined; // 别的页面的画板没挂载
        }}
        selEl={sel?.el}
        readOnly={dev}
        onPick={(board, el) => setSel({ board, el })}
        onHover={(board, el) => setHover(el ? { board, el } : null)}
        onMove={moveLayer}
        onOpenComment={(c) => {
          jump(c.board);
          setOpenPin(c.id);
        }}
      />}
      {!ui ? null : dev ? (
        sel && selBox ? (
          <DevInspect board={sel.board} id={idOf(sel.el)} box={{ w: Math.round(selBox.w), h: Math.round(selBox.h) }} onGoto={selectNode} />
        ) : (
          <DevEmpty />
        )
      ) : sel && selBox ? (
        <Inspect board={sel.board} id={idOf(sel.el)} box={{ w: Math.round(selBox.w), h: Math.round(selBox.h) }} onSet={setProps} onEdit={() => startEdit(sel)} onGoto={selectNode} onOps={ops} onDetachCode={detachCodeNode} />
      ) : (
        <aside className="cv-inspect cv-ui">
          <div className="cv-empty">
            <span className="cv-empty-ic">
              <Icon name="select" size={20} />
            </span>
            <b>未选中元素</b>
            <span>点选画板里的图层，在这里改尺寸、布局、颜色和文字</span>
            <span>双击文字直接改 · 按住 Alt 看间距 · ⇧D 切 Dev 模式</span>
          </div>
        </aside>
      )}

      {/* 工具栏只在画布区域里居中，窄了先藏文字只留图标，不会盖到两侧面板 */}
      <div className="cv-bar-wrap" style={{ left: side, right: panel }}>
      <div className="cv-bar cv-ui">
        <button type="button" className={`cv-tool ${mode === 'select' ? 'on' : ''}`} onClick={() => setMode('select')} title="选择（V）">
          <Icon name="select" /> <span className="cv-label">选择</span>
        </button>
        <button type="button" className={`cv-tool ${mode === 'comment' ? 'on' : ''}`} onClick={() => setMode('comment')} title="批注（C）">
          <Icon name="comment" /> <span className="cv-label">批注</span> <span className="faint">{comments.length || ''}</span>
        </button>
        <button type="button" className="cv-tool" onClick={startPresent} title="演示（P）">
          <Icon name="play" /> <span className="cv-label">演示</span>
        </button>
        <span className="cv-sep" />
        <button type="button" className="cv-tool" onClick={() => zoomTo(view.s / 1.25)} title="缩小">
          <Icon name="minus" />
        </button>
        <button type="button" className="cv-tool mono" style={{ width: 56 }} onClick={() => zoomTo(1)} title="100%（⌘0）">
          {Math.round(view.s * 100)}%
        </button>
        <button type="button" className="cv-tool" onClick={() => zoomTo(view.s * 1.25)} title="放大">
          <Icon name="plus" />
        </button>
        <button type="button" className="cv-tool" onClick={() => fit(page, sel?.el)} title="适应选中或整页（⇧1）">
          <Icon name="fit" /> <span className="cv-label">适应</span>
        </button>
        <span className="cv-sep" />
        {Object.keys(themes).length > 0 && <ThemeMenu />}
        <ExportMenu page={page} onExport={doExport} />
        <span className="cv-sep" />
        <div className="cv-mode-switch" role="group" aria-label="切换 Design / Dev 模式">
          <button type="button" className={!dev ? 'on' : ''} onClick={() => switchWorkspace('design')} title="Design 模式（编辑属性与布局 · ⇧D）">
            <Icon name="pen" size={14} /> <span className="cv-label">Design</span>
          </button>
          <button type="button" className={dev ? 'on dev' : ''} onClick={() => switchWorkspace('dev')} title="Dev 模式（只读检查、CSS/Tailwind、自动测距 · ⇧D）">
            <Icon name="code" size={14} /> <span className="cv-label">Dev</span>
          </button>
        </div>
      </div>
      </div>

      <Settings project={project.name} page={page} board={boards.find((b) => b.id === sel?.board)?.title} />
      {mode === 'comment' && <div className="cv-hint cv-ui">点画板任意位置留批注 · V 退出</div>}
      {offline ? <div className="cv-toast cv-ui" style={{ background: '#d03a3a' }}>和 Design Board 服务断开了，正在重连…现在的改动存不上</div> : toast && <div className="cv-toast cv-ui">{toast}</div>}
      {present !== null && <Present start={present} onClose={() => setPresent(null)} />}
    </div>
  );
}

function NoteBox({ at, onSave, onCancel }: { at: { left: number; top: number }; onSave: (t: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  // autoFocus 会让 overflow:hidden 的画布容器跟着滚动，所以手动 preventScroll
  const focus = useCallback((el: HTMLTextAreaElement | null) => el?.focus({ preventScroll: true }), []);
  return (
    <div className="pin-pop cv-ui" style={at}>
      <textarea
        ref={focus}
        value={text}
        placeholder="写批注，⌘Enter 保存"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSave(text);
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        <button type="button" className="btn sm" onClick={onCancel}>
          取消
        </button>
        <button type="button" className="btn sm primary" onClick={() => onSave(text)}>
          保存
        </button>
      </div>
    </div>
  );
}

/** 原地改字：盖在元素上的输入框，字号和位置随画布缩放平移实时贴合；Enter 保存，Esc 取消 */
function EditBox({ edit, view, host, onSave, onCancel }: { edit: Edit; view: View; host: HTMLElement | null; onSave: (t: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(edit.draft ?? edit.old);
  const done = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focus = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    el?.focus({ preventScroll: true });
    el?.select();
  }, []);
  const cs = getComputedStyle(edit.el);
  const syncPos = useCallback(() => {
    const inp = inputRef.current;
    if (!inp || !edit.el.isConnected) return;
    const r = edit.el.getBoundingClientRect();
    const h = host?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const s = r.height / (edit.el.offsetHeight || r.height) || view.s;
    inp.style.left = `${r.left - h.left - 4}px`;
    inp.style.top = `${r.top - h.top - 4}px`;
    inp.style.width = `${Math.max(r.width + 40, 160)}px`;
    inp.style.height = `${Math.max(r.height + 8, 28)}px`;
    inp.style.fontSize = `${Math.max(Number.parseFloat(cs.fontSize) * s, 12)}px`;
  }, [edit.el, host, cs.fontSize, view.s]);
  useLayoutEffect(() => {
    syncPos();
  }, [syncPos, view.x, view.y, view.s]);
  const r = edit.el.getBoundingClientRect();
  const h = host?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const s = r.height / (edit.el.offsetHeight || r.height) || view.s;
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    save ? onSave(text) : onCancel();
  };
  return (
    <input
      ref={focus}
      className="cv-edit cv-ui"
      value={text}
      style={{
        left: r.left - h.left - 4,
        top: r.top - h.top - 4,
        width: Math.max(r.width + 40, 160),
        height: Math.max(r.height + 8, 28),
        fontSize: Math.max(Number.parseFloat(cs.fontSize) * s, 12),
        fontWeight: cs.fontWeight,
        color: cs.color,
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

// 风格切换：每个维度一组分段按钮，切了所有画板按这套风格重画（画板里写死 theme 的部分不变）
const AXIS: Record<string, string> = { mode: '明暗', accent: '强调色', brand: '品牌', density: '密度' };
function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState(theme);
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className={`cv-tool ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title="切换风格">
        <Icon name="palette" /> <span className="cv-label">风格</span> <Icon name="down" size={12} />
      </button>
      {open && (
        <div className="pop" style={{ bottom: 'calc(100% + 8px)', right: 0, width: 300, padding: '10px 12px' }}>
          {Object.entries(themes).map(([axis, values]) => (
            <div key={axis} style={{ marginBottom: 6 }}>
              <div className="faint" style={{ fontSize: 11, margin: '2px 0 6px' }}>{AXIS[axis] ?? axis}</div>
              <div className="cv-seg" style={{ flexWrap: 'wrap' }}>
                {values.map((v) => (
                  <button
                    type="button"
                    key={v}
                    className={t[axis] === v ? 'on' : ''}
                    onClick={() => {
                      const next = { ...t, [axis]: v };
                      setT(next);
                      setTheme(next);
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="pop-foot">只改这台电脑上的预览；画板里写死 theme 的部分不跟着变</div>
        </div>
      )}
    </div>
  );
}

// 自定义浮层菜单（不用原生 select）
function ExportMenu({ page, onExport }: { page: string; onExport: (ids: string[], dir: string, format: 'png' | 'pdf') => void }) {
  const [open, setOpen] = useState(false);
  const ids = (g: string) => boards.filter((b) => b.group === g).map((b) => b.id);
  const dir = (g: string) => g.replace(/[\s·/]+/g, '-');
  const items: [string, string[], string][] = [[`当前页面 · ${page}`, ids(page), dir(page)], ['全部页面', boards.map((b) => b.id), 'all']];
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className="cv-tool" onClick={() => setOpen(!open)}>
        <Icon name="download" /> <span className="cv-label">导出</span> <Icon name="down" size={12} />
      </button>
      {open && (
        <div className="pop" style={{ bottom: 'calc(100% + 8px)', right: 0, width: 300, padding: 6 }}>
          {items.map(([label, ids, dir]) => (
            <div key={dir} className="opt" style={{ padding: '6px 8px' }}>
              <span className="grow">
                {label} <span className="faint">{ids.length}</span>
              </span>
              {(['png', 'pdf'] as const).map((f) => (
                <button
                  type="button"
                  key={f}
                  className="btn sm"
                  onClick={() => {
                    setOpen(false);
                    onExport(ids, dir, f);
                  }}
                >
                  {f.toUpperCase()}
                </button>
              ))}
            </div>
          ))}
          <div className="pop-foot">PNG 一块一张，PDF 一块一页，都按当前风格导出。存到「下载 / Design Board」</div>
        </div>
      )}
    </div>
  );
}
