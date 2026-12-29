import { useEffect, useState } from 'react';
import { boards, hOf, wOf } from './project';
import { Icon } from './icons';

/** 演示模式：一屏一块，←/→ 翻页，Esc 退出 */
export function Present({ start, onClose }: { start: number; onClose: () => void }) {
  const [i, setI] = useState(Math.max(0, start));
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' || e.key === ' ') setI((n) => Math.min(boards.length - 1, n + 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
    };
    const onResize = () => setSize({ w: innerWidth, h: innerHeight });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose]);
  const b = boards[i];
  const h = hOf(b);
  const w = wOf(b);
  const s = Math.min((size.w - 48) / w, (size.h - 88) / h);
  return (
    <div className="present">
      <div style={{ width: w * s, height: h * s }}>
        <div style={{ transform: `scale(${s})`, transformOrigin: '0 0' }}>
          <b.Board />
        </div>
      </div>
      <div className="present-bar">
        <button type="button" className="cv-tool" onClick={() => setI(Math.max(0, i - 1))}>
          <Icon name="left" />
        </button>
        <span>
          {b.group} / {b.title}
        </span>
        <span className="faint mono">
          {i + 1} / {boards.length}
        </span>
        <button type="button" className="cv-tool" onClick={() => setI(Math.min(boards.length - 1, i + 1))}>
          <Icon name="right" />
        </button>
        <button type="button" className="cv-tool" onClick={onClose}>
          退出 Esc
        </button>
      </div>
    </div>
  );
}
