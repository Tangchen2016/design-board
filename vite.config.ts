import react from '@vitejs/plugin-react';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { designApi, PORT } from './server';

// 设计稿是 Pen 式图层（节点树），见 projects/<id>/design.json 和 boards/
export default defineConfig({
  root: __dirname,
  plugins: [react(), designApi()],
  // app 里 projects 是软链到用户的设计稿目录：按软链路径解析，画板里 ../../../project、react 等导入才找得到
  resolve: { preserveSymlinks: lstatSync(join(__dirname, 'projects'), { throwIfNoEntry: false })?.isSymbolicLink() ?? false },
  // 打包进 app 的是编译好的静态页（app/build.sh），运行时不带 vite
  build: { outDir: 'app/.cache/web', emptyOutDir: true, target: 'esnext' },
  server: { port: PORT, watch: { ignored: ['**/comments.json', '**/shots/**'] } },
});
