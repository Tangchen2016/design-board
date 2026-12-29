import { type ReactNode, useEffect, useRef, useState } from 'react';

// Figma 式图层树：读画板渲染出的 DOM（每个节点带 data-id / data-type / data-layer），和节点树一一对应

const TYPE: Record<string, string> = { text: '文字', rectangle: '矩形', ellipse: '椭圆', path: '路径', svg: '图标', 'frame:horizontal': '横排', 'frame:vertical': '竖排', 'frame:none': '容器' };
const typeOf = (el: Element) => {
  const d = (el as HTMLElement).dataset;
  return d.ref ? '◇ 实例' : d.comp !== undefined ? '◆ 组件' : (TYPE[d.type ?? ''] ?? '图层');
};

/** 展开箭头：用 SVG 画，字体里的 ▸ 太小 */
export const Caret = ({ open }: { open: boolean }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }} aria-hidden="true">
    <path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const cut = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n)}…` : s);
// 文字图层显示内容，其他显示名字；没名字的容器取里面第一段文字
const labelOf = (el: Element) => {
  const h = el as HTMLElement;
  if (h.dataset.type === 'text') return cut(h.textContent ?? '');
  const name = h.dataset.layer ?? '';
  if (name && !['div', 'span', 'wrap', 'group', 'spacer'].includes(name)) return cut(name);
  const t = el.querySelector('[data-type="text"]');
  return t ? cut(t.textContent ?? '') : name;
};

export const kidsOf = (el: Element): Element[] => [...el.children].filter((c) => (c as HTMLElement).dataset.id);

export type Where = 'before' | 'after' | 'inside';

type Props = {
  root: Element;
  board: string;
  sel?: Element;
  readOnly?: boolean;
  onPick: (board: string, el: HTMLElement) => void;
  onHover: (board: string, el: HTMLElement | null) => void;
  onMove: (a: Element, b: Element, where: Where) => void;
};

export function Layers({ root, board, sel, readOnly, onPick, onHover, onMove }: Props) {
  const drag = useRef<{ el: Element; parent: Element } | null>(null);
  const [drop, setDrop] = useState<{ el: Element; where: Where } | null>(null);
  // 显示的图层可能跳过了外壳，真正要换位置的是父图层的直接子元素
  const top = (el: Element, parent: Element) => {
    let n = el;
    while (n.parentElement && n.parentElement !== parent) n = n.parentElement;
    return n;
  };
  const [open, setOpen] = useState<Set<Element>>(() => new Set([root]));
  // 在画布上点选元素时，自动展开到它所在的位置（同 Figma）
  useEffect(() => {
    if (!sel || !root.contains(sel)) return;
    setOpen((o) => {
      const next = new Set(o);
      for (let p = sel.parentElement; p && p !== root.parentElement; p = p.parentElement) next.add(p);
      return next;
    });
    requestAnimationFrame(() => document.querySelector('.cv-layer-row.on')?.scrollIntoView({ block: 'nearest' }));
  }, [sel, root]);

  const toggle = (el: Element) =>
    setOpen((o) => {
      const next = new Set(o);
      next.has(el) ? next.delete(el) : next.add(el);
      return next;
    });

  // 选中的元素可能被「跳过的壳」包着，按包含关系高亮最近的那层
  const row = (el: Element, parent: Element, depth: number, i: number): ReactNode => {
    const kids = kidsOf(el);
    const isOpen = open.has(el);
    // 高亮：选中元素本身，或者它没展开出来时最近的那层祖先
    const on = !!sel && el.contains(sel) && !(isOpen && kids.some((k) => k.contains(sel)));
    return (
      <div key={i}>
        <div
          className={`cv-layer-row ${on ? 'on' : ''} ${drop?.el === el ? `drop-${drop.where}` : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable={!readOnly}
          onDragStart={(e) => {
            if (readOnly) return;
            drag.current = { el, parent };
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragOver={(e) => {
            if (readOnly) return;
            const d = drag.current;
            if (!d || d.el === el || d.el.contains(el)) return; // 不能拖进自己里面
            e.preventDefault();
            // 上 1/4 放前面，下 1/4 放后面，中间放进里面（同 Figma）
            const r = e.currentTarget.getBoundingClientRect();
            const y = (e.clientY - r.top) / r.height;
            const where: Where = y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
            if (drop?.el !== el || drop.where !== where) setDrop({ el, where });
          }}
          onDragLeave={() => setDrop(null)}
          onDrop={(e) => {
            if (readOnly) return;
            e.preventDefault();
            const d = drag.current;
            if (d && drop) onMove(top(d.el, d.parent), drop.where === 'inside' ? el : top(el, parent), drop.where);
            setDrop(null);
          }}
          onDragEnd={() => {
            drag.current = null;
            setDrop(null);
          }}
          onClick={() => onPick(board, el as HTMLElement)}
          onPointerEnter={() => onHover(board, el as HTMLElement)}
          onPointerLeave={() => onHover(board, null)}
        >
          <span
            className="cv-caret"
            onClick={(e) => {
              e.stopPropagation();
              toggle(el);
            }}
          >
            {kids.length > 0 && <Caret open={isOpen} />}
          </span>
          <span className={`cv-layer-type ${(el as HTMLElement).dataset.ref || (el as HTMLElement).dataset.comp !== undefined ? 'cv-layer-comp' : ''}`}>{typeOf(el)}</span>
          <span className="grow cv-layer-name">{labelOf(el)}</span>
        </div>
        {isOpen && kids.map((k, j) => row(k, el, depth + 1, j))}
      </div>
    );
  };

  return <div className="cv-layers">{kidsOf(root).map((k, i) => row(k, root, 0, i))}</div>;
}
