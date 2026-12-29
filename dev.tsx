// Dev Mode 检查面板（仿 Figma Dev Mode）：只读交付视图
// 提供盒模型、CSS / Tailwind / JSON 代码生成、Design Tokens 速览、文案/SVG/图片一键提取与 Agent 节点引用
import { useEffect, useState } from 'react';
import { generateComponentCode } from './code-connect';
import { Icon } from './icons';
import { type PenNode, resolveColor } from './pen-runtime';
import { codeSpecOf, nodeOf, parentOfNode, project, refMeta, theme, vars } from './project';

type Fill = string | { type: string; [k: string]: unknown };
type Shadow = { type: string; offset?: { x: number; y: number }; blur?: number; spread?: number; color?: string; inner?: boolean };
type TokenEntry = { role: string; token?: string; value: string };

const TYPE: Record<string, string> = { code: '代码组件', ref: '实例', frame: '容器', text: '文字', rectangle: '矩形', ellipse: '椭圆', path: '路径', svg: '图标' };
const ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', space_between: 'space-between', space_around: 'space-around', stretch: 'stretch' };
const TW_ALIGN: Record<string, string> = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' };
const TW_JUSTIFY: Record<string, string> = { start: 'justify-start', center: 'justify-center', end: 'justify-end', space_between: 'justify-between', space_around: 'justify-around' };
const TW_WEIGHT: Record<string, string> = { '300': 'font-light', '400': 'font-normal', normal: 'font-normal', '500': 'font-medium', '600': 'font-semibold', '700': 'font-bold', bold: 'font-bold' };
const TW_SCALE: Record<number, string> = { 0: '0', 2: '0.5', 4: '1', 6: '1.5', 8: '2', 10: '2.5', 12: '3', 14: '3.5', 16: '4', 20: '5', 24: '6', 28: '7', 32: '8', 36: '9', 40: '10', 48: '12', 56: '14', 64: '16' };

const px = (v: number) => `${Math.round(v * 100) / 100}px`;
const twUnit = (n: number) => TW_SCALE[n] ?? `[${px(n)}]`;
const padTuple = (v: unknown): [number, number, number, number] => {
  if (typeof v === 'number') return [v, v, v, v];
  if (Array.isArray(v)) {
    if (v.length === 2) return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[0]) || 0, Number(v[1]) || 0];
    if (v.length === 4) return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0, Number(v[3]) || 0];
  }
  return [0, 0, 0, 0];
};
const boxStr = (v: unknown) => (Array.isArray(v) ? (v.length === 2 ? `${px(Number(v[0]))} ${px(Number(v[1]))}` : v.map((x) => px(Number(x))).join(' ')) : typeof v === 'number' ? px(v) : '');

function resColor(raw: unknown): string {
  return resolveColor(raw, vars, theme);
}

function fmtColor(raw: unknown, useVars: boolean): string {
  if (typeof raw !== 'string') return 'transparent';
  const resolved = resColor(raw);
  if (useVars && raw.startsWith('$')) {
    const varName = `--${raw.slice(1)}`;
    return resolved && resolved !== 'transparent' ? `var(${varName}, ${resolved})` : `var(${varName})`;
  }
  return resolved;
}

function fmtFillCss(fill: unknown, useVars: boolean): string {
  if (fill == null) return '';
  const list = (Array.isArray(fill) ? fill : [fill]) as Fill[];
  const parts = list
    .map((f) => {
      if (typeof f === 'string') return fmtColor(f, useVars);
      if (f.type === 'color') return fmtColor(f.color, useVars);
      if (f.type === 'gradient') {
        const stops = ((f.colors as { color: string; position: number }[]) ?? []).map((s) => `${fmtColor(s.color, useVars)} ${Math.round(s.position * 100)}%`).join(', ');
        return f.gradientType === 'radial' ? `radial-gradient(circle, ${stops})` : `linear-gradient(${Number(f.rotation ?? 0)}deg, ${stops})`;
      }
      if (f.type === 'image') return `url("${String(f.url)}") center / ${f.mode === 'cover' ? 'cover' : 'contain'} no-repeat`;
      return '';
    })
    .filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return parts
    .reverse()
    .map((p) => (p.includes('gradient(') || p.startsWith('url(') ? p : `linear-gradient(${p}, ${p})`))
    .join(', ');
}

function fmtShadows(effect: unknown, useVars: boolean): string {
  if (!effect) return '';
  const list = (Array.isArray(effect) ? effect : [effect]) as Shadow[];
  return list
    .filter((e) => e.type === 'shadow')
    .map((e) => `${e.inner ? 'inset ' : ''}${px(e.offset?.x ?? 0)} ${px(e.offset?.y ?? 0)} ${px(e.blur ?? 0)} ${px(e.spread ?? 0)} ${fmtColor(e.color, useVars)}`)
    .join(', ');
}

/** 按 pen-runtime.tsx 渲染规则生成精确 CSS */
function toCss(n: PenNode, parentDir: string, useVars: boolean): string {
  const lines: string[] = [];
  const main = parentDir === 'vertical' ? 'height' : 'width';
  const isAbs = parentDir === 'none' || n.layoutPosition === 'absolute';

  if (n.type === 'text') {
    if (isAbs && (n.x !== undefined || n.y !== undefined)) {
      lines.push('position: absolute;');
      lines.push(`left: ${px(Number(n.x ?? 0))};`);
      lines.push(`top: ${px(Number(n.y ?? 0))};`);
    }
    if (typeof n.width === 'number') lines.push(`width: ${px(n.width)};`);
    else if (n.width === 'fill_container') lines.push(parentDir === 'vertical' ? 'align-self: stretch;' : 'flex: 1 1 0; min-width: 0;');
    if (n.fontFamily) lines.push(`font-family: ${fmtColor(n.fontFamily, useVars)};`);
    lines.push(`font-size: ${px(Number(n.fontSize ?? 13))};`);
    lines.push(`font-weight: ${String(n.fontWeight ?? 400)};`);
    lines.push(`line-height: ${n.lineHeight ? String(n.lineHeight) : '1.25'};`);
    if (n.letterSpacing) lines.push(`letter-spacing: ${px(Number(n.letterSpacing))};`);
    if (n.textAlign) lines.push(`text-align: ${String(n.textAlign)};`);
    lines.push(`color: ${fmtColor((n.fill as string) ?? '$text', useVars)};`);
    if (n.underline) lines.push('text-decoration: underline;');
    if (n.italic) lines.push('font-style: italic;');
    if (n.ellipsis) lines.push('overflow: hidden;', 'text-overflow: ellipsis;', 'white-space: nowrap;');
    if (n.opacity != null) lines.push(`opacity: ${n.opacity};`);
    if (n.rotation) lines.push(`transform: rotate(${n.rotation}deg);`);
    return lines.join('\n');
  }

  if (isAbs && (n.x !== undefined || n.y !== undefined)) {
    lines.push('position: absolute;');
    lines.push(`left: ${px(Number(n.x ?? 0))};`);
    lines.push(`top: ${px(Number(n.y ?? 0))};`);
  }

  if (n.type === 'frame' && (n.layout ?? 'horizontal') !== 'none') {
    const dir = String(n.layout ?? 'horizontal');
    lines.push('display: flex;');
    if (dir === 'vertical') lines.push('flex-direction: column;');
    if (n.alignItems && n.alignItems !== 'start') lines.push(`align-items: ${ALIGN[String(n.alignItems)] ?? String(n.alignItems)};`);
    if (n.justifyContent && n.justifyContent !== 'start') lines.push(`justify-content: ${ALIGN[String(n.justifyContent)] ?? String(n.justifyContent)};`);
    if (n.gap) lines.push(`gap: ${px(Number(n.gap))};`);
  }

  for (const k of ['width', 'height'] as const) {
    const v = n[k];
    if (typeof v === 'number') lines.push(`${k}: ${px(v)};`);
    else if (typeof v === 'string' && v.startsWith('fill_container')) {
      if (isAbs) lines.push(`${k}: 100%;`);
      else if (k === main) lines.push('flex: 1 1 0;', `${k === 'width' ? 'min-width' : 'min-height'}: 0;`);
      else lines.push('align-self: stretch;');
    }
  }

  if (n.padding != null) lines.push(`padding: ${boxStr(n.padding)};`);
  const radius = n.type === 'ellipse' ? '50%' : boxStr(n.cornerRadius);
  if (radius) lines.push(`border-radius: ${radius};`);
  const bg = n.type === 'svg' || n.type === 'path' ? '' : fmtFillCss(n.fill, useVars);
  if (bg) lines.push(`background: ${bg};`);
  if ((n.type === 'svg' || n.type === 'path') && n.fill) lines.push(`color: ${fmtColor(n.fill, useVars)};`);

  if (n.stroke && n.strokeWidth) {
    const st = String(n.strokeStyle ?? 'solid');
    const col = fmtColor(n.stroke, useVars);
    if (typeof n.strokeWidth === 'number') lines.push(`border: ${px(n.strokeWidth)} ${st} ${col};`);
    else {
      const w = n.strokeWidth as Record<string, number>;
      for (const side of ['top', 'right', 'bottom', 'left']) if (w[side]) lines.push(`border-${side}: ${px(w[side])} ${st} ${col};`);
    }
  }

  const sh = fmtShadows(n.effect, useVars);
  if (sh) lines.push(`box-shadow: ${sh};`);
  if (n.clip) lines.push('overflow: hidden;');
  if (n.opacity != null) lines.push(`opacity: ${n.opacity};`);
  if (n.rotation) lines.push(`transform: rotate(${n.rotation}deg);`);
  return lines.join('\n') || '/* 无显式样式 */';
}

/** 生成简洁可用的 Tailwind class 列表 */
function toTailwind(n: PenNode, parentDir: string): string {
  const cls: string[] = [];
  const main = parentDir === 'vertical' ? 'height' : 'width';
  const isAbs = parentDir === 'none' || n.layoutPosition === 'absolute';

  if (isAbs && (n.x !== undefined || n.y !== undefined)) {
    cls.push('absolute', `left-[${px(Number(n.x ?? 0))}]`, `top-[${px(Number(n.y ?? 0))}]`);
  }

  if (n.type === 'frame' && (n.layout ?? 'horizontal') !== 'none') {
    cls.push('flex');
    if (n.layout === 'vertical') cls.push('flex-col');
    if (n.alignItems && TW_ALIGN[String(n.alignItems)]) cls.push(TW_ALIGN[String(n.alignItems)]);
    if (n.justifyContent && TW_JUSTIFY[String(n.justifyContent)]) cls.push(TW_JUSTIFY[String(n.justifyContent)]);
    if (typeof n.gap === 'number' && n.gap > 0) cls.push(`gap-${twUnit(n.gap)}`);
  }

  for (const k of ['width', 'height'] as const) {
    const pre = k === 'width' ? 'w' : 'h';
    const v = n[k];
    if (typeof v === 'number') cls.push(`${pre}-[${px(v)}]`);
    else if (typeof v === 'string' && v.startsWith('fill_container')) {
      if (isAbs) cls.push(`${pre}-full`);
      else if (k === main) cls.push('flex-1', k === 'width' ? 'min-w-0' : 'min-h-0');
      else cls.push('self-stretch');
    }
  }

  if (n.padding != null) {
    const [t, r, b, l] = padTuple(n.padding);
    if (t === r && r === b && b === l && t > 0) cls.push(`p-${twUnit(t)}`);
    else if (t === b && l === r) {
      if (t > 0) cls.push(`py-${twUnit(t)}`);
      if (l > 0) cls.push(`px-${twUnit(l)}`);
    } else {
      if (t > 0) cls.push(`pt-${twUnit(t)}`);
      if (r > 0) cls.push(`pr-${twUnit(r)}`);
      if (b > 0) cls.push(`pb-${twUnit(b)}`);
      if (l > 0) cls.push(`pl-${twUnit(l)}`);
    }
  }

  if (n.type === 'ellipse') cls.push('rounded-full');
  else if (typeof n.cornerRadius === 'number' && n.cornerRadius > 0) {
    const rMap: Record<number, string> = { 4: 'rounded', 6: 'rounded-md', 8: 'rounded-lg', 12: 'rounded-xl', 16: 'rounded-2xl', 24: 'rounded-3xl' };
    cls.push(n.cornerRadius >= 999 ? 'rounded-full' : (rMap[n.cornerRadius] ?? `rounded-[${px(n.cornerRadius)}]`));
  } else if (Array.isArray(n.cornerRadius)) {
    cls.push(`rounded-[${n.cornerRadius.map((x) => px(Number(x))).join('_')}]`);
  }

  if (n.type === 'text') {
    const fs = Number(n.fontSize ?? 13);
    const fsMap: Record<number, string> = { 12: 'text-xs', 14: 'text-sm', 16: 'text-base', 18: 'text-lg', 20: 'text-xl', 24: 'text-2xl' };
    cls.push(fsMap[fs] ?? `text-[${px(fs)}]`);
    const fw = TW_WEIGHT[String(n.fontWeight ?? '400')];
    if (fw && fw !== 'font-normal') cls.push(fw);
    const col = resColor((n.fill as string) ?? '$text');
    if (col && col !== 'transparent') cls.push(`text-[${col}]`);
    if (n.textAlign && n.textAlign !== 'left') cls.push(`text-${n.textAlign}`);
    if (n.underline) cls.push('underline');
    if (n.italic) cls.push('italic');
    if (n.ellipsis) cls.push('truncate');
  } else if (n.type !== 'svg' && n.type !== 'path') {
    const bg = fmtFillCss(n.fill, false);
    if (bg && !bg.includes(' ') && !bg.includes('gradient')) cls.push(`bg-[${bg}]`);
    else if (bg) cls.push(`bg-[${bg.replace(/\s+/g, '_')}]`);
  } else if (n.fill) {
    const col = resColor(n.fill);
    if (col && col !== 'transparent') cls.push(`text-[${col}]`);
  }

  if (n.stroke && n.strokeWidth) {
    const col = resColor(n.stroke);
    if (typeof n.strokeWidth === 'number') cls.push(n.strokeWidth === 1 ? 'border' : `border-[${px(n.strokeWidth)}]`);
    else {
      const w = n.strokeWidth as Record<string, number>;
      if (w.top) cls.push(w.top === 1 ? 'border-t' : `border-t-[${px(w.top)}]`);
      if (w.right) cls.push(w.right === 1 ? 'border-r' : `border-r-[${px(w.right)}]`);
      if (w.bottom) cls.push(w.bottom === 1 ? 'border-b' : `border-b-[${px(w.bottom)}]`);
      if (w.left) cls.push(w.left === 1 ? 'border-l' : `border-l-[${px(w.left)}]`);
    }
    if (n.strokeStyle === 'dashed') cls.push('border-dashed');
    if (col && col !== 'transparent') cls.push(`border-[${col}]`);
  }

  if (n.clip) cls.push('overflow-hidden');
  if (n.opacity != null) cls.push(`opacity-[${n.opacity}]`);
  if (n.rotation) cls.push(`rotate-[${n.rotation}deg]`);
  return cls.join(' ');
}

/** 收集节点用到的颜色与 Token */
function extractColors(n: PenNode): TokenEntry[] {
  const out: TokenEntry[] = [];
  const push = (role: string, raw: unknown) => {
    if (typeof raw !== 'string' || !raw || raw.includes('gradient(')) return;
    const value = resColor(raw);
    if (!value || value === 'transparent') return;
    const token = raw.startsWith('$') ? raw : undefined;
    if (!out.some((x) => x.role === role && x.value === value && x.token === token)) out.push({ role, token, value });
  };
  if (n.type === 'text') push('文字', n.fill ?? '$text');
  else if (n.fill != null) {
    const fills = (Array.isArray(n.fill) ? n.fill : [n.fill]) as Fill[];
    for (const f of fills) {
      if (typeof f === 'string') push('填充', f);
      else if (f.type === 'color') push('填充', f.color);
      else if (f.type === 'gradient') for (const s of (f.colors as { color: string }[]) ?? []) push('渐变', s.color);
    }
  }
  if (n.stroke) push('描边', n.stroke);
  if (n.effect) {
    const list = (Array.isArray(n.effect) ? n.effect : [n.effect]) as Shadow[];
    for (const e of list) if (e.type === 'shadow' && e.color) push('阴影', e.color);
  }
  return out;
}

/** 提取节点上的图片资源 URL */
function extractImage(n: PenNode): { url: string; mode: string } | null {
  if (!n.fill) return null;
  const list = (Array.isArray(n.fill) ? n.fill : [n.fill]) as Fill[];
  for (const f of list) if (typeof f === 'object' && f && f.type === 'image' && f.url) return { url: String(f.url).replace(/^\.\//, ''), mode: String(f.mode ?? 'contain') };
  return null;
}

/** 提取可直接复制/下载的 SVG 源码 */
function extractSvg(n: PenNode): string | null {
  if (n.type === 'svg' && typeof n.content === 'string') return n.content;
  if (n.type === 'path' && typeof n.geometry === 'string') {
    const vb = ((n.viewBox as number[]) ?? [0, 0, 24, 24]).join(' ');
    const w = n.width ?? 16;
    const h = n.height ?? 16;
    const fill = n.fill ? resColor(n.fill) : 'currentColor';
    const stroke = n.stroke ? ` stroke="${resColor(n.stroke)}" stroke-width="${n.strokeWidth ?? 1}" stroke-linecap="round"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}"><path d="${n.geometry}" fill="${fill}"${stroke}/></svg>`;
  }
  return null;
}

function downloadText(filename: string, content: string, mime = 'image/svg+xml') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function useCopy() {
  const [key, setKey] = useState('');
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(() => setKey(''), 1300);
    return () => clearTimeout(t);
  }, [key]);
  const copy = (k: string, text: string) => {
    navigator.clipboard.writeText(text);
    setKey(k);
  };
  return { key, copy };
}

/** 盒模型图示：Padding 四边 + 内容宽高 + Gap */
function BoxModel({ n, box }: { n: PenNode; box: { w: number; h: number } }) {
  const [pt, pr, pb, pl] = padTuple(n.padding);
  const hasPad = pt || pr || pb || pl;
  const gap = typeof n.gap === 'number' && n.gap > 0 ? n.gap : 0;
  return (
    <div className="cv-boxmodel">
      <div className={`cv-bm-pad ${hasPad ? 'on' : ''}`}>
        <span className="cv-bm-tag">PADDING</span>
        <span className="cv-bm-v top">{pt}</span>
        <span className="cv-bm-v right">{pr}</span>
        <span className="cv-bm-v bottom">{pb}</span>
        <span className="cv-bm-v left">{pl}</span>
        <div className="cv-bm-inner">
          <span className="mono">{box.w} × {box.h}</span>
          {gap > 0 && <span className="cv-bm-gap">gap {gap}</span>}
        </div>
      </div>
    </div>
  );
}

/** Dev Mode 空态面板：展示项目全局 Design Tokens，支持一键复制 :root CSS */
export function DevEmpty() {
  const { key, copy } = useCopy();
  const entries = Object.entries(vars ?? {}).map(([k, v]) => ({
    name: k,
    type: v.type,
    value: resolveColor(`$${k}`, vars, theme),
  }));
  const rootCss = `:root {\n${entries.map((e) => `  --${e.name}: ${e.value};`).join('\n')}\n}`;
  return (
    <aside className="cv-inspect cv-inspect-dev cv-ui">
      <div className="cv-dev-banner">
        <Icon name="code" size={14} />
        <b className="grow">Dev Mode</b>
        <span className="faint">只读 · 自动测距</span>
      </div>
      <div className="cv-block" style={{ borderTop: 0 }}>
        <div className="faint" style={{ fontSize: 12, lineHeight: 1.65 }}>
          点选任意图层查看 CSS / Tailwind 与资源；选中后将鼠标移到其他元素上即可自动显示间距。按 <kbd>⇧D</kbd> 切回 Design 模式。
        </div>
      </div>
      <div className="cv-block">
        <div className="cv-prop-h">
          <span className="faint">设计变量 Tokens ({entries.length})</span>
          {entries.length > 0 && (
            <button type="button" className="cv-dev-copy" onClick={() => copy('root', rootCss)}>
              <Icon name={key === 'root' ? 'check' : 'copy'} size={12} /> {key === 'root' ? '已复制' : '复制 :root'}
            </button>
          )}
        </div>
        {!entries.length ? (
          <div className="faint" style={{ fontSize: 12 }}>当前项目未定义设计变量</div>
        ) : (
          <div className="cv-dev-tokens">
            {entries.map((e) => (
              <div key={e.name} className="cv-dev-tok" onClick={() => copy(`v:${e.name}`, e.value)} title={`点击复制 ${e.value}`}>
                {e.type === 'color' && <span className="cv-swatch" style={{ background: e.value }} />}
                <span className="mono grow cv-ellipsis">--{e.name}</span>
                <span className="mono faint">{key === `v:${e.name}` ? '已复制' : e.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

/** Dev Mode 选中元素面板 */
export function DevInspect({ board, id, box, onGoto }: { board: string; id: string; box: { w: number; h: number }; onGoto: (id: string) => void }) {
  const [lang, setLang] = useState<'component' | 'css' | 'tailwind' | 'json'>(
    () => (localStorage.getItem('design-board.devLang') as 'component' | 'css' | 'tailwind' | 'json') || 'component',
  );
  const [target, setTarget] = useState<string>(() => localStorage.getItem('design-board.devTarget') || 'react');
  const [useVars, setUseVars] = useState(true);
  const { key, copy } = useCopy();

  const n: PenNode | null = nodeOf(board, id);
  // 切到 code 节点时默认优先展示组件代码，避免停在空的 CSS Tab
  useEffect(() => {
    if (n?.type === 'code') setLang('component');
  }, [id, n?.type]);
  if (!n) return <DevEmpty />;

  const parent = parentOfNode(board, id);
  const parentDir = parent?.type === 'frame' ? String(parent.layout ?? 'horizontal') : 'none';
  const isBoard = n.id === board;
  const meta = n.ref ? refMeta(String(n.ref)) : null;
  const { spec, codeConfig } = codeSpecOf(n);
  const targetKeys = Object.keys(codeConfig?.targets ?? {});
  const activeTarget = targetKeys.includes(target) ? target : (codeConfig?.defaultTarget ?? targetKeys[0] ?? 'react');
  const compCode = generateComponentCode({ node: n, spec, codeConfig, target: activeTarget });
  const effectiveLang = lang === 'component' && !compCode ? 'css' : lang;

  const colors = extractColors(n);
  const img = extractImage(n);
  const svg = extractSvg(n);
  const code =
    effectiveLang === 'component' && compCode
      ? compCode.fullCode
      : effectiveLang === 'css'
        ? toCss(n, parentDir, useVars)
        : effectiveLang === 'tailwind'
          ? toTailwind(n, parentDir)
          : JSON.stringify(n, null, 2);

  const pickLang = (next: 'component' | 'css' | 'tailwind' | 'json') => {
    setLang(next);
    localStorage.setItem('design-board.devLang', next);
  };
  const pickTarget = (next: string) => {
    setTarget(next);
    localStorage.setItem('design-board.devTarget', next);
  };

  return (
    <aside className="cv-inspect cv-inspect-dev cv-ui">
      <div className="cv-dev-banner">
        <Icon name="code" size={14} />
        <b className="grow">Dev Mode</b>
        <span className="faint">只读 · ⇧D</span>
      </div>

      {/* 节点头 + id 快速复制 */}
      <div className="cv-block" style={{ borderTop: 0 }}>
        <div className="row" style={{ gap: 6, marginBottom: 4 }}>
          <span className="cv-dev-badge">{isBoard ? '画板' : (TYPE[n.type] ?? n.type)}</span>
          <b className="grow cv-ellipsis" title={n.name ?? n.id}>{n.name || n.id}</b>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="cv-dev-chip mono" onClick={() => copy('id', n.id)} title="点击复制节点 id">
            {key === 'id' ? '✓ 已复制 id' : `#${n.id}`}
          </button>
          <button type="button" className="cv-dev-chip" onClick={() => copy('cmd', `dboard get ${project.id} ${n.id}`)} title="复制 dboard 命令给 AI Agent">
            {key === 'cmd' ? '✓ 已复制命令' : '复制 Agent 引用'}
          </button>
        </div>
      </div>

      {/* 组件来源 */}
      {Boolean(n.ref) && meta && (
        <div className="cv-comp cv-comp-inst">
          <div className="row" style={{ gap: 6 }}>
            <Icon name="component" size={13} />
            <span className="grow cv-ellipsis">
              {meta.libName ? `组件库 · ${meta.libName} / ` : '组件实例 · '}
              {meta.compName.replace(/^◆\s*/, '')}
            </span>
          </div>
          {meta.libId && <div className="faint mono" style={{ fontSize: 10.5, marginTop: 3 }}>{String(n.ref)}</div>}
          <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={() => onGoto(String(n.ref))}>
            {meta.libId ? '打开组件库定义' : '跳到组件定义'}
          </button>
        </div>
      )}

      {/* 文案一键复制 */}
      {n.type === 'text' && (
        <div className="cv-block">
          <div className="cv-prop-h">
            <span className="faint">文案内容</span>
            <button type="button" className="cv-dev-copy" onClick={() => copy('txt', String(n.content ?? ''))}>
              <Icon name={key === 'txt' ? 'check' : 'copy'} size={12} /> {key === 'txt' ? '已复制' : '复制'}
            </button>
          </div>
          <div className="cv-dev-text">{String(n.content ?? '')}</div>
        </div>
      )}

      {/* 盒模型与几何信息 */}
      <div className="cv-block">
        <div className="cv-prop-h">
          <span className="faint">盒模型</span>
          {n.x !== undefined && !isBoard && <span className="mono faint">X {Math.round(Number(n.x))} · Y {Math.round(Number(n.y ?? 0))}</span>}
        </div>
        <BoxModel n={n} box={box} />
      </div>

      {/* 样式 / 组件代码 */}
      <div className="cv-block">
        <div className="cv-prop-h">
          <span className="faint">{effectiveLang === 'component' ? '组件代码' : '样式代码'}</span>
          <div className="row" style={{ gap: 6 }}>
            {effectiveLang === 'css' && (
              <button type="button" className={`cv-dev-copy ${useVars ? 'on' : ''}`} onClick={() => setUseVars((v) => !v)} title="切换 CSS 变量 / 解析色值">
                {useVars ? 'var()' : 'Hex'}
              </button>
            )}
            <button type="button" className="cv-dev-copy" onClick={() => copy('code', code)}>
              <Icon name={key === 'code' ? 'check' : 'copy'} size={12} /> {key === 'code' ? '已复制' : '复制'}
            </button>
          </div>
        </div>
        <div className="cv-seg">
          {compCode && (
            <button type="button" className={effectiveLang === 'component' ? 'on' : ''} onClick={() => pickLang('component')}>
              组件
            </button>
          )}
          {([['css', 'CSS'], ['tailwind', 'Tailwind'], ['json', 'JSON']] as const).map(([k, l]) => (
            <button type="button" key={k} className={effectiveLang === k ? 'on' : ''} onClick={() => pickLang(k)}>
              {l}
            </button>
          ))}
        </div>
        {effectiveLang === 'component' && compCode && (
          <div className="col" style={{ gap: 6, marginBottom: 6 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="cv-dev-badge mono">{compCode.packageName}</span>
              {targetKeys.length > 1 && (
                <div className="cv-seg" style={{ marginBottom: 0, marginLeft: 'auto' }}>
                  {targetKeys.map((tk) => (
                    <button type="button" key={tk} className={activeTarget === tk ? 'on' : ''} style={{ padding: '0 8px', height: 20, fontSize: 11 }} onClick={() => pickTarget(tk)}>
                      {tk === 'react' ? 'React' : tk === 'vue' ? 'Vue' : tk}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {compCode.overridesCount > 0 && (
              <div className="cv-dev-warn">L2 覆写了 {compCode.overridesCount} 项默认样式（已内联到 style）</div>
            )}
          </div>
        )}
        <pre className="cv-dev-code"><code>{code}</code></pre>
      </div>

      {/* 颜色与 Tokens */}
      {colors.length > 0 && (
        <div className="cv-block">
          <div className="faint cv-prop-h">颜色 &amp; Tokens</div>
          <div className="cv-dev-tokens">
            {colors.map((c, i) => {
              const cp = c.token && useVars ? `var(--${c.token.slice(1)})` : c.value;
              const ck = `c:${i}`;
              return (
                <div key={ck} className="cv-dev-tok" onClick={() => copy(ck, cp)} title={`点击复制 ${cp}`}>
                  <span className="cv-swatch" style={{ background: c.value }} />
                  <span className="faint" style={{ fontSize: 11 }}>{c.role}</span>
                  <span className="mono grow cv-ellipsis">{c.token ? `--${c.token.slice(1)}` : c.value}</span>
                  <span className="mono faint">{key === ck ? '已复制' : c.value}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SVG 资源 */}
      {svg && (
        <div className="cv-block">
          <div className="faint cv-prop-h">SVG 图标</div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn sm grow" style={{ justifyContent: 'center' }} onClick={() => copy('svg', svg)}>
              <Icon name={key === 'svg' ? 'check' : 'copy'} size={13} /> {key === 'svg' ? '已复制 SVG' : '复制 SVG'}
            </button>
            <button type="button" className="btn sm" onClick={() => downloadText(`${(n.name || n.id).replace(/[^\w\u4e00-\u9fa5-]/g, '_')}.svg`, svg)}>
              <Icon name="download" size={13} /> 下载
            </button>
          </div>
        </div>
      )}

      {/* 图片资源 */}
      {img && (
        <div className="cv-block">
          <div className="faint cv-prop-h">图片资源</div>
          <div className="cv-dev-img">
            <img src={`/projects/${project.id}/${img.url}`} alt={img.url} />
          </div>
          <div className="mono faint cv-ellipsis" style={{ fontSize: 11, margin: '6px 0 8px' }} title={img.url}>{img.url}</div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn sm grow" style={{ justifyContent: 'center' }} onClick={() => copy('img', img.url)}>
              <Icon name={key === 'img' ? 'check' : 'copy'} size={13} /> {key === 'img' ? '已复制路径' : '复制路径'}
            </button>
            <a className="btn sm" href={`/projects/${project.id}/${img.url}`} download style={{ textDecoration: 'none', color: 'inherit' }}>
              <Icon name="download" size={13} /> 下载
            </a>
          </div>
        </div>
      )}
    </aside>
  );
}
