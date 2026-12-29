// 把 Pen 式节点树渲染成 DOM 画板；布局语义按 Pen 的 flex 模型映射到 CSS flex
// 同时支持 type: "code" 真实代码组件节点（L1 Runtime 渲染 + L2 styleOverrides + 无 Runtime 时自动回退视觉层）
import type { LibraryRuntimeConfig } from './db';
import { normalizeStyleOverrides, renderLiveCodeElement } from './runtime-loader';

type Fill = string | { type: string; [k: string]: unknown };
export type PenNode = {
  id: string;
  type: string;
  name?: string;
  children?: PenNode[];
  x?: number;
  y?: number;
  width?: number | string;
  height?: number | string;
  [k: string]: unknown;
};
type Theme = Record<string, string>;
type VarDef = { type: string; value: unknown };

export type PenDoc = { page: PenNode; vars: Record<string, VarDef> };
export type { Theme };

// ───────── 渲染 ─────────

const px = (v: number) => `${v}px`;
const box = (v: unknown) => (Array.isArray(v) ? (v.length === 2 ? `${v[0]}px ${v[1]}px` : v.map((x) => `${x}px`).join(' ')) : typeof v === 'number' ? px(v) : '');
const ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', space_between: 'space-between', space_around: 'space-around', stretch: 'stretch' };
const FONT: Record<string, string> = {
  Inter: "Inter, -apple-system, 'PingFang SC', sans-serif",
  'JetBrains Mono': "'JetBrains Mono', ui-monospace, Menlo, 'PingFang SC', monospace",
};

export type CodeRenderCtx = {
  boardHost?: HTMLElement;
  runtimes: Map<string, LibraryRuntimeConfig>;
  resolveFallback?: (ref: string) => PenNode | null;
  onRuntimeReady?: () => void;
};

type Ctx = { doc: PenDoc; theme: Theme; images: Record<string, string>; code?: CodeRenderCtx };

export function resolveColor(c: unknown, vars: PenDoc['vars'], theme: Theme): string {
  return color(c, { doc: { page: { id: 'page', type: 'page' }, vars }, theme, images: {} });
}

function color(c: unknown, ctx: Ctx): string {
  if (typeof c !== 'string') return 'transparent';
  if (c.includes('gradient(')) return c;
  if (!c.startsWith('$')) return c;
  const v = ctx.doc.vars[c.slice(1)];
  if (!v) return 'transparent';
  if (!Array.isArray(v.value)) return String(v.value);
  const list = v.value as { value: string; theme?: Theme }[];
  const hit = list.find((x) => Object.entries(x.theme ?? {}).every(([k, t]) => ctx.theme[k] === t)) ?? list[0];
  return hit?.value ?? 'transparent';
}

function layer(f: Fill, ctx: Ctx): { bg?: string; color?: string } {
  if (typeof f === 'string') return { color: color(f, ctx) };
  if (f.type === 'color') return { color: color(f.color, ctx) };
  if (f.type === 'gradient') {
    const stops = (f.colors as { color: string; position: number }[]).map((s) => `${color(s.color, ctx)} ${s.position * 100}%`).join(', ');
    return { bg: f.gradientType === 'radial' ? `radial-gradient(circle, ${stops})` : `linear-gradient(${Number(f.rotation ?? 0)}deg, ${stops})` };
  }
  if (f.type === 'image') {
    const raw = String(f.url).replace(/^\.\//, '');
    const url = /^(\/|https?:|data:)/.test(raw) ? raw : (ctx.images[raw] ?? raw);
    return { bg: `url("${url}") center / ${f.mode === 'cover' ? 'cover' : 'contain'} no-repeat` };
  }
  return {};
}

/** 背景：数组按 Pen 的顺序（后面的在上） */
function background(fill: unknown, ctx: Ctx) {
  if (fill == null) return '';
  const list = (Array.isArray(fill) ? fill : [fill]) as Fill[];
  return list
    .map((f) => layer(f, ctx))
    .reverse()
    .map((l) => l.bg ?? (l.color?.includes('gradient(') ? l.color : `linear-gradient(${l.color}, ${l.color})`))
    .join(', ');
}

function shadows(effect: unknown, ctx: Ctx) {
  if (!effect) return '';
  const list = (Array.isArray(effect) ? effect : [effect]) as { type: string; offset?: { x: number; y: number }; blur?: number; spread?: number; color?: string; inner?: boolean }[];
  return list
    .filter((e) => e.type === 'shadow')
    .map((e) => `${e.inner ? 'inset ' : ''}${e.offset?.x ?? 0}px ${e.offset?.y ?? 0}px ${e.blur ?? 0}px ${e.spread ?? 0}px ${color(e.color, ctx)}`)
    .join(', ');
}

/** 子节点在父布局里的尺寸 */
function size(s: CSSStyleDeclaration, n: PenNode, dir: string) {
  const main = dir === 'vertical' ? 'height' : 'width';
  for (const k of ['width', 'height'] as const) {
    const v = n[k];
    if (typeof v === 'number') s[k] = px(v);
    else if (typeof v === 'string' && v.startsWith('fill_container')) {
      if (dir === 'none') s[k] = '100%';
      else if (k === main) {
        s.flex = '1 1 0';
        s[k === 'width' ? 'minWidth' : 'minHeight'] = '0';
      } else s.alignSelf = 'stretch';
    }
  }
  if (typeof n[main] === 'number' || n[main] == null || n[main] === 'fit_content') s.flexShrink = '0';
}

function applyInlineStyleOverrides(el: HTMLElement, overrides: unknown) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return;
  const norm = normalizeStyleOverrides(overrides as Record<string, unknown>);
  for (const [k, v] of Object.entries(norm)) {
    if (v === undefined || v === null || v === '') continue;
    const cssVal = typeof v === 'number' && !['opacity', 'fontWeight', 'lineHeight', 'zIndex'].includes(k) ? `${v}px` : String(v);
    (el.style as unknown as Record<string, string>)[k] = cssVal;
  }
}

function build(n: PenNode, parentDir: string, ctx0: Ctx): HTMLElement | SVGElement {
  const ctx = n.theme ? { ...ctx0, theme: { ...ctx0.theme, ...(n.theme as Theme) } } : ctx0;
  if (n.type === 'code') {
    const host = document.createElement('div');
    host.className = 'pen-code-host';
    host.dataset.layer = n.name ?? String(n.component ?? n.ref ?? 'Component');
    host.dataset.id = n.id;
    host.dataset.type = 'code';
    host.dataset.codeHost = '1';
    if (n.ref) host.dataset.ref = String(n.ref);
    host.style.boxSizing = 'border-box';
    host.style.position = 'relative';
    host.style.display = 'inline-flex';
    host.style.alignItems = 'center';
    place(host.style, n, parentDir);

    const refStr = typeof n.ref === 'string' ? n.ref : '';
    const libId = typeof n.lib === 'string' ? n.lib : refStr.includes(':') ? refStr.split(':')[0] : '';
    const runtime = libId ? ctx.code?.runtimes.get(libId) : undefined;
    const overrides = (n.styleOverrides as Record<string, unknown> | undefined) ?? undefined;
    const compName = typeof n.component === 'string' && n.component ? n.component : refStr.split(':').pop() || 'Component';
    const props = (n.props && typeof n.props === 'object' && !Array.isArray(n.props) ? (n.props as Record<string, unknown>) : {});
    const childrenText = typeof n.childrenText === 'string' ? n.childrenText : undefined;

    if (runtime) {
      const mountedSync = renderLiveCodeElement({
        boardHost: ctx.code?.boardHost,
        container: host,
        libId,
        runtime,
        componentName: compName,
        props,
        childrenText,
        styleOverrides: overrides,
        themeMode: ctx.theme.mode ?? 'light',
        onLoaded: ctx.code?.onRuntimeReady,
      });
      if (!mountedSync) {
        host.innerHTML = `<div style="padding:6px 12px;border-radius:6px;border:1px dashed #c4b5fd;background:#f6f5ff;color:#6d28d9;font-size:12px">加载 &lt;${compName} /&gt;…</div>`;
      }
      return host;
    }

    // 未配置 Runtime Bundle 时，优雅回退到对应的视觉组件并叠加 L2 样式覆写
    const fb = refStr ? ctx.code?.resolveFallback?.(refStr) : null;
    if (fb) {
      const cloned = build({ ...fb, id: `${n.id}__fb`, x: undefined, y: undefined, layoutPosition: undefined }, 'horizontal', ctx);
      if (cloned instanceof HTMLElement) {
        if (childrenText !== undefined) {
          const t = cloned.querySelector('[data-type="text"]');
          if (t) t.textContent = childrenText;
        }
        applyInlineStyleOverrides(cloned, overrides);
      }
      host.appendChild(cloned);
      return host;
    }

    const chip = document.createElement('div');
    chip.style.cssText = 'padding:6px 12px;border-radius:6px;border:1px solid #c4b5fd;background:#f6f5ff;color:#6d28d9;font:500 12px/1.4 ui-monospace,Menlo,monospace';
    chip.textContent = `<${compName}${childrenText ? `>${childrenText}</${compName}>` : ' />'}`;
    applyInlineStyleOverrides(chip, overrides);
    host.appendChild(chip);
    return host;
  }
  if (n.type === 'path') {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    const vb = (n.viewBox as number[]) ?? [0, 0, 24, 24];
    svg.setAttribute('viewBox', vb.join(' '));
    svg.setAttribute('width', String(n.width ?? 16));
    svg.setAttribute('height', String(n.height ?? 16));
    svg.style.flexShrink = '0';
    svg.style.display = 'block';
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', String(n.geometry ?? ''));
    p.setAttribute('fill', layer(n.fill as Fill, ctx).color ?? 'currentColor');
    if (n.stroke) {
      p.setAttribute('stroke', color(n.stroke, ctx));
      p.setAttribute('stroke-width', String(n.strokeWidth ?? 1));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('vector-effect', 'non-scaling-stroke');
    }
    svg.appendChild(p);
    place(svg.style, n, parentDir);
    svg.dataset.layer = n.name ?? '';
    svg.dataset.id = n.id;
    svg.dataset.type = 'path';
    return svg;
  }
  if (n.type === 'svg') {
    const w = document.createElement('span');
    w.innerHTML = String(n.content ?? '');
    const svg = (w.firstElementChild ?? document.createElementNS('http://www.w3.org/2000/svg', 'svg')) as SVGElement;
    svg.setAttribute('width', String(n.width ?? 16));
    svg.setAttribute('height', String(n.height ?? 16));
    svg.style.cssText = `display:block;flex-shrink:0;color:${color(n.fill, ctx)}`;
    svg.dataset.layer = n.name ?? '';
    svg.dataset.id = n.id;
    svg.dataset.type = 'svg';
    if (n.opacity != null) svg.style.opacity = String(n.opacity);
    if (n.rotation) svg.style.transform = `rotate(${n.rotation}deg)`;
    place(svg.style, n, parentDir);
    return svg;
  }
  const el = document.createElement(n.type === 'text' ? 'span' : 'div');
  const s = el.style;
  el.dataset.layer = n.name ?? '';
  el.dataset.id = n.id;
  if (n.ref) el.dataset.ref = String(n.ref); // 组件实例
  if (n.reusable) el.dataset.comp = '';
  el.dataset.type = n.type === 'frame' ? `frame:${n.layout ?? 'horizontal'}` : n.type;
  s.boxSizing = 'border-box';
  s.position = 'relative';
  if (n.type === 'text') {
    s.display = 'block';
    const ff = String(color(n.fontFamily, ctx));
    s.fontFamily = FONT[ff] ?? (ff.includes(',') ? ff : n.fontFamily ? `"${ff}", -apple-system, 'PingFang SC', sans-serif` : FONT.Inter);
    s.fontSize = px(Number(n.fontSize ?? 13));
    s.fontWeight = String(n.fontWeight ?? '400');
    s.color = layer((n.fill as Fill) ?? '$text', ctx).color ?? '';
    s.lineHeight = n.lineHeight ? String(n.lineHeight) : '1.25';
    if (n.letterSpacing) s.letterSpacing = px(Number(n.letterSpacing));
    if (n.textAlign) s.textAlign = String(n.textAlign);
    if (n.underline) s.textDecoration = 'underline';
    if (n.italic) s.fontStyle = 'italic';
    if (n.ellipsis) Object.assign(s, { overflow: 'hidden', textOverflow: 'ellipsis' });
    s.whiteSpace = n.textGrowth === 'fixed-width' || n.textGrowth === 'fixed-width-height' ? 'pre-wrap' : 'pre';
    el.textContent = String(n.content ?? '');
  } else {
    const dir = n.type === 'frame' ? String(n.layout ?? 'horizontal') : 'none';
    if (dir !== 'none') {
      s.display = 'flex';
      s.flexDirection = dir === 'vertical' ? 'column' : 'row';
      s.alignItems = ALIGN[String(n.alignItems ?? 'start')] ?? 'flex-start';
      s.justifyContent = ALIGN[String(n.justifyContent ?? 'start')] ?? 'flex-start';
      if (n.gap) s.gap = px(Number(n.gap));
    }
    if (n.padding != null) s.padding = box(n.padding);
    const r = n.type === 'ellipse' ? '50%' : box(n.cornerRadius);
    if (r) s.borderRadius = r;
    const bg = background(n.fill, ctx);
    if (bg) s.background = bg;
    const sh = shadows(n.effect, ctx);
    if (sh) s.boxShadow = sh;
    if (n.clip) s.overflow = 'hidden';
    for (const c of n.children ?? []) if (c.enabled !== false) el.appendChild(build(c, dir, ctx));
    // 描边画在最上层、不占布局（和 Pen 一致）
    if (n.stroke && n.strokeWidth) {
      const o = document.createElement('i');
      o.className = 'pen-stroke';
      const w = n.strokeWidth as number | Record<string, number>;
      o.style.cssText = `position:absolute;inset:0;pointer-events:none;border-radius:inherit;border:0 ${n.strokeStyle ?? 'solid'} ${color(n.stroke, ctx)}`;
      if (typeof w === 'number') o.style.borderWidth = px(w);
      else for (const k of ['top', 'right', 'bottom', 'left']) if (w[k]) o.style.setProperty(`border-${k}-width`, px(w[k]));
      el.appendChild(o);
    }
  }
  if (n.opacity != null) s.opacity = String(n.opacity);
  if (n.rotation) s.transform = `rotate(${n.rotation}deg)`;
  if (n.styleOverrides) applyInlineStyleOverrides(el, n.styleOverrides);
  place(s, n, parentDir);
  return el;
}

function place(s: CSSStyleDeclaration, n: PenNode, parentDir: string) {
  if (parentDir === 'none' || n.layoutPosition === 'absolute') {
    s.position = 'absolute';
    s.left = px(n.x ?? 0);
    s.top = px(n.y ?? 0);
    for (const k of ['width', 'height'] as const) {
      const v = n[k];
      if (typeof v === 'number') s[k] = px(v);
      else if (typeof v === 'string' && v.startsWith('fill_container')) s[k] = '100%';
    }
  } else size(s, n, parentDir);
}

/** 渲染一个顶层画板；位置归零，由画布摆放 */
export function renderBoard(n: PenNode, doc: PenDoc, images: Record<string, string>, theme: Theme = {}, code?: CodeRenderCtx) {
  const el = build({ ...n, x: 0, y: 0 }, 'none', { doc, theme, images, code }) as HTMLElement;
  el.style.position = 'relative';
  el.style.left = el.style.top = '';
  return el;
}
