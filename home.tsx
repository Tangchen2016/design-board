import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryCodeConfig } from './db';
import { Icon } from './icons';
import { Avatar } from './panels';
import { type GroupInfo, type ProjectInfo, projects as initProjects, switchProject } from './project';
import { openSettings, Settings } from './settings';

type Stat = { boards: number; pages: number; w: number; h: number };
type HomeTab = 'projects' | 'libraries';
type PresetMeta = {
  id: string;
  name: string;
  tagline: string;
  category: string;
  swatches: string[];
  themes: string[];
  boardCount: number;
  componentCount: number;
  installed: boolean;
};
const CARD_H = 200;
const CARD_W = 320;

const callApi = (path: string, method = 'GET', data?: unknown) =>
  fetch(`/__api${path}`, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  }).then((r) => r.json());

/** 工作区首页：「项目（按 Team 管理）」与「组件库」清晰分离 */
export function Home() {
  const [tab, setTab] = useState<HomeTab>(() => (new URLSearchParams(location.search).get('tab') === 'libraries' ? 'libraries' : 'projects'));
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [projList, setProjList] = useState<ProjectInfo[]>(initProjects);
  const [presets, setPresets] = useState<PresetMeta[]>([]);
  const [addingPreset, setAddingPreset] = useState('');
  const [defaultPreset, setDefaultPreset] = useState('');
  const [modal, setModal] = useState<'new-group' | 'new-project' | 'new-library' | 'promote-library' | null>(null);
  const [editLibGroup, setEditLibGroup] = useState<GroupInfo | null>(null);
  const [editCodeLib, setEditCodeLib] = useState<ProjectInfo | null>(null);
  const [assignProj, setAssignProj] = useState<ProjectInfo | null>(null);
  const [toast, setToast] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  const importDboardFile = async (file: File) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    const r = await callApi('/project/import-base64', 'POST', { dataBase64: btoa(bin), asLibrary: true });
    if (r.error) return flash(r.error);
    await reload();
    flash(`已导入组件库：${(r.projects ?? []).map((x: { name: string }) => x.name).join('、')}`);
  };

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  };

  const reload = useCallback(async () => {
    const [gs, ps, prs] = await Promise.all([callApi('/groups'), callApi('/projects'), callApi('/library-presets')]);
    if (Array.isArray(gs)) setGroups(gs);
    if (Array.isArray(ps)) setProjList(ps);
    if (Array.isArray(prs)) setPresets(prs);
  }, []);

  const installPreset = async (pr: PresetMeta) => {
    setAddingPreset(pr.id);
    const r = await callApi('/project/create', 'POST', { preset: pr.id, isLibrary: true });
    setAddingPreset('');
    if (r.error) return flash(r.error);
    await reload();
    flash(`已添加内置组件库「${pr.name}」，可到 Team 中绑定复用`);
  };

  useEffect(() => {
    reload();
    const on = (e: MessageEvent) => e.data?.p && setStats((s) => ({ ...s, [e.data.p]: e.data }));
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, [reload]);

  const deleteGroup = async (g: GroupInfo) => {
    const r = await callApi('/group', 'DELETE', { id: g.id });
    if (r.error) return flash(r.error);
    await reload();
    flash(`已删除 Team「${g.name}」（组内项目已移至未分组）`);
  };

  const bizProjects = projList.filter((p) => !p.isLibrary);
  const libProjects = projList.filter((p) => p.isLibrary);
  const ungrouped = bizProjects.filter((p) => !p.groupId);

  const renderProjectCard = (p: ProjectInfo) => {
    const st = stats[p.id];
    return (
      <div key={p.id} className="cv-home-card" onClick={() => switchProject(p.id)}>
        <div className="cv-home-cover">
          <iframe
            title={p.name}
            src={`/?p=${p.id}&cover=1`}
            style={{ width: st?.w ?? 1440, height: st?.h ?? 900, transform: `scale(${Math.max(CARD_W / (st?.w ?? 1440), CARD_H / (st?.h ?? 900))})` }}
          />
        </div>
        <div className="row" style={{ padding: '10px 12px', gap: 8, alignItems: 'center' }}>
          <Avatar id={p.id} name={p.name} size={28} />
          <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <b className="cv-ellipsis">{p.name}</b>
            <span className="faint cv-ellipsis" style={{ fontSize: 12 }}>
              {p.id}
              {st && ` · ${st.pages} 页 · ${st.boards} 画板`}
            </span>
          </div>
          {groups.length > 0 && (
            <span
              className="cv-proj-win"
              title="移动到其他 Team"
              onClick={(e) => {
                e.stopPropagation();
                setAssignProj(p);
              }}
            >
              <Icon name="book" size={14} />
            </span>
          )}
          <span
            className="cv-proj-win"
            title="在新窗口打开"
            onClick={(e) => {
              e.stopPropagation();
              window.open(`/?p=${p.id}&nw=1`, '_blank');
            }}
          >
            <Icon name="external" size={14} />
          </span>
        </div>
      </div>
    );
  };

  const renderLibraryCard = (p: ProjectInfo) => {
    const st = stats[p.id];
    const bound = p.boundGroups ?? [];
    const targets = Object.entries(p.codeConfig?.targets ?? {});
    const hasRuntime = Boolean(p.codeConfig?.runtime?.entry);
    return (
      <div key={p.id} className="cv-home-card cv-home-card-lib" onClick={() => switchProject(p.id)}>
        <div className="cv-home-cover">
          <iframe
            title={p.name}
            src={`/?p=${p.id}&cover=1`}
            style={{ width: st?.w ?? 1440, height: st?.h ?? 900, transform: `scale(${Math.max(CARD_W / (st?.w ?? 1440), CARD_H / (st?.h ?? 900))})` }}
          />
          <span className="cv-lib-tag">
            <Icon name="component" size={11} /> 组件库 · {p.componentCount ?? 0} 个组件
          </span>
        </div>
        <div className="col" style={{ padding: '10px 12px', gap: 8 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <Avatar id={p.id} name={p.name} size={28} />
            <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
              <b className="cv-ellipsis">{p.name}</b>
              <span className="faint cv-ellipsis" style={{ fontSize: 12 }}>
                {p.id} · {p.componentCount ?? 0} 个组件 · 已绑定 {bound.length} 个 Team
              </span>
            </div>
            <span
              className={`cv-proj-win ${targets.length || hasRuntime ? 'lib-on' : ''}`}
              title="配置代码映射（React/Vue）与真实 Runtime"
              onClick={(e) => {
                e.stopPropagation();
                setEditCodeLib(p);
              }}
            >
              <Icon name="code" size={14} />
            </span>
            <span
              className="cv-proj-win"
              title="在新窗口打开组件库"
              onClick={(e) => {
                e.stopPropagation();
                window.open(`/?p=${p.id}&nw=1`, '_blank');
              }}
            >
              <Icon name="external" size={14} />
            </span>
          </div>
          {(targets.length > 0 || hasRuntime || bound.length > 0) && (
            <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
              {hasRuntime && <span className="cv-dev-badge">Live Runtime</span>}
              {targets.map(([tk, cfg]) => (
                <span key={tk} className="cv-team-badge mono" title={`${cfg.framework}: ${cfg.package}`}>
                  {tk}: {cfg.package}
                </span>
              ))}
              {bound.map((g) => (
                <span key={g.id} className="cv-team-badge">{g.name}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="cv-home">
      <div className="cv-home-head">
        <div className="col grow" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 14, alignItems: 'baseline' }}>
            <h1>工作区</h1>
            <div className="cv-home-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'on' : ''} onClick={() => setTab('projects')}>
                项目 <span className="cv-count">{bizProjects.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'libraries'} className={tab === 'libraries' ? 'on lib' : ''} onClick={() => setTab('libraries')}>
                <Icon name="component" size={13} /> 组件库 <span className="cv-count">{libProjects.length}</span>
              </button>
            </div>
          </div>
        </div>
        {tab === 'projects' ? (
          <>
            <button type="button" className="cv-tool" onClick={() => setModal('new-group')}>
              <Icon name="plus" size={15} /> 新建 Team
            </button>
            <button type="button" className="cv-tool" onClick={() => setModal('new-project')}>
              <Icon name="plus" size={15} /> 新建项目
            </button>
          </>
        ) : (
          <>
            <input
              ref={importInputRef}
              type="file"
              accept=".dboard,.db,.sqlite"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) importDboardFile(f);
              }}
            />
            <button type="button" className="cv-tool" onClick={() => (setDefaultPreset(''), setModal('new-library'))}>
              <Icon name="plus" size={15} /> 新建组件库
            </button>
            <button type="button" className="cv-tool" onClick={() => importInputRef.current?.click()}>
              <Icon name="download" size={14} /> 导入 .dboard
            </button>
            {bizProjects.length > 0 && (
              <button type="button" className="cv-tool" onClick={() => setModal('promote-library')}>
                <Icon name="component" size={14} /> 从已有项目转入
              </button>
            )}
          </>
        )}
        <button type="button" className="cv-tool" onClick={() => openSettings()} title="设置（⌘,）">
          <Icon name="gear" /> 设置
        </button>
      </div>
      <Settings />

      {tab === 'projects' ? (
        <>
          {groups.map((g) => {
            const items = bizProjects.filter((p) => p.groupId === g.id);
            return (
              <section key={g.id} className="cv-group-sec">
                <div className="cv-group-head">
                  <div className="col grow" style={{ gap: 4 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <h2 className="cv-group-title">{g.name}</h2>
                      <span className="cv-count mono">{g.id}</span>
                      <span className="cv-count">· {items.length} 个项目</span>
                    </div>
                    {g.description && <span className="muted" style={{ fontSize: 12 }}>{g.description}</span>}
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                      {g.libraries.length ? (
                        g.libraries.map((lib, idx) => (
                          <span
                            key={lib.id}
                            className="cv-lib-pill"
                            onClick={() => switchProject(lib.id)}
                            title={`优先级 #${idx + 1} · 点击打开组件库「${lib.name}」`}
                          >
                            <Icon name="component" size={12} /> {lib.name}
                          </span>
                        ))
                      ) : (
                        <span className="faint" style={{ fontSize: 12 }}>尚未绑定组件库</span>
                      )}
                    </div>
                  </div>
                  <button type="button" className="cv-btn" onClick={() => setEditLibGroup(g)}>
                    配置组件库 ({g.libraries.length})
                  </button>
                  <button type="button" className="cv-btn" style={{ color: '#d03a3a' }} onClick={() => deleteGroup(g)}>
                    删除 Team
                  </button>
                </div>
                {items.length ? (
                  <div className="cv-home-grid">{items.map(renderProjectCard)}</div>
                ) : (
                  <div className="cv-group-empty">该 Team 下还没有项目，可在下方项目卡片点「移动到其他 Team」加入，或点击右上角「新建项目」。</div>
                )}
              </section>
            );
          })}

          <section className="cv-group-sec">
            {groups.length > 0 && (
              <div className="cv-group-head">
                <div className="row grow" style={{ gap: 8 }}>
                  <h2 className="cv-group-title">未分组</h2>
                  <span className="cv-count">· {ungrouped.length} 个项目</span>
                </div>
              </div>
            )}
            <div className="cv-home-grid">{ungrouped.map(renderProjectCard)}</div>
          </section>
        </>
      ) : (
        <>
          {libProjects.length > 0 && (
            <section className="cv-group-sec">
              <div className="cv-group-head">
                <div className="row grow" style={{ gap: 8 }}>
                  <h2 className="cv-group-title">已添加的组件库</h2>
                  <span className="cv-count">· {libProjects.length} 个</span>
                </div>
              </div>
              <div className="cv-home-grid">{libProjects.map(renderLibraryCard)}</div>
            </section>
          )}

          <section className="cv-group-sec">
            <div className="cv-group-head">
              <div className="col grow" style={{ gap: 2 }}>
                <div className="row" style={{ gap: 8 }}>
                  <h2 className="cv-group-title">官方内置组件库</h2>
                  <span className="cv-count">· 一键添加到工作区，支持 Team 多库绑定与明暗双主题</span>
                </div>
              </div>
            </div>
            <div className="cv-preset-grid">
              {presets.map((pr) => (
                <div key={pr.id} className="cv-preset-card">
                  <div className="cv-preset-bar">
                    <div className="cv-preset-swatches">
                      {pr.swatches.map((c, idx) => (
                        <span key={idx} className="cv-preset-sw" style={{ background: c }} />
                      ))}
                    </div>
                    <span className="cv-preset-cat">{pr.category}</span>
                  </div>
                  <div className="col grow" style={{ gap: 6, padding: '14px 16px 12px' }}>
                    <div className="row" style={{ gap: 8 }}>
                      <b style={{ fontSize: 15 }}>{pr.name}</b>
                      <span className="mono faint" style={{ fontSize: 11 }}>{pr.id}</span>
                    </div>
                    <span className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>{pr.tagline}</span>
                    <div className="row faint" style={{ gap: 8, fontSize: 11.5, marginTop: 'auto', paddingTop: 6 }}>
                      <span>{pr.componentCount} 个组件</span>
                      <span>·</span>
                      <span>{pr.boardCount} 块画板</span>
                      <span>·</span>
                      <span>{pr.themes.join(' / ')}</span>
                    </div>
                  </div>
                  <div className="cv-preset-foot">
                    {pr.installed ? (
                      <>
                        <span className="cv-pill ok" style={{ height: 28 }}>已添加</span>
                        <span className="grow" />
                        <button type="button" className="cv-btn" onClick={() => (setDefaultPreset(pr.id), setModal('new-library'))}>
                          派生副本
                        </button>
                        <button type="button" className="cv-btn primary" style={{ height: 30 }} onClick={() => switchProject(pr.id)}>
                          打开
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="cv-btn primary" style={{ height: 30 }} disabled={addingPreset === pr.id} onClick={() => installPreset(pr)}>
                          {addingPreset === pr.id ? '添加中…' : '一键添加到工作区'}
                        </button>
                        <button type="button" className="cv-btn" onClick={() => (setDefaultPreset(pr.id), setModal('new-library'))}>
                          自定义名称…
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {modal === 'new-group' && (
        <NewGroupModal
          onClose={() => setModal(null)}
          onDone={async (name) => {
            setModal(null);
            await reload();
            flash(`已新建 Team「${name}」`);
          }}
        />
      )}
      {modal === 'new-project' && (
        <NewProjectModal
          groups={groups}
          onClose={() => setModal(null)}
          onDone={(id) => switchProject(id)}
        />
      )}
      {modal === 'new-library' && (
        <NewLibraryModal
          presets={presets}
          initialPreset={defaultPreset}
          onClose={() => setModal(null)}
          onDone={(id) => switchProject(id)}
        />
      )}
      {modal === 'promote-library' && (
        <PromoteLibraryModal
          projects={bizProjects}
          onClose={() => setModal(null)}
          onDone={async (name) => {
            setModal(null);
            await reload();
            flash(`已将「${name}」转入组件库`);
          }}
        />
      )}
      {editLibGroup && (
        <GroupLibrariesModal
          group={editLibGroup}
          libraries={libProjects}
          onClose={() => setEditLibGroup(null)}
          onCreateLibrary={() => {
            setEditLibGroup(null);
            setTab('libraries');
            setModal('new-library');
          }}
          onDone={async () => {
            setEditLibGroup(null);
            await reload();
            flash(`已更新「${editLibGroup.name}」绑定的组件库`);
          }}
        />
      )}
      {editCodeLib && (
        <LibraryCodeConfigModal
          lib={editCodeLib}
          onClose={() => setEditCodeLib(null)}
          onDone={async () => {
            setEditCodeLib(null);
            await reload();
            flash(`已更新「${editCodeLib.name}」的代码映射与 Runtime 配置`);
          }}
        />
      )}
      {assignProj && (
        <AssignGroupModal
          proj={assignProj}
          groups={groups}
          onClose={() => setAssignProj(null)}
          onDone={async (label) => {
            setAssignProj(null);
            await reload();
            flash(`已将「${assignProj.name}」移至${label}`);
          }}
        />
      )}
      {toast && <div className="cv-toast cv-ui">{toast}</div>}
    </div>
  );
}

function NewGroupModal({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [desc, setDesc] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    const r = await callApi('/group/create', 'POST', { id: id.trim(), name: name.trim(), description: desc.trim() });
    if (r.error) return setErr(r.error);
    onDone(name.trim() || id.trim());
  };
  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 12 }}>
          <b className="grow" style={{ fontSize: 16 }}>新建 Team</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <div className="col" style={{ gap: 10 }}>
          <label className="field">
            <span className="label">Team 名称</span>
            <input className="cv-input" placeholder="如 企业应用组" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span className="label">Team ID（小写字母、数字和 -）</span>
            <input className="cv-input mono" placeholder="如 ee-apps" value={id} onChange={(e) => setId(e.target.value.toLowerCase())} />
          </label>
          <label className="field">
            <span className="label">说明（可选）</span>
            <input className="cv-input" placeholder="如 共享基础组件库与业务区块库" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          </label>
          {err && <span style={{ color: '#d03a3a', fontSize: 12 }}>{err}</span>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="cv-btn" onClick={onClose}>取消</button>
            <button type="button" className="cv-btn primary" onClick={submit}>创建 Team</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function NewProjectModal({ groups, onClose, onDone }: { groups: GroupInfo[]; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [groupId, setGroupId] = useState<string | null>(groups[0]?.id ?? null);
  const [err, setErr] = useState('');
  const submit = async () => {
    const r = await callApi('/project/create', 'POST', { id: id.trim(), name: name.trim(), groupId, isLibrary: false });
    if (r.error) return setErr(r.error);
    onDone(id.trim());
  };
  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 12 }}>
          <b className="grow" style={{ fontSize: 16 }}>新建项目</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <div className="col" style={{ gap: 10 }}>
          <label className="field">
            <span className="label">项目名称</span>
            <input className="cv-input" placeholder="如 采购门户" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span className="label">项目 ID（小写字母、数字和 -）</span>
            <input className="cv-input mono" placeholder="如 pur-portal" value={id} onChange={(e) => setId(e.target.value.toLowerCase())} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          </label>
          {groups.length > 0 && (
            <div className="field">
              <span className="label">所属 Team</span>
              <div className="cv-pill-list">
                <button type="button" className={`cv-choice ${groupId === null ? 'on' : ''}`} onClick={() => setGroupId(null)}>未分组</button>
                {groups.map((g) => (
                  <button type="button" key={g.id} className={`cv-choice ${groupId === g.id ? 'on' : ''}`} onClick={() => setGroupId(g.id)}>
                    {g.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {err && <span style={{ color: '#d03a3a', fontSize: 12 }}>{err}</span>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="cv-btn" onClick={onClose}>取消</button>
            <button type="button" className="cv-btn primary" onClick={submit}>创建并打开</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function NewLibraryModal({
  presets,
  initialPreset,
  onClose,
  onDone,
}: {
  presets: PresetMeta[];
  initialPreset: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [preset, setPreset] = useState(initialPreset);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    const r = await callApi('/project/create', 'POST', {
      id: id.trim(),
      name: name.trim(),
      isLibrary: true,
      ...(preset ? { preset } : {}),
    });
    if (r.error) return setErr(r.error);
    onDone(r.id ?? id.trim());
  };
  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 6 }}>
          <b className="grow" style={{ fontSize: 16 }}>新建组件库</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
          选择起步模板创建独立共享组件库，支持基于官方预设派生为团队定制版本。
        </p>
        <div className="col" style={{ gap: 10 }}>
          <div className="field">
            <span className="label">起步模板</span>
            <div className="cv-pill-list">
              <button type="button" className={`cv-choice ${preset === '' ? 'on' : ''}`} onClick={() => setPreset('')}>
                空白组件库
              </button>
              {presets.map((pr) => (
                <button type="button" key={pr.id} className={`cv-choice ${preset === pr.id ? 'on' : ''}`} onClick={() => setPreset(pr.id)}>
                  {pr.name}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span className="label">组件库名称</span>
            <input className="cv-input" placeholder={preset ? `如 企业版 ${presets.find((x) => x.id === preset)?.name ?? preset}` : '如 基础组件库 / 图标库'} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span className="label">组件库 ID（引用前缀，小写字母、数字和 -）</span>
            <input className="cv-input mono" placeholder={preset ? `如 my-${preset}` : '如 ui-kit'} value={id} onChange={(e) => setId(e.target.value.toLowerCase())} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          </label>
          {err && <span style={{ color: '#d03a3a', fontSize: 12 }}>{err}</span>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="cv-btn" onClick={onClose}>取消</button>
            <button type="button" className="cv-btn primary" onClick={submit}>创建并打开</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PromoteLibraryModal({ projects, onClose, onDone }: { projects: ProjectInfo[]; onClose: () => void; onDone: (name: string) => void }) {
  const pick = async (p: ProjectInfo) => {
    const r = await callApi('/project/library', 'POST', { p: p.id, isLibrary: true });
    if (!r.error) onDone(p.name);
  };
  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 6 }}>
          <b className="grow" style={{ fontSize: 15 }}>从已有项目转入组件库</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
          选择包含可复用组件的设计稿项目，将其作为共享组件库供各个 Team 绑定。
        </p>
        <div className="cv-lib-pick-list">
          {projects.map((p) => (
            <div key={p.id} className="cv-lib-pick-item" onClick={() => pick(p)}>
              <Avatar id={p.id} name={p.name} size={22} />
              <div className="col grow" style={{ gap: 0, minWidth: 0 }}>
                <span className="cv-ellipsis">{p.name}</span>
                <span className="faint mono" style={{ fontSize: 11 }}>{p.id}</span>
              </div>
              <span className="faint" style={{ fontSize: 11.5 }}>{p.componentCount ?? 0} 个组件</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 为 Team 绑定多个组件库，只展示组件库列表，并支持调整优先级 */
function GroupLibrariesModal({
  group,
  libraries,
  onClose,
  onCreateLibrary,
  onDone,
}: {
  group: GroupInfo;
  libraries: ProjectInfo[];
  onClose: () => void;
  onCreateLibrary: () => void;
  onDone: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => group.libraries.map((l) => l.id));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const toggle = (pid: string) => setSelected((cur) => (cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]));
  const move = (idx: number, delta: number) => {
    const next = [...selected];
    const target = idx + delta;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setSelected(next);
  };
  const save = async () => {
    setSaving(true);
    const r = await callApi('/group/libraries', 'POST', { groupId: group.id, libraries: selected });
    setSaving(false);
    if (r.error) return setErr(r.error);
    onDone();
  };

  const libMap = new Map(libraries.map((p) => [p.id, p]));

  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 4 }}>
          <b className="grow" style={{ fontSize: 16 }}>配置组件库 · {group.name}</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
          勾选要绑定到该 Team 的组件库（支持多选）。组内项目可通过 <code className="mono">库id:组件id</code> 复用组件，组件库修改实时同步。
        </p>

        {selected.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div className="faint" style={{ fontSize: 11, marginBottom: 6 }}>已绑定顺序（同名短引用与默认变量靠前优先）</div>
            <div className="col" style={{ gap: 4 }}>
              {selected.map((id, i) => {
                const p = libMap.get(id);
                return (
                  <div key={id} className="cv-lib-order-row">
                    <span className="mono faint" style={{ width: 20 }}>#{i + 1}</span>
                    <span className="cv-comp-ic"><Icon name="component" size={13} /></span>
                    <b className="grow cv-ellipsis">{p?.name ?? id}</b>
                    <span className="mono faint" style={{ fontSize: 11 }}>{id}</span>
                    <button type="button" className="btn sm" disabled={i === 0} onClick={() => move(i, -1)}>上移</button>
                    <button type="button" className="btn sm" disabled={i === selected.length - 1} onClick={() => move(i, 1)}>下移</button>
                    <button type="button" className="btn sm" onClick={() => toggle(id)}>移除</button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="row" style={{ marginBottom: 6 }}>
          <span className="faint grow" style={{ fontSize: 11 }}>可用组件库 ({libraries.length})</span>
          <button type="button" className="cv-dev-copy" onClick={onCreateLibrary}>+ 新建组件库</button>
        </div>
        {libraries.length ? (
          <div className="cv-lib-pick-list">
            {libraries.map((p) => {
              const on = selected.includes(p.id);
              return (
                <div key={p.id} className={`cv-lib-pick-item ${on ? 'on' : ''}`} onClick={() => toggle(p.id)}>
                  <span className={`cv-checkbox ${on ? 'on' : ''}`}>{on && <Icon name="check" size={12} />}</span>
                  <Avatar id={p.id} name={p.name} size={22} />
                  <div className="col grow" style={{ gap: 0, minWidth: 0 }}>
                    <span className="cv-ellipsis">{p.name}</span>
                    <span className="faint mono" style={{ fontSize: 11 }}>{p.id}</span>
                  </div>
                  <span className="faint" style={{ fontSize: 11.5 }}>{p.componentCount ?? 0} 个组件</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cv-group-empty" style={{ textAlign: 'center' }}>
            还没有可用的组件库，先点击右上角「+ 新建组件库」创建一个吧。
          </div>
        )}

        {err && <div style={{ color: '#d03a3a', fontSize: 12, marginTop: 8 }}>{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
          <button type="button" className="cv-btn" onClick={onClose}>取消</button>
          <button type="button" className="cv-btn primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存绑定'}</button>
        </div>
      </div>
    </div>
  );
}

function LibraryCodeConfigModal({ lib, onClose, onDone }: { lib: ProjectInfo; onClose: () => void; onDone: () => void }) {
  const init = lib.codeConfig;
  const [reactPkg, setReactPkg] = useState(init?.targets?.react?.package ?? '');
  const [reactDocs, setReactDocs] = useState(init?.targets?.react?.docsUrl ?? '');
  const [vuePkg, setVuePkg] = useState(init?.targets?.vue?.package ?? '');
  const [vueDocs, setVueDocs] = useState(init?.targets?.vue?.docsUrl ?? '');
  const [defaultTarget, setDefaultTarget] = useState(init?.defaultTarget ?? 'react');
  const [runtimeEntry, setRuntimeEntry] = useState(init?.runtime?.entry ?? '');
  const [runtimeCss, setRuntimeCss] = useState(init?.runtime?.css ?? '');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const uploadAsset = async (file: File, targetPath: string, setter: (v: string) => void) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    const r = await callApi('/asset', 'POST', { p: lib.id, path: targetPath, dataBase64: btoa(bin) });
    if (r.error) setErr(r.error);
    else setter(targetPath);
  };

  const save = async () => {
    const targets: LibraryCodeConfig['targets'] = {};
    if (reactPkg.trim()) targets.react = { package: reactPkg.trim(), framework: 'react', ...(reactDocs.trim() ? { docsUrl: reactDocs.trim() } : {}) };
    if (vuePkg.trim()) targets.vue = { package: vuePkg.trim(), framework: 'vue', ...(vueDocs.trim() ? { docsUrl: vueDocs.trim() } : {}) };
    const codeConfig: LibraryCodeConfig = {
      defaultTarget: targets[defaultTarget] ? defaultTarget : (Object.keys(targets)[0] ?? 'react'),
      targets,
      ...(runtimeEntry.trim() ? { runtime: { entry: runtimeEntry.trim(), ...(runtimeCss.trim() ? { css: runtimeCss.trim() } : {}) } } : {}),
    };
    setSaving(true);
    const r = await callApi('/library/code-config', 'POST', { p: lib.id, codeConfig });
    setSaving(false);
    if (r.error) return setErr(r.error);
    onDone();
  };

  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 4 }}>
          <b className="grow" style={{ fontSize: 16 }}>代码映射与真实 Runtime · {lib.name}</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
          一套设计稿可同时映射多个框架代码包（如 React / Vue），并指定 1 套基准 ESM Runtime Bundle 在画布中实时渲染真实组件。
        </p>

        <div className="col" style={{ gap: 10 }}>
          <div className="cv-set-sub" style={{ marginTop: 0 }}>多框架 Code Targets（Dev Mode 与 Agent 代码生成）</div>
          <div className="row" style={{ gap: 8 }}>
            <label className="field grow">
              <span className="label">React 包名（如 antd / @bilibili/ee-design）</span>
              <input className="cv-input mono" placeholder="antd" value={reactPkg} onChange={(e) => setReactPkg(e.target.value)} />
            </label>
            <label className="field grow">
              <span className="label">文档链接（可选）</span>
              <input className="cv-input" placeholder="https://ant.design/components" value={reactDocs} onChange={(e) => setReactDocs(e.target.value)} />
            </label>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <label className="field grow">
              <span className="label">Vue 包名（如 ant-design-vue / element-plus）</span>
              <input className="cv-input mono" placeholder="ant-design-vue" value={vuePkg} onChange={(e) => setVuePkg(e.target.value)} />
            </label>
            <label className="field grow">
              <span className="label">文档链接（可选）</span>
              <input className="cv-input" placeholder="https://antdv.com/components" value={vueDocs} onChange={(e) => setVueDocs(e.target.value)} />
            </label>
          </div>
          <div className="field">
            <span className="label">默认交付框架</span>
            <div className="cv-pill-list">
              {(['react', 'vue'] as const).map((fw) => (
                <button type="button" key={fw} className={`cv-choice ${defaultTarget === fw ? 'on' : ''}`} onClick={() => setDefaultTarget(fw)}>
                  {fw === 'react' ? 'React' : 'Vue'}
                </button>
              ))}
            </div>
          </div>

          <div className="cv-set-sub">基准真实渲染 Runtime（可选 · 用于画布 L1 真实组件渲染）</div>
          <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <label className="field grow">
              <span className="label">ESM Bundle 路径或 URL</span>
              <input className="cv-input mono" placeholder="runtime/bundle.js 或 http://127.0.0.1:..." value={runtimeEntry} onChange={(e) => setRuntimeEntry(e.target.value)} />
            </label>
            <label className="cv-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
              上传 .js
              <input type="file" accept=".js,.mjs" hidden onChange={(e) => e.target.files?.[0] && uploadAsset(e.target.files[0], 'runtime/bundle.js', setRuntimeEntry)} />
            </label>
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <label className="field grow">
              <span className="label">样式表 CSS 路径或 URL（可选）</span>
              <input className="cv-input mono" placeholder="runtime/bundle.css" value={runtimeCss} onChange={(e) => setRuntimeCss(e.target.value)} />
            </label>
            <label className="cv-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
              上传 .css
              <input type="file" accept=".css" hidden onChange={(e) => e.target.files?.[0] && uploadAsset(e.target.files[0], 'runtime/bundle.css', setRuntimeCss)} />
            </label>
          </div>
        </div>

        {err && <div style={{ color: '#d03a3a', fontSize: 12, marginTop: 8 }}>{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
          <button type="button" className="cv-btn" onClick={onClose}>取消</button>
          <button type="button" className="cv-btn primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存配置'}</button>
        </div>
      </div>
    </div>
  );
}

function AssignGroupModal({ proj, groups, onClose, onDone }: { proj: ProjectInfo; groups: GroupInfo[]; onClose: () => void; onDone: (label: string) => void }) {
  const pick = async (gid: string | null, label: string) => {
    const r = await callApi('/project/group', 'POST', { p: proj.id, groupId: gid });
    if (!r.error) onDone(label);
  };
  return (
    <div className="cv-mask cv-ui" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 10 }}>
          <b className="grow" style={{ fontSize: 15 }}>移动「{proj.name}」到 Team</b>
          <span className="cv-proj-win" onClick={onClose}><Icon name="close" size={16} /></span>
        </div>
        <div className="col" style={{ gap: 6 }}>
          <div className={`cv-lib-pick-item ${!proj.groupId ? 'on' : ''}`} onClick={() => pick(null, '「未分组」')}>
            <span className="grow">未分组</span>
            {!proj.groupId && <Icon name="check" size={14} />}
          </div>
          {groups.map((g) => (
            <div key={g.id} className={`cv-lib-pick-item ${proj.groupId === g.id ? 'on' : ''}`} onClick={() => pick(g.id, `Team「${g.name}」`)}>
              <div className="col grow" style={{ gap: 2 }}>
                <span>{g.name}</span>
                <span className="faint" style={{ fontSize: 11 }}>
                  {g.libraries.length ? `已绑定组件库：${g.libraries.map((l) => l.name).join('、')}` : '未绑定组件库'}
                </span>
              </div>
              {proj.groupId === g.id && <Icon name="check" size={14} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
