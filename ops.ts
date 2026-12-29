// 操作脚本在单独的受限进程里跑（server.ts 的 runScript 启动）：零项目文件读权限、不能写文件、不能起进程
// node:vm 本身不是安全边界，脚本能拿到宿主的 process，所以靠 Node 的 --permission 兜底
// 标准输入 {design, boards, libraries, code} → 标准输出 {ok, result} 或 {ok: false, error}
import { runOps } from './doc';

const parts: Buffer[] = [];
for await (const c of process.stdin) parts.push(c as Buffer);
const { design, boards, libraries, code } = JSON.parse(Buffer.concat(parts).toString('utf8'));
let out: unknown;
try {
  out = { ok: true, result: runOps({ design, boards, libraries }, code) };
} catch (e) {
  out = { ok: false, error: String((e as Error)?.message ?? e) };
}
process.stdout.write(JSON.stringify(out), () => process.exit(0));
