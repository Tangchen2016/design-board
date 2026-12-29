import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';

/** 设置里的 Agent / 用法 / 快捷键三页 */
type Agent = { name: string; ok: boolean; path: string; found: boolean };
const META: Record<string, { icon: IconName; desc: string }> = {
  'Claude Code': { icon: 'spark', desc: 'Anthropic 的命令行 Agent，装好 skill 后在任何项目里都能画稿、改稿' },
  Codex: { icon: 'code', desc: 'OpenAI 的命令行 Agent，同一份 skill，用法一样' },
  Antigravity: { icon: 'rocket', desc: 'Google 的 Agent IDE' },
  'Gemini CLI': { icon: 'code', desc: 'Google 的命令行 Agent' },
};

export function AgentPane() {
  const [list, setList] = useState<Agent[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = (method = 'GET') => {
    setBusy(method === 'POST');
    return fetch('/__agents', { method })
      .then((r) => r.json())
      .then((r) => (r.error ? setErr(r.error) : (setList(r), setErr(''))))
      .catch(() => setErr('连不上 Design Board 服务，请稍后再试'))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <h2 className="cv-set-h">接入你的 Agent</h2>
      <p className="cv-set-p">给 Claude Code、Codex、Antigravity 装上 design-board skill 和 dboard 命令，之后在任何项目里说「画设计稿」「改画板」「处理批注」，Agent 就会通过 dboard 操作 app。每次改动 app 先校验再写入，记在左侧「历史」里，可以随时撤销。</p>
      {list?.some((a) => a.found && !a.ok) && (
        <button type="button" className="cv-btn primary" onClick={() => load('POST')} disabled={busy}>
          {busy ? '安装中…' : '一键安装到全部 Agent'}
        </button>
      )}
      <div className="cv-set-sub">Agent</div>
      {list?.filter((a) => a.name !== 'dboard').map((a) => {
        const m = META[a.name] ?? { icon: 'terminal', desc: '' };
        const [cls, label] = a.ok ? ['ok', '已接入'] : a.found ? ['', '未接入'] : ['', '未检测到'];
        return (
          <div key={a.name} className="cv-prov">
            <span className="cv-prov-ic">
              <Icon name={m.icon} size={20} />
            </span>
            <div className="col grow" style={{ gap: 2 }}>
              <b>{a.name}</b>
              <span className="faint">{a.ok ? `skill · ${a.path.replace(/^\/Users\/[^/]+/, '~')}` : m.desc}</span>
            </div>
            {a.found && !a.ok && (
              <button type="button" className="cv-btn" onClick={() => load('POST')} disabled={busy}>
                安装
              </button>
            )}
            <span className={`cv-pill ${cls}`}>{label}</span>
          </div>
        );
      })}
      {list
        ?.filter((a) => a.name === 'dboard')
        .map((a) => (
          <div key="cli" className="cv-prov">
            <span className="cv-prov-ic">
              <Icon name="terminal" size={20} />
            </span>
            <div className="col grow" style={{ gap: 2 }}>
              <b>命令行 dboard</b>
              <span className="faint">{a.ok ? `${a.path.replace(/^\/Users\/[^/]+/, '~')} · 其他 Agent 先跑一下 dboard 就会用` : 'skill 靠它查画板、截图、类型检查，其他 Agent 也能直接用'}</span>
            </div>
            {!a.ok && (
              <button type="button" className="cv-btn" onClick={() => load('POST')} disabled={busy}>
                安装
              </button>
            )}
            <span className={`cv-pill ${a.ok ? 'ok' : ''}`}>{a.ok ? '已安装' : '未安装'}</span>
          </div>
        ))}
      {!list && !err && <span className="faint">检查中…</span>}
      {err && <span style={{ color: '#d03a3a' }}>{err}</span>}
      <p className="cv-set-p" style={{ marginTop: 8 }}>
        skill 和 dboard 都指向 Design Board 自带的工具，app 更新后自动跟着更新。
      </p>
    </>
  );
}

export function UsagePane({ project, page, board }: { project?: string; page?: string; board?: string }) {
  const [copied, setCopied] = useState('');
  const at = project ? `设计稿 ${project} 项目` : '设计稿 <项目>';
  const pg = page ? `「${page}」页` : '「<页面>」页';
  const prompts: [string, string][] = [
    ['新增画板', `在${at}的${pg}加一块画板：<画什么、有哪些状态>`],
    ['修改画板', `改一下${at}的「${board ?? '<画板名>'}」：<要改什么>`],
    ['处理批注', `处理一下${at}的批注`],
    ['检查对齐', `检查${at}${pg}有没有没对齐、溢出或折行的地方并修掉`],
    ['照截图还原', `照这张截图在${at}的${pg}画一块：<贴图>`],
  ];
  const copy = (k: string, t: string) => {
    navigator.clipboard.writeText(t);
    setCopied(k);
    setTimeout(() => setCopied(''), 1200);
  };
  return (
    <>
      <h2 className="cv-set-h">怎么跟 Agent 配合</h2>
      <p className="cv-set-p">Agent 负责画和改，你在这里看、批注、微调。下面的说法带上了当前项目和页面，点一下复制。</p>
      <div className="cv-set-sub">常用说法</div>
      {prompts.map(([k, t]) => (
        <div key={k} className="cv-prov cv-prompt" onClick={() => copy(k, t)}>
          <div className="col grow" style={{ gap: 2 }}>
            <b>{k}</b>
            <span className="muted">{t}</span>
          </div>
          <span className={`cv-pill ${copied === k ? 'ok' : ''}`}>{copied === k ? '已复制' : '复制'}</span>
        </div>
      ))}
      <div className="cv-set-sub">配合方式</div>
      <ul className="cv-help-list">
        <li>
          <b>历史</b>：Agent 改完 app 会跳到那块画板并提示是谁改的；左侧「历史」能看到每次改动，点「撤销」回到那之前。
        </li>
        <li>
          <b>批注</b>：按 C 在画板上点一下留言，再让 Agent「处理批注」。
        </li>
        <li>
          <b>定位</b>：说清项目、页面和画板标题，Agent 用 dboard 就能找到。
        </li>
        <li>
          <b>小改自己来</b>：双击改文字、拖图层调顺序、右侧面板改尺寸 / 布局 / 颜色，都记进历史，⌘Z 撤销；大改让 Agent 来。
        </li>
        <li>
          <b>Design / Dev 模式</b>：按 ⇧D 或点底部切换栏进入 Dev 模式（绿色选框）：只读防误改，选中后悬停自动测距，右侧可直接复制 CSS / Tailwind / JSON、设计变量 Tokens、文案、SVG 与图片资源。
        </li>
        <li>
          <b>组件库</b>：左侧「组件」页签是这个项目的组件，点一下跳到定义；改组件，所有实例一起变。选中实例里的文字直接改，只影响这一处。
        </li>
        <li>
          <b>风格</b>：底部工具栏「风格」切换浅色 / 深色等预览，颜色用了变量的地方会跟着变。
        </li>
        <li>
          <b>多个项目</b>：项目菜单里点新窗口图标或 ⌘N，每个窗口看一个项目。
        </li>
      </ul>
    </>
  );
}

const KEYS: [string, string][] = [
  ['⇧D', '切换 Design / Dev 模式'],
  ['V', '选择'],
  ['C', '批注'],
  ['P', '演示'],
  ['双击文字', '直接改字（Design 模式）'],
  ['按住 Alt', '测量间距（Dev 模式自动测距）'],
  ['⌘Z', '撤销上一次改动'],
  ['⌥↑ / ⌥↓', '切换页面'],
  ['⌘0 / ⇧1', '100% / 适应'],
  ['⌘\\', '隐藏两侧面板'],
  ['⌘N', '新窗口'],
  ['⌘,', '设置'],
];
export function KeysPane() {
  return (
    <>
      <h2 className="cv-set-h">快捷键</h2>
      <div className="cv-keys">
        {KEYS.map(([k, t]) => (
          <div key={k} className="cv-key-row">
            <span className="grow">{t}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
      </div>
    </>
  );
}
