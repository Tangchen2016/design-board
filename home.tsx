import { useEffect, useState } from 'react';
import { Avatar } from './panels';
import { openSettings, Settings } from './settings';
import { projects, switchProject } from './project';
import { Icon } from './icons';

type Stat = { boards: number; pages: number; w: number; h: number };
const CARD_H = 200;
const CARD_W = 320;

/** 项目首页：所有项目的封面卡片，点进去打开项目 */
export function Home() {
  const [stats, setStats] = useState<Record<string, Stat>>({});
  useEffect(() => {
    const on = (e: MessageEvent) => e.data?.p && setStats((s) => ({ ...s, [e.data.p]: e.data }));
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, []);
  return (
    <div className="cv-home">
      <div className="cv-home-head">
        <div className="col grow" style={{ gap: 4 }}>
          <span className="faint">Design Board</span>
          <h1>全部项目</h1>
        </div>
        <button type="button" className="cv-tool" onClick={() => openSettings()} title="设置（⌘,）">
          <Icon name="gear" /> 设置
        </button>
      </div>
      <Settings />
      <div className="cv-home-grid">
        {projects.map((p) => {
          const st = stats[p.id];
          return (
            <div key={p.id} className="cv-home-card" onClick={() => switchProject(p.id)}>
              <div className="cv-home-cover">
                {/* ponytail: 封面用 iframe 隔离各项目样式；项目多了再换成导出的静态缩略图 */}
                <iframe title={p.name} src={`/?p=${p.id}&cover=1`} style={{ width: st?.w ?? 1440, height: st?.h ?? 900, transform: `scale(${Math.max(CARD_W / (st?.w ?? 1440), CARD_H / (st?.h ?? 900))})` }} />
              </div>
              <div className="row" style={{ padding: '10px 12px', gap: 8, alignItems: 'center' }}>
                <Avatar id={p.id} name={p.name} size={28} />
                <div className="col grow" style={{ gap: 2 }}>
                  <b>{p.name}</b>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {p.id}
                    {st && ` · ${st.pages} 个页面 · ${st.boards} 块画板`}
                  </span>
                </div>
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
        })}
      </div>
    </div>
  );
}
