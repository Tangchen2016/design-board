import { useEffect, useState } from 'react';
import { Caret, Layers, type Where } from './layers';
import { api, boards, components, externalLibraries, project, projectGroup, projectIsLibrary, projects, switchProject } from './project';
import { Icon } from './icons';
import { openSettings } from './settings';

export type Comment = { id: string; board: string; x: number; y: number; text: string; at: string };
export type Box = { x: number; y: number; w: number; h: number };

/** 元素在画板内的坐标（不受画布缩放影响；用 DOM 当前实际缩放比计算，避免缩放渲染当帧旧 DOM 除新 scale 导致选框脱离） */
export const boxOf = (el: Element, frame: HTMLElement, fallbackS = 1): Box => {
  const r = el.getBoundingClientRect();
  const f = frame.getBoundingClientRect();
  const s = frame.offsetWidth > 0 && f.width > 0 ? f.width / frame.offsetWidth : fallbackS;
  return { x: (r.left - f.left) / s, y: (r.top - f.top) / s, w: r.width / s, h: r.height / s };
};

const AV = ['#4c6de4', '#1f8a4c', '#e06a14', '#6b4fd8', '#00699d', '#c2416b'];
export const Avatar = ({ id, name, size = 24 }: { id: string; name: string; size?: number }) => (
  <span className="cv-avatar" style={{ width: size, height: size, fontSize: size * 0.46, background: AV[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % AV.length] }}>
    {name.trim()[0]?.toUpperCase()}
  </span>
);

/** 侧栏顶部：当前项目 + 切换 / 新建（自定义浮层，不用原生 select） */
function ProjectSwitch() {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    const r = await api('/__new-project', 'POST', { id, name });
    if (r.error) return setErr(r.error);
    switchProject(id);
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !(e.target as Element).closest('.cv-side-head') && setOpen(false);
    addEventListener('mousedown', close);
    return () => removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="cv-side-head">
      <div className={`cv-proj ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>
        <Avatar id={project.id} name={project.name} size={28} />
        <div className="col grow" style={{ gap: 0, minWidth: 0 }}>
          <div className="row" style={{ gap: 5 }}>
            <b className="cv-ellipsis">{project.name}</b>
            {projectIsLibrary && <span className="cv-lib-mini">◆</span>}
          </div>
          <span className="faint cv-ellipsis" style={{ fontSize: 11 }}>
            {projectIsLibrary ? '共享组件库 · ' : projectGroup ? `${projectGroup.name} · ` : ''}
            {new Set(boards.map((b) => b.group)).size} 页 · {boards.length} 画板
          </span>
        </div>
        <span className="faint">
          <Icon name="down" size={14} />
        </span>
      </div>
      {open && (
        <div className="cv-proj-pop">
          {(() => {
            const biz = projects.filter((p) => !p.isLibrary);
            const libs = projects.filter((p) => p.isLibrary);
            const grouped = new Map<string, typeof projects>();
            for (const p of biz) {
              const label = p.groupName ?? '未分组';
              const arr = grouped.get(label) ?? [];
              arr.push(p);
              grouped.set(label, arr);
            }
            const showHeaders = grouped.size > 1 || !grouped.has('未分组');
            const renderItem = (p: (typeof projects)[number]) => (
              <div key={p.id} className={`cv-pop-item ${p.id === project.id ? 'on' : ''}`} onClick={() => (p.id === project.id ? setOpen(false) : switchProject(p.id))}>
                <Avatar id={p.id} name={p.name} size={22} />
                <div className="col grow" style={{ gap: 0, minWidth: 0 }}>
                  <div className="row" style={{ gap: 4 }}>
                    <span className="cv-ellipsis">{p.name}</span>
                    {p.isLibrary && <span className="cv-lib-mini">组件库</span>}
                  </div>
                  <span className="faint mono" style={{ fontSize: 10.5 }}>
                    {p.id}
                  </span>
                </div>
                <span
                  className="cv-proj-win"
                  title="在新窗口打开"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    window.open(`/?p=${p.id}&nw=1`, '_blank');
                  }}
                >
                  <Icon name="external" size={14} />
                </span>
                {p.id === project.id && (
                  <span className="cv-check">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </div>
            );
            return (
              <>
                {[...grouped.entries()].map(([gName, list]) => (
                  <div key={gName}>
                    <div className="cv-pop-label">{showHeaders ? gName : '项目'}</div>
                    {list.map(renderItem)}
                  </div>
                ))}
                {libs.length > 0 && (
                  <div>
                    <div className="cv-pop-sep" />
                    <div className="cv-pop-label" style={{ color: '#6d28d9' }}>组件库</div>
                    {libs.map(renderItem)}
                  </div>
                )}
              </>
            );
          })()}
          <div className="cv-pop-sep" />
          {adding ? (
            <div className="col" style={{ gap: 6, padding: '4px 6px 6px' }}>
              <input className="cv-input" placeholder="项目名称，如 采购门户" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="cv-input" placeholder="目录 id，如 pur-portal" value={id} onChange={(e) => setId(e.target.value.toLowerCase())} onKeyDown={(e) => e.key === 'Enter' && create()} />
              {err && <span style={{ color: '#d03a3a', fontSize: 12 }}>{err}</span>}
              <button type="button" className="cv-tool on" style={{ justifyContent: 'center', height: 30 }} onClick={create}>
                创建并打开
              </button>
            </div>
          ) : (
            <>
              <div className="cv-pop-item" onClick={() => (location.href = '/?home=1')}>
                <span className="cv-pop-ic">
                  <Icon name="home" size={15} />
                </span>
                <span className="grow">全部项目</span>
              </div>
              <div className="cv-pop-item" onClick={() => setAdding(true)}>
                <span className="cv-pop-ic">
                  <Icon name="plus" size={15} />
                </span>
                <span className="grow">新建项目</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

type Hist = { id: string; at: string; by: string; summary: string; boards: string[]; files: string[] };
const ago = (at: string) => {
  const s = (Date.now() - Date.parse(at)) / 1000;
  return s < 60 ? '刚刚' : s < 3600 ? `${Math.floor(s / 60)} 分钟前` : s < 86400 ? `${Math.floor(s / 3600)} 小时前` : new Date(at).toLocaleDateString('zh-CN');
};

/** 改动历史：Agent（dboard）和你在 app 里的改动都记在这里，可以撤到任意一条之前 */
function History({ onJump }: { onJump: (id: string) => void }) {
  const [list, setList] = useState<Hist[] | null>(null);
  const [err, setErr] = useState('');
  const [arm, setArm] = useState(''); // 点一次「撤销」变成「确认撤销」，再点才执行（app 里没有原生 confirm）
  const load = () =>
    api('/__api/history').then((r) => (Array.isArray(r) ? (setList(r), setErr('')) : setErr(r.error)));
  useEffect(() => {
    load();
    addEventListener('db-history', load);
    return () => removeEventListener('db-history', load);
  }, []);
  const revert = async (h: Hist) => {
    if (arm !== h.id) return setArm(h.id);
    setArm('');
    const r = await api('/__api/revert', 'POST', { p: project.id, id: h.id, by: '你' });
    r.error ? setErr(`没撤销成：${r.error}`) : load();
  };
  const fail = err && <div style={{ padding: '10px 16px', fontSize: 12, color: '#d03a3a' }}>{err}</div>;
  if (!list) return <div className="cv-side-list">{fail}</div>;
  return (
    <div className="cv-side-list">
      {fail}
      {!list.length && <div className="faint" style={{ padding: 16, fontSize: 12, lineHeight: 1.7 }}>还没有改动记录。Agent 通过 dboard 改的设计稿、你在这里改的文字和图层顺序，都会记在这里，随时可以撤销。</div>}
      {list.map((h, i) => (
        <div key={h.id} className="cv-hist">
          <div className="row" style={{ gap: 6 }}>
            <span className={`cv-by ${h.by === '你' ? 'me' : ''}`}>{h.by}</span>
            <span className="faint grow" style={{ fontSize: 11 }}>
              {ago(h.at)}
            </span>
            <span className={`cv-hist-undo ${arm === h.id ? 'arm' : ''}`} title="撤销到这次改动之前" onClick={() => revert(h)} onMouseLeave={() => arm === h.id && setArm('')}>
              {arm === h.id ? (i ? `确认撤销这 ${i + 1} 次` : '确认撤销') : '撤销'}
            </span>
          </div>
          <div style={{ fontSize: 12.5, marginTop: 4, color: '#18191c' }}>{h.summary}</div>
          {!!h.boards.length && (
            <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
              {h.boards.map((b) => (
                <span key={b} className="cv-hist-board" onClick={() => onJump(b)}>
                  {boards.find((x) => x.id === b)?.title ?? b}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function Sidebar({
  page,
  onPage,
  comments,
  current,
  onJump,
  frameOf,
  selEl,
  onPick,
  onHover,
  onMove,
  onOpenComment,
  onSelectNode,
  readOnly,
}: {
  page: string;
  onPage: (g: string) => void;
  comments: Comment[];
  current?: string;
  onJump: (id: string) => void;
  frameOf: (id: string) => Element | undefined;
  selEl?: Element;
  onPick: (board: string, el: HTMLElement) => void;
  onHover: (board: string, el: HTMLElement | null) => void;
  onMove: (a: Element, b: Element, where: Where) => void;
  onOpenComment: (c: Comment) => void;
  onSelectNode: (id: string) => void;
  readOnly?: boolean;
}) {
  const [tab, setTab] = useState<'boards' | 'components' | 'comments' | 'history'>('boards');
  const [copiedRef, setCopiedRef] = useState('');
  const comps = components();
  const extLibs = externalLibraries();
  const totalComps = comps.length + extLibs.reduce((s, l) => s + l.components.length, 0);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  // 画布上选中某块画板里的元素 → 自动展开这块的图层
  useEffect(() => {
    if (current) setOpen((o) => (o.has(current) ? o : new Set(o).add(current)));
  }, [current]);
  const pages = [...new Set(boards.map((b) => b.group))];
  const hit = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  // 有搜索词时跨页面搜，点结果会切到那一页
  const list = q ? boards.filter((b) => hit(b.title) || hit(b.id) || hit(b.group)) : boards.filter((b) => b.group === page);
  const noted = (ids: string[]) => comments.some((c) => ids.includes(c.board));
  return (
    <aside className="cv-side cv-ui">
      <ProjectSwitch />
      <div className="cv-tabs">
        <div className={tab === 'boards' ? 'on' : ''} onClick={() => setTab('boards')}>
          页面 <span>{pages.length}</span>
        </div>
        <div className={tab === 'components' ? 'on' : ''} onClick={() => setTab('components')}>
          组件 <span>{totalComps}</span>
        </div>
        <div className={tab === 'comments' ? 'on' : ''} onClick={() => setTab('comments')}>
          批注 <span>{comments.length}</span>
        </div>
        <div className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
          历史
        </div>
      </div>
      {tab === 'boards' ? (
        <>
          <div className="cv-pages">
            {pages.map((g) => {
              const ids = boards.filter((b) => b.group === g).map((b) => b.id);
              return (
                <div key={g} className={`cv-side-item ${g === page ? 'on' : ''}`} onClick={() => onPage(g)}>
                  <span className="grow cv-ellipsis">{g}</span>
                  {noted(ids) && <span className="cv-dot" />}
                  <span className="cv-count">{ids.length}</span>
                </div>
              );
            })}
          </div>
          <label className="cv-search">
            <Icon name="search" size={14} />
            <input placeholder="搜索画板、id 或页面" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="cv-side-group">{q ? `搜索结果 · ${list.length}` : `画板 · ${list.length}`}</div>
          <div className="cv-side-list">
            {list.map((b) => {
              const root = frameOf(b.id)?.querySelector('[data-id]') ?? undefined;
              const isOpen = !!root && open.has(b.id);
              return (
                <div key={b.id}>
                  <div className={`cv-side-item ${current === b.id && !selEl ? 'on' : ''}`} onClick={() => {
                      onJump(b.id);
                      if (root) onPick(b.id, root as HTMLElement); // 点画板即选中，⇧1 / 适应就以它为准
                    }}
                    style={{ paddingLeft: 2 }}>
                    <span
                      className="cv-caret"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = new Set(open);
                        isOpen ? next.delete(b.id) : next.add(b.id);
                        setOpen(next);
                      }}
                    >
                      {root && <Caret open={isOpen} />}
                    </span>
                    <span className="grow cv-ellipsis" title={b.title}>
                      {b.title}
                      {q && <span className="faint"> · {b.group}</span>}
                    </span>
                    {noted([b.id]) && <span className="cv-dot" />}
                  </div>
                  {isOpen && root && <Layers root={root} board={b.id} sel={current === b.id ? selEl : undefined} readOnly={readOnly} onPick={onPick} onHover={onHover} onMove={onMove} />}
                </div>
              );
            })}
          </div>
        </>
      ) : tab === 'history' ? (
        <History onJump={onJump} />
      ) : tab === 'components' ? (
        <div className="cv-side-list">
          {!totalComps && (
            <div className="faint" style={{ padding: 16, fontSize: 12, lineHeight: 1.6 }}>
              还没有组件。选中一个图层，在右侧点「设为组件」；也可以在「全部项目」中把项目加入分组并绑定多个共享组件库。
            </div>
          )}
          {comps.length > 0 && (
            <>
              {extLibs.length > 0 && <div className="cv-side-lib-head">本项目组件 · {comps.length}</div>}
              {[...new Set(comps.map((c) => boards.find((b) => b.id === c.board)?.title ?? c.board))].map((g) => (
                <div key={g}>
                  <div className="cv-side-group">{g}</div>
                  {comps
                    .filter((c) => (boards.find((b) => b.id === c.board)?.title ?? c.board) === g)
                    .map((c) => (
                      <div key={c.id} className={`cv-side-item ${selEl && (selEl as HTMLElement).dataset.id === c.id ? 'on' : ''}`} onClick={() => onSelectNode(c.id)}>
                        <span className="cv-comp-ic">
                          <Icon name="component" size={13} />
                        </span>
                        <span className="grow cv-ellipsis" title={c.name}>
                          {c.name.replace(/^◆\s*/, '')}
                        </span>
                        <span className="cv-count" title="实例数">{c.uses}</span>
                      </div>
                    ))}
                </div>
              ))}
            </>
          )}
          {extLibs.map((lib) => (
            <div key={lib.id} style={{ marginTop: 8 }}>
              <div className="cv-side-lib-head">
                <Icon name="component" size={12} />
                <span className="grow cv-ellipsis">{lib.name}</span>
                <span className="cv-count">{lib.components.length}</span>
              </div>
              {!lib.components.length ? (
                <div className="faint" style={{ padding: '4px 12px 8px', fontSize: 11.5 }}>该组件库暂无 reusable 组件</div>
              ) : (
                lib.components.map((c) => (
                  <div
                    key={c.ref}
                    className="cv-side-item"
                    title={`点击复制引用 ${c.ref}`}
                    onClick={() => {
                      navigator.clipboard.writeText(c.ref);
                      setCopiedRef(c.ref);
                      setTimeout(() => setCopiedRef((cur) => (cur === c.ref ? '' : cur)), 1200);
                    }}
                  >
                    <span className="cv-comp-ic">
                      <Icon name="component" size={13} />
                    </span>
                    <span className="grow cv-ellipsis">{c.name.replace(/^◆\s*/, '')}</span>
                    <span className="cv-count">{copiedRef === c.ref ? '已复制' : c.uses}</span>
                    <span
                      className="cv-proj-win"
                      title="在新窗口打开组件库定义"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectNode(c.ref);
                      }}
                    >
                      <Icon name="external" size={12} />
                    </span>
                  </div>
                ))
              )}
            </div>
          ))}
          {!extLibs.length && !projectIsLibrary && (
            <div className="cv-side-lib-tip">
              {projectGroup ? `Team「${projectGroup.name}」暂未绑定组件库` : '未加入 Team'} ·{' '}
              <a href="/?home=1" style={{ color: '#6d28d9', textDecoration: 'none' }}>去配置</a>
            </div>
          )}
        </div>
      ) : (
        <div className="cv-side-list">
          {!comments.length && <div className="faint" style={{ padding: 16, fontSize: 12 }}>还没有批注。按 C 进入批注模式，点画板任意位置留言。</div>}
          {comments.map((c, i) => (
            <div key={c.id} className="cv-side-comment" onClick={() => onOpenComment(c)}>
              <div className="row" style={{ gap: 6 }}>
                <span className="cv-num">{i + 1}</span>
                <span className="faint grow" style={{ fontSize: 11 }}>
                  {boards.find((b) => b.id === c.board)?.title ?? c.board}
                </span>
              </div>
              <div style={{ fontSize: 12, marginTop: 4 }}>{c.text}</div>
            </div>
          ))}
        </div>
      )}
      <div className="cv-side-foot">
        <span className="cv-foot-btn" onClick={() => openSettings('agent')}>
          <Icon name="help" size={14} /> 接入 Agent
        </span>
        <span className="grow" />
        <span className="cv-foot-btn" title="设置（⌘,）" onClick={() => openSettings()}>
          <Icon name="gear" size={14} />
        </span>
        <span className="cv-foot-btn" title="快捷键" onClick={() => openSettings('keys')}>
          <Icon name="keyboard" size={14} />
        </span>
      </div>
    </aside>
  );
}
