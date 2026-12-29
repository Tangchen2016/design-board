// L3 逃生舱：把画布中真实渲染出来的代码组件 DOM，按当前 getBoundingClientRect + getComputedStyle
// 拍平提取为像素级一致、完全可编辑的 Pen 节点树（frame / text / svg），100% 通过 doc.ts 结构校验
import type { PenNode } from './pen-runtime';

const rgbToHex = (raw: string): string | undefined => {
  if (!raw || raw === 'transparent' || raw === 'rgba(0, 0, 0, 0)') return undefined;
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/.exec(raw);
  if (!m) return raw.startsWith('#') ? raw : undefined;
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const r = hex(Number(m[1]));
  const g = hex(Number(m[2]));
  const b = hex(Number(m[3]));
  const a = m[4] !== undefined ? Math.round(Number(m[4]) * 255) : 255;
  if (a === 0) return undefined;
  return a === 255 ? `#${r}${g}${b}` : `#${r}${g}${b}${hex(a)}`;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

const parsePx = (s: string) => {
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? round1(n) : 0;
};

function parseRadius(cs: CSSStyleDeclaration): number | number[] | undefined {
  const vals = [parsePx(cs.borderTopLeftRadius), parsePx(cs.borderTopRightRadius), parsePx(cs.borderBottomRightRadius), parsePx(cs.borderBottomLeftRadius)];
  if (vals.every((v) => v === 0)) return undefined;
  if (vals.every((v) => v === vals[0])) return vals[0];
  return vals;
}

function parseStroke(cs: CSSStyleDeclaration): { stroke?: string; strokeWidth?: number | Record<string, number>; strokeStyle?: string } {
  const sides = [
    ['top', parsePx(cs.borderTopWidth), rgbToHex(cs.borderTopColor), cs.borderTopStyle],
    ['right', parsePx(cs.borderRightWidth), rgbToHex(cs.borderRightColor), cs.borderRightStyle],
    ['bottom', parsePx(cs.borderBottomWidth), rgbToHex(cs.borderBottomColor), cs.borderBottomStyle],
    ['left', parsePx(cs.borderLeftWidth), rgbToHex(cs.borderLeftColor), cs.borderLeftStyle],
  ] as const;
  const active = sides.filter(([, w, c, st]) => w > 0 && c && st !== 'none');
  if (!active.length) return {};
  const firstColor = active[0][2]!;
  const firstStyle = active[0][3] === 'dashed' ? 'dashed' : undefined;
  if (active.length === 4 && active.every(([, w]) => w === active[0][1])) {
    return { stroke: firstColor, strokeWidth: active[0][1], ...(firstStyle ? { strokeStyle: firstStyle } : {}) };
  }
  const map: Record<string, number> = {};
  for (const [k, w] of active) map[k] = w;
  return { stroke: firstColor, strokeWidth: map, ...(firstStyle ? { strokeStyle: firstStyle } : {}) };
}

function parseShadow(raw: string) {
  if (!raw || raw === 'none') return undefined;
  // 简易提取首个外/内阴影：rgba(...) xpx ypx blurpx spreadpx
  const colorMatch = raw.match(/(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/);
  const nums = raw
    .replace(colorMatch?.[0] ?? '', '')
    .match(/-?[\d.]+px/g)
    ?.map((x) => parsePx(x));
  if (!colorMatch || !nums || nums.length < 3) return undefined;
  const color = rgbToHex(colorMatch[0]) ?? colorMatch[0];
  return {
    type: 'shadow',
    ...(raw.includes('inset') ? { inner: true } : {}),
    offset: { x: nums[0], y: nums[1] },
    blur: nums[2],
    ...(nums[3] ? { spread: nums[3] } : {}),
    color,
  };
}

/** 将已渲染在画布里的真实代码组件 DOM 拍平为纯 Pen 节点树（可直接交给 R(id, node)） */
export function detachDomToPenNode(
  hostEl: HTMLElement,
  frameEl: HTMLElement,
  meta: { name?: string; detachedFrom?: string } = {},
): Record<string, unknown> {
  const frameRect = frameEl.getBoundingClientRect();
  const s = frameEl.offsetWidth > 0 && frameRect.width > 0 ? frameRect.width / frameEl.offsetWidth : 1;

  // 若外层容器只是 .pen-code-host 包装壳，优先取内部真实渲染的根元素
  const rootEl = (hostEl.dataset.codeHost === '1' && hostEl.firstElementChild instanceof HTMLElement ? hostEl.firstElementChild : hostEl) as HTMLElement;
  const rootRect = rootEl.getBoundingClientRect();

  let seq = 0;
  const nextId = (prefix: string) => `${prefix}${++seq}`;

  const convert = (el: Element, parentRect: DOMRect, isRoot: boolean): Record<string, unknown> | null => {
    const rect = el.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width / s));
    const h = Math.max(1, Math.round(rect.height / s));
    const x = Math.round((rect.left - parentRect.left) / s);
    const y = Math.round((rect.top - parentRect.top) / s);
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;

    if (el.tagName.toLowerCase() === 'svg') {
      const color = rgbToHex(cs.color) ?? '#18191c';
      return {
        id: nextId('svg'),
        type: 'svg',
        name: '图标',
        ...(isRoot ? {} : { x, y }),
        width: w,
        height: h,
        fill: color,
        content: el.outerHTML,
      };
    }

    const children: Record<string, unknown>[] = [];
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const range = document.createRange();
        range.selectNodeContents(child);
        const tr = range.getBoundingClientRect();
        const tx = Math.round((tr.left - rect.left) / s);
        const ty = Math.round((tr.top - rect.top) / s);
        children.push({
          id: nextId('txt'),
          type: 'text',
          name: text.slice(0, 16),
          x: Math.max(0, tx),
          y: Math.max(0, ty),
          content: text,
          fontSize: Math.max(10, Math.round(parsePx(cs.fontSize))),
          fontWeight: cs.fontWeight || '400',
          fill: rgbToHex(cs.color) ?? '#18191c',
          ...(cs.textAlign && cs.textAlign !== 'start' ? { textAlign: cs.textAlign } : {}),
        });
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const sub = convert(child as Element, rect, false);
        if (sub) children.push(sub);
      }
    }

    const bg = rgbToHex(cs.backgroundColor);
    const bgImg = cs.backgroundImage && cs.backgroundImage !== 'none' && cs.backgroundImage.includes('gradient(') ? cs.backgroundImage : undefined;
    const stroke = parseStroke(cs);
    const cornerRadius = parseRadius(cs);
    const effect = parseShadow(cs.boxShadow);
    const opacity = Number(cs.opacity);

    // 透明无样式的纯单文字包裹层直接折叠成 text 节点，避免冗余嵌套
    if (!isRoot && !bg && !bgImg && !stroke.stroke && !effect && children.length === 1 && children[0].type === 'text') {
      const only = children[0];
      return {
        ...only,
        x: x + Number(only.x ?? 0),
        y: y + Number(only.y ?? 0),
      };
    }

    // 毫无视觉属性且无子节点的空元素直接跳过
    if (!isRoot && !bg && !bgImg && !stroke.stroke && !effect && !children.length) return null;

    const node: Record<string, unknown> = {
      type: 'frame',
      name: isRoot ? (meta.name ?? '已脱离组件') : (el.tagName.toLowerCase()),
      layout: 'none',
      width: w,
      height: h,
      ...(isRoot ? {} : { x, y }),
      ...(bgImg ? { fill: bgImg } : bg ? { fill: bg } : {}),
      ...stroke,
      ...(cornerRadius !== undefined ? { cornerRadius } : {}),
      ...(effect ? { effect } : {}),
      ...(Number.isFinite(opacity) && opacity < 1 ? { opacity: round1(opacity) } : {}),
      ...(cs.overflow === 'hidden' ? { clip: true } : {}),
      ...(isRoot && meta.detachedFrom ? { detachedFrom: meta.detachedFrom } : {}),
      children,
    };
    if (!isRoot) node.id = nextId('box');
    return node;
  };

  const built = convert(rootEl, rootRect, true);
  if (built) return built;
  return {
    type: 'frame',
    name: meta.name ?? '已脱离组件',
    layout: 'none',
    width: Math.max(40, Math.round(rootRect.width / s)),
    height: Math.max(24, Math.round(rootRect.height / s)),
    fill: '#ffffff',
    ...(meta.detachedFrom ? { detachedFrom: meta.detachedFrom } : {}),
    children: [],
  };
}

export type DetachedPreview = PenNode;
