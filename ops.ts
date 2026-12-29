// 操作脚本在单独的受限进程里跑（server.ts 的 runScript 启动）：只能读这个项目的目录，不能写文件、起进程
// node:vm 本身不是安全边界，脚本能拿到宿主的 process，所以靠 Node 的 --permission 兜底
// 标准输入 {dir, code} → 标准输出 {ok, result} 或 {ok: false, error}
import { runOps } from './doc';

const parts: Buffer[] = [];
for await (const c of process.stdin) parts.push(c as Buffer);
const { dir, code } = JSON.parse(Buffer.concat(parts).toString('utf8'));
let out: unknown;
try {
  out = { ok: true, result: runOps(dir, code) };
} catch (e) {
  out = { ok: false, error: String((e as Error)?.message ?? e) };
}
process.stdout.write(JSON.stringify(out), () => process.exit(0));
