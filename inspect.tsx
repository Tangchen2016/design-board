// 右侧属性面板：选中节点后直接改属性（同 Pen / Figma 的 Design 面板），改动走操作脚本、进历史
import { useEffect, useRef, useState } from 'react';
import { codeSpecOf, components, nodeOf, refMeta } from './project';
import type { PenNode } from './pen-runtime';
import { Icon } from './icons';

const TYPE: Record<string, string> = { code: '代码组件', ref: '实例', frame: '容器', text: '文字', rectangle: '矩形', ellipse: '椭圆', path: '路径', svg: '图标' };
const sizeText = (v: unknown) => (v === 'fill_container' ? 'fill' : v === undefined || v === 'fit_content' ? 'fit' : String(v));
const sizeVal = (s: string) => (s === 'fill' ? 'fill_container' : s === 'fit' || s === '' ? null : Number(s));
const numVal = (s: string) => (s.trim() === '' ? null : Number(s));
const listVal = (s: string) => {
  const a = s.split(/[\s,]+/).filter(Boolean).map(Number);
  return !a.length ? null : a.length === 1 ? a[0] : a;
};

/** 组件 / 实例信息：实例能跳到组件、解除关联；普通图层能设为组件 */
function CompInfo({ n, id, isBoard, onSet, onGoto, onOps }: { n: PenNode; id: string; isBoard: boolean; onSet: (id: string, props: Record<string, unknown>) => void; onGoto: (id: string) => void; onOps: (code: string, summary: string) => void }) {
  const comp = (cid: unknown) => components().find((c) => c.id === cid);
  if (n.ref) {
    const meta = refMeta(String(n.ref));
    return (
      <div className="cv-comp cv-comp-inst">
        <div className="row" style={{ gap: 6 }}>
          <Icon name="component" size={13} />
          <span className="grow cv-ellipsis">
            {meta.libName ? `${meta.libName} · ` : '实例 · '}
            {meta.compName.replace(/^◆\s*/, '')}
          </span>
        </div>
        {meta.libId && <div className="faint mono" style={{ fontSize: 10.5, marginTop: 3 }}>{String(n.ref)}</div>}
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <button type="button" className="btn sm" onClick={() => onGoto(String(n.ref))}>{meta.libId ? '打开组件库' : '跳到组件'}</button>
          <button type="button" className="btn sm" onClick={() => onOps(`X(${JSON.stringify(id)})`, '解除组件关联')}>解除关联</button>
        </div>
      </div>
    );
  }
  if (id.includes('/')) return <div className="cv-comp faint">组件实例里的图层：在这里改只影响这个实例，改组件本身请先「跳到组件」</div>;
  if (n.reusable) {
    const c = comp(n.id);
    return (
      <div className="cv-comp">
        <div className="row" style={{ gap: 6 }}>
          <Icon name="component" size={13} />
          <span className="grow">组件 · {c?.uses ?? 0} 个实例</span>
        </div>
        <div className="faint" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}>改这里，所有实例一起变</div>
        {!c?.uses && (
          <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={() => onSet(id, { reusable: null })}>取消组件</button>
        )}
      </div>
    );
  }
  if (isBoard) return null;
  return (
    <div className="cv-comp">
      <button type="button" className="btn sm" onClick={() => onSet(id, { reusable: true })}>
        <Icon name="component" size={13} /> 设为组件
      </button>
    </div>
  );
}

/** 一个输入框：失焦或回车提交，Esc 还原；没存上就标红留着内容，再回车重试 */
function Field({ label, value, parse, onSet, wide }: { label: string; value: string; parse: (s: string) => unknown; onSet: (v: unknown) => unknown; wide?: boolean }) {
  const [v, setV] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => (setV(value), setBad(false)), [value]);
  const done = async () => {
    if (v === value) return setBad(false);
    const x = parse(v);
    if (typeof x === 'number' && Number.isNaN(x)) return setV(value);
    const r = (await onSet(x)) as { error?: string } | undefined;
    setBad(!!r?.error);
  };
  return (
    <label className={`cv-prop ${wide ? 'wide' : ''} ${bad ? 'bad' : ''}`} title={bad ? '没保存上，回车重试，Esc 还原' : undefined}>
      <span className="faint">{label}</span>
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') (setV(value), setBad(false));
        }}
      />
    </label>
  );
}

function Color({ label, value, onSet }: { label: string; value: unknown; onSet: (v: unknown) => unknown }) {
  const s = typeof value === 'string' ? value : '';
  // 拖取色器会连续触发：停手 0.5 秒才写一次，历史里只留一条
  const [live, setLive] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pick = (c: string) => {
    setLive(c);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await onSet(c + (s.length === 9 ? s.slice(7) : ''));
      setLive('');
    }, 500);
  };
  const solid = /^#[0-9a-f]{6}$/i.test(s.slice(0, 7)) ? s.slice(0, 7) : '#ffffff';
  return (
    <div className="cv-prop wide">
      <span className="faint">{label}</span>
      <span className="cv-color">
        <input type="color" value={live || solid} onChange={(e) => pick(e.target.value)} />
        <Field label="" value={typeof value === 'string' ? value : value ? '（复合）' : ''} parse={(x) => x.trim() || null} onSet={onSet} />
      </span>
    </div>
  );
}

export function Inspect({
  board,
  id,
  box,
  onSet,
  onEdit,
  onGoto,
  onOps,
  onDetachCode,
}: {
  board: string;
  id: string;
  box: { w: number; h: number };
  onSet: (id: string, props: Record<string, unknown>) => void;
  onEdit: () => void;
  onGoto: (id: string) => void;
  onOps: (code: string, summary: string) => void;
  onDetachCode?: () => void;
}) {
  const n: PenNode | null = nodeOf(board, id);
  if (!n) return null;
  const set = (k: string) => (v: unknown): unknown => onSet(id, { [k]: v });
  const isBoard = n.id === board;
  const isCode = n.type === 'code';
  const isText = n.type === 'text';
  const frame = n.type === 'frame';
  const abs = n.layoutPosition === 'absolute' || n.x !== undefined;

  if (isCode) {
    const { spec, codeConfig, libName } = codeSpecOf(n);
    const curProps = (n.props && typeof n.props === 'object' && !Array.isArray(n.props) ? (n.props as Record<string, unknown>) : {});
    const overrides = (n.styleOverrides && typeof n.styleOverrides === 'object' && !Array.isArray(n.styleOverrides) ? (n.styleOverrides as Record<string, unknown>) : {});
    const ovKeys = Object.keys(overrides).filter((k) => overrides[k] !== undefined && overrides[k] !== null && overrides[k] !== '');
    const setCompProp = (k: string, v: unknown) => {
      const next = { ...curProps };
      if (v === null || v === undefined || v === '') delete next[k];
      else next[k] = v;
      return onSet(id, { props: next });
    };
    const setOverride = (k: string) => (v: unknown) => {
      const next = { ...overrides };
      if (v === null || v === undefined || v === '') delete next[k];
      else next[k] = v;
      return onSet(id, { styleOverrides: Object.keys(next).length ? next : null });
    };
    const schema = spec?.propSchema ?? {};
    const compTitle = typeof n.component === 'string' ? n.component : spec?.component ?? String(n.ref ?? 'Component');
    return (
      <aside className="cv-inspect cv-ui">
        <div className="cv-side-group" style={{ paddingTop: 14 }}>
          代码组件 <span className="mono">{n.id}</span>
        </div>
        <div className="cv-props" style={{ padding: '0 14px 8px' }}>
          <Field label="名称" value={n.name ?? ''} parse={(s) => s.trim() || null} onSet={set('name')} wide />
        </div>
        <div className="cv-comp cv-comp-inst">
          <div className="row" style={{ gap: 6 }}>
            <Icon name="code" size={13} />
            <b className="grow cv-ellipsis">&lt;{compTitle} /&gt;</b>
            <span className="cv-lib-mini">{codeConfig?.runtime ? 'Live' : '回退'}</span>
          </div>
          <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>
            {libName ? `来自组件库 · ${libName}` : '真实代码组件'}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            {typeof n.ref === 'string' && n.ref && (
              <button type="button" className="btn sm" onClick={() => onGoto(String(n.ref))}>打开组件库</button>
            )}
            {onDetachCode && (
              <button type="button" className="btn sm" onClick={onDetachCode} title="L3 逃生舱：按画布当前真实渲染 DOM 脱离为可编辑图层">
                脱离为图层 (L3)
              </button>
            )}
          </div>
        </div>

        {/* L1 原生组件 Props */}
        <div className="cv-block">
          <div className="cv-prop-h">
            <span className="faint">L1 · 组件属性 Props</span>
            <span className="mono faint">{box.w} × {box.h}</span>
          </div>
          <div className="col" style={{ gap: 8 }}>
            <Field label="文本" value={typeof n.childrenText === 'string' ? n.childrenText : ''} parse={(s) => (s === '' ? null : s)} onSet={set('childrenText')} wide />
            {Object.entries(schema).map(([pk, field]) => {
              const cur = curProps[pk] ?? spec?.props?.[pk];
              if (field.type === 'boolean') {
                const on = Boolean(cur);
                return (
                  <div key={pk} className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }} onClick={() => setCompProp(pk, !on)}>
                    <span style={{ fontSize: 12 }}>{field.label ?? pk}</span>
                    <span className={`switch ${on ? 'on' : ''}`} />
                  </div>
                );
              }
              if (field.type === 'enum' && field.options?.length) {
                return (
                  <div key={pk} className="col" style={{ gap: 4 }}>
                    <span className="faint" style={{ fontSize: 11 }}>{field.label ?? pk}</span>
                    <div className="cv-seg" style={{ flexWrap: 'wrap', marginBottom: 0 }}>
                      {field.options.map((opt) => (
                        <button type="button" key={opt} className={String(cur ?? '') === opt ? 'on' : ''} onClick={() => setCompProp(pk, opt)}>
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              }
              return (
                <Field
                  key={pk}
                  label={field.label ?? pk}
                  value={cur !== undefined && cur !== null ? String(cur) : ''}
                  parse={(s) => (field.type === 'number' ? numVal(s) : s.trim() || null)}
                  onSet={(v) => setCompProp(pk, v)}
                  wide
                />
              );
            })}
          </div>
        </div>

        {/* L2 样式覆写（当组件 Props 不支持时） */}
        <div className="cv-block">
          <div className="cv-prop-h">
            <span className="faint">L2 · 样式覆写 {ovKeys.length > 0 ? `(${ovKeys.length})` : ''}</span>
            {ovKeys.length > 0 && (
              <button type="button" className="cv-dev-copy" onClick={() => onSet(id, { styleOverrides: null })}>重置覆写</button>
            )}
          </div>
          <div className="cv-props">
            <Field label="W" value={overrides.width != null ? String(overrides.width) : ''} parse={numVal} onSet={setOverride('width')} />
            <Field label="H" value={overrides.height != null ? String(overrides.height) : ''} parse={numVal} onSet={setOverride('height')} />
            <Field label="圆角" value={overrides.borderRadius != null ? String(overrides.borderRadius) : ''} parse={numVal} onSet={setOverride('borderRadius')} />
            <Field label="字号" value={overrides.fontSize != null ? String(overrides.fontSize) : ''} parse={numVal} onSet={setOverride('fontSize')} />
            <Color label="背景" value={overrides.background} onSet={setOverride('background')} />
            <Color label="文字" value={overrides.color} onSet={setOverride('color')} />
            <Field label="内边距" value={overrides.padding != null ? String(overrides.padding) : ''} parse={(s) => s.trim() || null} onSet={setOverride('padding')} wide />
          </div>
          <div className="faint" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}>
            覆写直接注入组件 style；若需改动内部结构，点上方「脱离为图层 (L3)」。
          </div>
        </div>
      </aside>
    );
  }
  return (
    <aside className="cv-inspect cv-ui">
      <div className="cv-side-group" style={{ paddingTop: 14 }}>
        {isBoard ? '画板' : (TYPE[n.type] ?? n.type)} <span className="mono">{n.id}</span>
      </div>
      <div className="cv-props">
        <Field label="名称" value={n.name ?? ''} parse={(s) => s.trim() || null} onSet={set('name')} wide />
      </div>
      <CompInfo n={n} id={id} isBoard={isBoard} onSet={onSet} onGoto={onGoto} onOps={onOps} />
      {isText && (
        <div className="cv-block">
          <div className="faint cv-prop-h">文字</div>
          <div className="cv-props">
            <Field label="内容" value={String(n.content ?? '')} parse={(s) => s} onSet={set('content')} wide />
            <Field label="字号" value={String(n.fontSize ?? 13)} parse={numVal} onSet={set('fontSize')} />
            <Field label="字重" value={String(n.fontWeight ?? 400)} parse={(s) => s.trim() || null} onSet={set('fontWeight')} />
            <Field label="行高" value={String(n.lineHeight ?? '')} parse={numVal} onSet={set('lineHeight')} />
            <Field label="字距" value={String(n.letterSpacing ?? '')} parse={numVal} onSet={set('letterSpacing')} />
            <Color label="颜色" value={n.fill} onSet={set('fill')} />
          </div>
          <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={onEdit}>
            在画布上改字（双击）
          </button>
        </div>
      )}
      <div className="cv-block">
        <div className="faint cv-prop-h">
          尺寸 <span className="mono">{box.w} × {box.h}</span>
        </div>
        <div className="cv-props">
          <Field label="W" value={sizeText(n.width)} parse={sizeVal} onSet={set('width')} />
          <Field label="H" value={sizeText(n.height)} parse={sizeVal} onSet={set('height')} />
          {abs && !isBoard && <Field label="X" value={String(n.x ?? 0)} parse={numVal} onSet={set('x')} />}
          {abs && !isBoard && <Field label="Y" value={String(n.y ?? 0)} parse={numVal} onSet={set('y')} />}
        </div>
        <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>
          数字是固定值；fill 撑满父容器，fit 跟随内容
        </div>
      </div>
      {frame && (
        <div className="cv-block">
          <div className="faint cv-prop-h">自动布局</div>
          <div className="cv-seg">
            {[
              ['horizontal', '横排'],
              ['vertical', '竖排'],
              ['none', '自由'],
            ].map(([k, l]) => (
              <button type="button" key={k} className={String(n.layout ?? 'horizontal') === k ? 'on' : ''} onClick={() => set('layout')(k)}>
                {l}
              </button>
            ))}
          </div>
          {n.layout !== 'none' && (
            <div className="cv-props">
              <Field label="间距" value={String(n.gap ?? 0)} parse={numVal} onSet={set('gap')} />
              <Field label="内边距" value={Array.isArray(n.padding) ? n.padding.join(' ') : String(n.padding ?? 0)} parse={listVal} onSet={set('padding')} />
            </div>
          )}
          {n.layout !== 'none' && (
            <>
              <div className="cv-seg">
                {['start', 'center', 'end'].map((k) => (
                  <button type="button" key={k} className={String(n.alignItems ?? 'start') === k ? 'on' : ''} onClick={() => set('alignItems')(k)} title="交叉轴对齐">
                    {{ start: n.layout === 'vertical' ? '左' : '上', center: '中', end: n.layout === 'vertical' ? '右' : '下' }[k]}
                  </button>
                ))}
              </div>
              <div className="cv-seg">
                {['start', 'center', 'end', 'space_between'].map((k) => (
                  <button type="button" key={k} className={String(n.justifyContent ?? 'start') === k ? 'on' : ''} onClick={() => set('justifyContent')(k)} title="主轴分布">
                    {{ start: '起点', center: '居中', end: '终点', space_between: '两端' }[k]}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!isText && n.type !== 'svg' && (
        <div className="cv-block">
          <div className="faint cv-prop-h">外观</div>
          <div className="cv-props">
            <Color label="填充" value={n.fill} onSet={set('fill')} />
            <Color label="描边" value={n.stroke} onSet={set('stroke')} />
            <Field label="描边宽" value={typeof n.strokeWidth === 'number' ? String(n.strokeWidth) : n.strokeWidth ? '（分边）' : ''} parse={numVal} onSet={set('strokeWidth')} />
            <Field label="圆角" value={Array.isArray(n.cornerRadius) ? n.cornerRadius.join(' ') : String(n.cornerRadius ?? '')} parse={listVal} onSet={set('cornerRadius')} />
            <Field label="不透明" value={String(n.opacity ?? '')} parse={numVal} onSet={set('opacity')} />
          </div>
        </div>
      )}
      {n.type === 'svg' && (
        <div className="cv-block">
          <div className="cv-props">
            <Color label="颜色" value={n.fill} onSet={set('fill')} />
          </div>
        </div>
      )}
    </aside>
  );
}
