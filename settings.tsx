import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AgentPane, KeysPane, UsagePane } from './help';
import { Icon, type IconName } from './icons';

/** 本机设置：存 localStorage，所有窗口共用 */
const DEF = { bg: 'gray', start: 'last', scale: '2', titles: 'on' };
type Key = keyof typeof DEF;
const KEY = 'design-board.settings';
export const settings: typeof DEF = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };

const BG: Record<string, string> = { gray: '#eceef1', light: '#f7f8fa', dark: '#26282c' };
export const applySettings = () => {
  document.documentElement.style.setProperty('--cv-bg', BG[settings.bg] ?? BG.gray);
  document.documentElement.classList.toggle('cv-dark', settings.bg === 'dark');
  document.documentElement.classList.toggle('cv-notitle', settings.titles === 'off');
};
applySettings();

const ROWS: { k: Key; label: string; desc: string; opts: [string, string][] }[] = [
  { k: 'bg', label: '画布背景', desc: '画板之外的底色，深色适合看浅色稿', opts: [['gray', '浅灰'], ['light', '近白'], ['dark', '深色']] },
  { k: 'titles', label: '画板标题', desc: '画布上每块画板左上角的标题和 id', opts: [['on', '显示'], ['off', '隐藏']] },
  { k: 'start', label: '打开 app 时', desc: '新窗口和启动时先进哪里', opts: [['last', '上次的项目'], ['home', '全部项目']] },
  { k: 'scale', label: '导出 PNG 倍率', desc: '倍率越高越清晰，文件也越大', opts: [['1', '1x'], ['2', '2x'], ['3', '3x']] },
];

export type Tab = 'general' | 'agent' | 'usage' | 'keys';
const TABS: [Tab, string, IconName][] = [
  ['general', '通用', 'gear'],
  ['agent', 'Agent', 'spark'],
  ['usage', '用法', 'book'],
  ['keys', '快捷键', 'keyboard'],
];

/** 设计稿目录：显示当前路径，app 里可以换（由原生外壳弹选择框，见 app/runtime.swift） */
function DataDir() {
  const [d, setD] = useState<{ path: string; app: boolean } | null>(null);
  useEffect(() => {
    fetch('/__data-dir')
      .then((r) => r.json())
      .then(setD, () => undefined);
  }, []);
  const native = (window as { webkit?: { messageHandlers?: { db?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.db;
  return (
    <div className="cv-set-row">
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span>设计稿目录</span>
        <span className="faint mono cv-ellipsis" style={{ fontSize: 12 }} title={d?.path}>
          {d?.path.replace(/^\/Users\/[^/]+/, '~') ?? '…'}
        </span>
      </div>
      {d?.app && native ? (
        <button type="button" className="cv-btn" onClick={() => native.postMessage('pick-dir')}>
          更改…
        </button>
      ) : (
        <span className="faint" style={{ fontSize: 12 }}>
          {d && !d.app ? '开发模式' : ''}
        </span>
      )}
    </div>
  );
}

function General() {
  const [, bump] = useState(0);
  const set = (k: Key, v: string) => {
    settings[k] = v;
    localStorage.setItem(KEY, JSON.stringify(settings));
    applySettings();
    bump((n) => n + 1);
  };
  return (
    <>
      <h2 className="cv-set-h">通用</h2>
      <p className="cv-set-p">设置只存在本机，所有窗口共用，改了立即生效。</p>
      <DataDir />
      {ROWS.map((r) => (
        <div key={r.k} className="cv-set-row">
          <div className="col grow" style={{ gap: 2 }}>
            <span>{r.label}</span>
            <span className="faint" style={{ fontSize: 12 }}>
              {r.desc}
            </span>
          </div>
          <div className="seg">
            {r.opts.map(([v, t]) => (
              <div key={v} className={`seg-item ${settings[r.k] === v ? 'on' : ''}`} onClick={() => set(r.k, v)}>
                {t}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/** 设置弹层（仿 Pen：左侧导航、右侧内容）。侧栏按钮、首页按钮、app 菜单 ⌘, 都发 db-settings 事件打开 */
export function Settings(ctx: { project?: string; page?: string; board?: string }) {
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<Tab | undefined>).detail ?? 'general');
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setTab(null);
    const cmd = (e: KeyboardEvent) => e.metaKey && e.key === ',' && (e.preventDefault(), setTab('general'));
    addEventListener('db-settings', on);
    addEventListener('keydown', esc);
    addEventListener('keydown', cmd);
    return () => {
      removeEventListener('db-settings', on);
      removeEventListener('keydown', esc);
      removeEventListener('keydown', cmd);
    };
  }, []);
  if (!tab) return null;
  return createPortal(
    <div className="cv-mask cv-ui" onClick={() => setTab(null)}>
      <div className="cv-set" onClick={(e) => e.stopPropagation()}>
        <nav className="cv-set-nav">
          <b className="cv-set-title">设置</b>
          {TABS.map(([k, t, ic]) => (
            <div key={k} className={`cv-set-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
              <Icon name={ic} /> {t}
            </div>
          ))}
          <span className="grow" />
          <span className="faint" style={{ fontSize: 11, padding: '0 10px' }}>
            Design Board · Pen 式图层设计稿
          </span>
        </nav>
        <div className="cv-set-body">
          <span className="cv-proj-win cv-set-close" onClick={() => setTab(null)}>
            <Icon name="close" size={16} />
          </span>
          {tab === 'general' && <General />}
          {tab === 'agent' && <AgentPane />}
          {tab === 'usage' && <UsagePane {...ctx} />}
          {tab === 'keys' && <KeysPane />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
export const openSettings = (tab?: Tab) => dispatchEvent(new CustomEvent('db-settings', { detail: tab }));
