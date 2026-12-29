import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { designApi, PORT } from './server';

// 设计稿以 SQLite 存储（<DB_DATA_DIR>/design-board.db），格式为 Pen 式图层节点树
export default defineConfig({
  root: __dirname,
  plugins: [react(), designApi()],
  // 打包进 app 的是编译好的静态页（app/build.sh），运行时不带 vite
  build: { outDir: 'app/.cache/web', emptyOutDir: true, target: 'esnext' },
  server: { port: PORT, watch: { ignored: ['**/projects/**', '**/shots/**', '**/*.db*'] } },
});
