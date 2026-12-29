import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { boards, hOf, isHome, project, wOf } from './project';
import { Home } from './home';
import { Canvas } from './canvas';
import './ui.css';

const q = new URLSearchParams(location.search);

/** 单块画板出错时显示错误，并记到 window.__boardError（写入校验靠它发现渲染错误） */
class Guard extends Component<{ children: ReactNode }, { err?: string }> {
  state: { err?: string } = {};
  static getDerivedStateFromError(e: Error) {
    (window as { __boardError?: string }).__boardError = e.message;
    return { err: e.message };
  }
  render() {
    return this.state.err ? <pre style={{ padding: 40, color: '#d03a3a', whiteSpace: 'pre-wrap' }}>画板渲染出错：{this.state.err}</pre> : this.props.children;
  }
}
const id = q.get('board');
const print = q.get('print');
const hit = boards.find((b) => b.id === id);
const root = createRoot(document.getElementById('root') as HTMLElement);

if (isHome) root.render(<Home />);
else if (q.has('cover')) {
  // 首页封面：渲染第一块画板，并把页数、画板数告诉首页
  parent.postMessage({ p: project.id, boards: boards.length, pages: new Set(boards.map((b) => b.group)).size, w: boards[0] ? wOf(boards[0]) : 1440, h: boards[0] ? hOf(boards[0]) : 900 }, '*');
  const B = boards[0]?.Board;
  root.render(B ? <B /> : null);
} else if (print) {
  // 导出 PDF 用：每块画板一页，页面尺寸跟画板一致
  const ids = print.split(',');
  const list = boards.filter((b) => ids.includes(b.id));
  // 不同高度的画板用具名 @page，每页尺寸跟画板一致
  const sz = (b: (typeof list)[number]) => `${wOf(b)}x${hOf(b)}`;
  const pages = [...new Set(list.map(sz))].map((k) => `@page s${k} { size: ${k.replace('x', 'px ')}px; margin: 0 }`).join(' ');
  root.render(
    <>
      <style>{`${pages} body { background: #fff } .print-page { break-after: page }`}</style>
      {list.map((b) => (
        <div key={b.id} className="print-page" style={{ page: `s${sz(b)}` }}>
            <b.Board />
          </div>
        ))}
    </>,
  );
} else if (hit)
  root.render(
    <Guard>
      <hit.Board />
    </Guard>,
  );
else if (id) root.render(<div style={{ padding: 40, fontSize: 20 }}>找不到画板：{id}（dboard boards {project.id} 查看全部画板）</div>);
else root.render(<Canvas />);
