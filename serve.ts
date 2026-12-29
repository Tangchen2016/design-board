// 打包后的服务入口：纯 Node，不要 vite。静态页面在 web/（vite build 产物），接口同 server.ts
// 用法：node server.mjs（在工具根目录下）
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { PORT, routes, trusted } from './server';
import { ROOT } from './store';

const WEB = join(ROOT, 'web');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2' };

/** 只认根目录下的文件，挡掉 ../ */
const file = (base: string, path: string) => {
  let p: string;
  try {
    p = decodeURIComponent(path);
  } catch {
    return null; // 网址编码不合法
  }
  const f = join(base, normalize(p).replace(/^(\.\.[/\\])+/, ''));
  return f.startsWith(base) && existsSync(f) && statSync(f).isFile() ? f : null;
};

createServer((req, res) => {
  const path = URL.parse(req.url ?? '/', 'http://x')?.pathname ?? '/';
  for (const [prefix, h] of routes) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      req.url = (req.url ?? '').slice(prefix.length) || '/';
      if (req.url.startsWith('?')) req.url = `/${req.url}`;
      return h(req, res);
    }
  }
  // 设计稿里的图片：/projects/<项目>/images/<文件>
  const f = path.startsWith('/projects/') ? file(ROOT, path) : (file(WEB, path) ?? join(WEB, 'index.html'));
  if (f && path.startsWith('/projects/') && !trusted(req)) {
    res.statusCode = 403;
    return res.end();
  }
  if (!f) {
    res.statusCode = 404;
    return res.end();
  }
  res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
  if (req.method === 'HEAD') return res.end();
  createReadStream(f).on('error', () => res.destroy()).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`Design Board http://localhost:${PORT}`));
