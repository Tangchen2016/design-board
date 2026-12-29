// 起一份临时服务（端口 5399、临时目录）测接口；跑法：pnpm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const REPO = join(import.meta.dirname, '..');
const PORT = 5399;
const B = `http://localhost:${PORT}`;
const root = mkdtempSync(join(tmpdir(), 'design board ')); // 带空格，和 Application Support 一样
let server;

before(async () => {
  for (const f of ['server.mjs', 'ops.mjs']) cpSync(join(REPO, 'app/.cache', f), join(root, f));
  mkdirSync(join(root, 'web'));
  writeFileSync(join(root, 'web/index.html'), 'ok');
  cpSync(join(REPO, 'template'), join(root, 'template'), { recursive: true });
  cpSync(join(REPO, 'template/example'), join(root, 'projects/t'), { recursive: true });
  cpSync(join(REPO, 'template/example'), join(root, 'projects/other'), { recursive: true });
  server = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...process.env, DB_PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    if (await fetch(B).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('服务没起来');
});
after(() => {
  server.kill();
  rmSync(root, { recursive: true, force: true });
});

const ops = async (code, headers = {}) => {
  const r = await fetch(`${B}/__api/design`, { method: 'POST', headers, body: JSON.stringify({ p: 't', summary: '测试', validate: false, code }) });
  return { status: r.status, ...(await r.json()) };
};
/** fetch 改不了 Host 等头，用原始请求 */
const raw = (path, headers) =>
  new Promise((ok, fail) => request({ port: PORT, host: '127.0.0.1', path, headers }, (r) => (r.resume(), ok(r.statusCode))).on('error', fail).end());

test('别的网站调不了接口', async () => {
  assert.equal((await ops('log(1)', { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await ops('log(1)', { Origin: 'null' })).status, 403);
  assert.equal(await raw('/__api/projects', { Host: `evil.example:${PORT}` }), 403);
  assert.equal(await raw('/__api/projects', { Host: `localhost:${PORT}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal(await raw('/projects/t/project.json', { Host: `localhost:${PORT}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal((await ops('log(1)', { Origin: B })).status, 200);
  assert.equal((await ops('log(1)')).status, 200);
});

test('坏请求只报错，服务不退出', async () => {
  for (const body of ['{bad', 'null', '1']) assert.equal((await fetch(`${B}/__api/design`, { method: 'POST', body })).status, 400);
  await raw('/%E0%A4%A', { Host: `localhost:${PORT}` });
  await raw('//', { Host: `localhost:${PORT}` });
  writeFileSync(join(root, 'projects/other/design.json'), '{坏了');
  assert.equal((await fetch(`${B}/__api/design?p=other`)).status, 500);
  assert.equal((await fetch(`${B}/__api/projects`)).status, 200);
});

test('脚本逃出 vm 也写不了文件、起不了进程、读不到别处', async () => {
  const out = join(root, 'pwned');
  const esc = (js) => `const P = log.constructor('return process')(); const m = (n) => P.getBuiltinModule(n); ${js}`;
  for (const js of [`m('fs').writeFileSync(${JSON.stringify(out)}, 'x')`, `m('child_process').execSync('id')`, `m('fs').readFileSync('/etc/hosts')`, `m('fs').readFileSync(${JSON.stringify(join(root, 'projects/other/project.json'))})`]) {
    const r = await ops(esc(js));
    assert.equal(r.status, 422, js);
    assert.match(r.error, /restricted|permission/i, js);
  }
  assert.ok(!existsSync(out));
  assert.equal((await ops('for(;;);')).status, 422);
});

test('同时改不会互相覆盖', async () => {
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => ops(`V({ c${i}: "#00000${i}" })`)));
  assert.ok(rs.every((r) => r.ok), JSON.stringify(rs));
  const { vars } = JSON.parse(readFileSync(join(root, 'projects/t/design.json'), 'utf8'));
  for (let i = 0; i < 8; i++) assert.ok(vars[`c${i}`]);
});

test('坏的变量和风格写不进去', async () => {
  assert.equal((await ops('T({ mode: "dark" })')).status, 422);
  assert.equal((await ops('V({ a: { type: "color", value: [1] } })')).status, 422);
  assert.equal((await ops('T({ mode: ["light", "dark"] })')).status, 200);
});

test('改动能从 /__poll 拿到', async () => {
  const get = (q = '') => fetch(`${B}/__poll${q}`).then((r) => r.json());
  const { seq } = await get();
  await ops('V({ zz: "#123456" })');
  const p = await get(`?since=${seq}`);
  assert.deepEqual(p.events.map((e) => [e.event, e.data.p]), [['db:changed', 't']]);
});
