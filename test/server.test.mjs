// 起一份临时服务（端口 5399、临时目录 + 独立 SQLite 库）测接口、安全隔离、迁移与导入导出；跑法：pnpm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';

const REPO = join(import.meta.dirname, '..');
const PORT = 5399;
const B = `http://localhost:${PORT}`;
const root = mkdtempSync(join(tmpdir(), 'design board ')); // 带空格，和 Application Support 一样
const dbFile = join(root, 'projects', 'design-board.db');
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=', 'base64');
let server;

before(async () => {
  for (const f of ['server.mjs', 'ops.mjs']) cpSync(join(REPO, 'app/.cache', f), join(root, f));
  mkdirSync(join(root, 'web'));
  writeFileSync(join(root, 'web/index.html'), 'ok');
  cpSync(join(REPO, 'template'), join(root, 'template'), { recursive: true });
  // 准备两个旧目录项目（含图片、批注与历史），验证启动时自动平滑迁移到 SQLite
  cpSync(join(REPO, 'template/example'), join(root, 'projects/t'), { recursive: true });
  mkdirSync(join(root, 'projects/t/images'), { recursive: true });
  writeFileSync(join(root, 'projects/t/images/dot.png'), PNG_1X1);
  writeFileSync(
    join(root, 'projects/t/comments.json'),
    JSON.stringify([{ id: 'c1', board: 'home', x: 120, y: 240, text: '旧批注', at: '2026-01-01T00:00:00.000Z' }]),
  );
  const homeBefore = readFileSync(join(root, 'projects/t/boards/home.json'), 'utf8');
  writeFileSync(
    join(root, 'projects/t/.history.json'),
    JSON.stringify([
      {
        id: 'h0',
        at: '2026-01-01T00:00:00.000Z',
        by: '测试',
        summary: '初始化画板',
        boards: ['home'],
        files: [{ path: 'boards/home.json', before: homeBefore, after: homeBefore }],
      },
    ]),
  );
  cpSync(join(REPO, 'template/example'), join(root, 'projects/other'), { recursive: true });

  server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server.mjs'], {
    cwd: root,
    env: { ...process.env, DB_PORT: String(PORT) },
    stdio: 'ignore',
  });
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

const ops = async (code, headers = {}, p = 't') => {
  const r = await fetch(`${B}/__api/design`, { method: 'POST', headers, body: JSON.stringify({ p, summary: '测试', validate: false, code }) });
  return { status: r.status, ...(await r.json()) };
};

/** fetch 改不了 Host 等头，用原始请求 */
const raw = (path, headers) =>
  new Promise((ok, fail) => request({ port: PORT, host: '127.0.0.1', path, headers }, (r) => (r.resume(), ok(r.statusCode))).on('error', fail).end());

test('旧目录自动迁移进 SQLite（画板、图片、批注、历史完整）', async () => {
  assert.ok(existsSync(dbFile));
  const projs = await fetch(`${B}/__api/projects`).then((r) => r.json());
  assert.deepEqual(projs.map((x) => x.id), ['other', 't']);

  const design = await fetch(`${B}/__api/design?p=t`).then((r) => r.json());
  assert.equal(design.pages[0].boards[0].id, 'home');
  assert.equal(design.pages[0].boards[0].w, 1440);

  const comments = await fetch(`${B}/__comments?p=t`).then((r) => r.json());
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, '旧批注');

  const hist = await fetch(`${B}/__api/history?p=t`).then((r) => r.json());
  assert.equal(hist.length, 1);
  assert.equal(hist[0].summary, '初始化画板');

  // 图片走 SQLite assets 表 + ETag 304
  const imgRes = await fetch(`${B}/projects/t/images/dot.png`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/png');
  const etag = imgRes.headers.get('etag');
  assert.ok(etag);
  assert.deepEqual(Buffer.from(await imgRes.arrayBuffer()), PNG_1X1);

  const cached = await fetch(`${B}/projects/t/images/dot.png`, { headers: { 'If-None-Match': etag } });
  assert.equal(cached.status, 304);
});

test('别的网站调不了接口', async () => {
  assert.equal((await ops('log(1)', { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await ops('log(1)', { Origin: 'null' })).status, 403);
  assert.equal(await raw('/__api/projects', { Host: `evil.example:${PORT}` }), 403);
  assert.equal(await raw('/__api/projects', { Host: `localhost:${PORT}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal(await raw('/projects/t/images/dot.png', { Host: `localhost:${PORT}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal((await ops('log(1)', { Origin: B })).status, 200);
  assert.equal((await ops('log(1)')).status, 200);
});

test('坏请求只报错，服务不退出', async () => {
  for (const body of ['{bad', 'null', '1']) assert.equal((await fetch(`${B}/__api/design`, { method: 'POST', body })).status, 400);
  await raw('/%E0%A4%A', { Host: `localhost:${PORT}` });
  await raw('//', { Host: `localhost:${PORT}` });

  // 破坏数据库里 other 项目的 pages_json，只影响该请求，服务不退出
  const conn = new DatabaseSync(dbFile);
  conn.prepare('UPDATE projects SET pages_json = ? WHERE id = ?').run('{坏了', 'other');
  conn.close();
  assert.equal((await fetch(`${B}/__api/design?p=other`)).status, 500);
  assert.equal((await fetch(`${B}/__api/projects`)).status, 200);
});

test('脚本逃出 vm 也写不了文件、起不了进程、连数据库和当前项目也读不到', async () => {
  const out = join(root, 'pwned');
  const esc = (js) => `const P = log.constructor('return process')(); const m = (n) => P.getBuiltinModule(n); ${js}`;
  for (const js of [
    `m('fs').writeFileSync(${JSON.stringify(out)}, 'x')`,
    `m('child_process').execSync('id')`,
    `m('fs').readFileSync('/etc/hosts')`,
    `m('fs').readFileSync(${JSON.stringify(dbFile)})`,
    `m('fs').readFileSync(${JSON.stringify(join(root, 'projects/t/project.json'))})`,
  ]) {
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
  const { vars } = await fetch(`${B}/__api/design?p=t`).then((r) => r.json());
  for (let i = 0; i < 8; i++) assert.ok(vars[`c${i}`]);
});

test('坏的变量和风格写不进去', async () => {
  assert.equal((await ops('T({ mode: "dark" })')).status, 422);
  assert.equal((await ops('V({ a: { type: "color", value: [1] } })')).status, 422);
  assert.equal((await ops('T({ mode: ["light", "dark"] })')).status, 200);
});

test('增删改移、出错拒绝与撤销还原完整闭环', async () => {
  const ins = await ops(`
    const b = I(page("01 新页"), { id: "b2", name: "测试页", width: 1200, height: 800, layout: "vertical", children: [
      { id: "txt1", type: "text", content: "初始文案", fontSize: 16 }
    ] });
    log(b);
  `);
  assert.equal(ins.status, 200);
  const b2 = await fetch(`${B}/__api/board?p=t&id=b2`).then((r) => r.json());
  assert.equal(b2.children[0].content, '初始文案');

  const upd = await ops('U("txt1", { content: "修改后文案" })');
  assert.equal(upd.status, 200);
  assert.equal((await fetch(`${B}/__api/board?p=t&id=b2`).then((r) => r.json())).children[0].content, '修改后文案');

  // 非法节点结构被拒且不污染数据
  const bad = await ops('U("txt1", { content: 12345 })');
  assert.equal(bad.status, 422);
  assert.equal((await fetch(`${B}/__api/board?p=t&id=b2`).then((r) => r.json())).children[0].content, '修改后文案');

  // 撤销到 b2 插入之前：b2 应被删除
  const rev = await fetch(`${B}/__api/revert`, { method: 'POST', body: JSON.stringify({ p: 't', id: ins.history }) }).then((r) => r.json());
  assert.equal(rev.ok, true);
  assert.equal(rev.count, 2);
  assert.equal((await fetch(`${B}/__api/board?p=t&id=b2`)).status, 400);
});

test('图片资源上传/列表/删除与路径穿越拦截', async () => {
  const bad = await fetch(`${B}/__api/asset`, {
    method: 'POST',
    body: JSON.stringify({ p: 't', path: '../escape.png', dataBase64: PNG_1X1.toString('base64') }),
  });
  assert.equal(bad.status, 422);

  const up = await fetch(`${B}/__api/asset`, {
    method: 'POST',
    body: JSON.stringify({ p: 't', path: 'images/new.png', dataBase64: PNG_1X1.toString('base64') }),
  }).then((r) => r.json());
  assert.equal(up.ok, true);

  const list = await fetch(`${B}/__api/assets?p=t`).then((r) => r.json());
  assert.ok(list.some((a) => a.path === 'images/new.png'));

  const del = await fetch(`${B}/__api/asset`, { method: 'DELETE', body: JSON.stringify({ p: 't', path: 'images/new.png' }) }).then((r) => r.json());
  assert.equal(del.ok, true);
  assert.equal((await fetch(`${B}/projects/t/images/new.png`)).status, 404);
});

test('单项目 .dboard 导出导入与双向目录还原', async () => {
  const dboardFile = join(root, 'export', 't.dboard');
  const exp = await fetch(`${B}/__api/project/export`, { method: 'POST', body: JSON.stringify({ p: 't', out: dboardFile }) }).then((r) => r.json());
  assert.equal(exp.ok, true);
  assert.ok(existsSync(dboardFile));
  assert.ok(!existsSync(`${dboardFile}-wal`));

  // 导入为新项目 t-copy
  const imp = await fetch(`${B}/__api/project/import`, { method: 'POST', body: JSON.stringify({ file: dboardFile, id: 't-copy' }) }).then((r) => r.json());
  assert.equal(imp.ok, true);
  assert.equal(imp.projects[0].id, 't-copy');

  const imgCopy = await fetch(`${B}/projects/t-copy/images/dot.png`);
  assert.equal(imgCopy.status, 200);
  assert.deepEqual(Buffer.from(await imgCopy.arrayBuffer()), PNG_1X1);

  // 双向导出回旧 JSON 目录
  const dumpOut = join(root, 'dump', 't-copy');
  const dumpRes = await fetch(`${B}/__api/project/dump-dir`, { method: 'POST', body: JSON.stringify({ p: 't-copy', outDir: dumpOut }) }).then((r) => r.json());
  assert.equal(dumpRes.ok, true);
  assert.ok(existsSync(join(dumpOut, 'project.json')));
  assert.ok(existsSync(join(dumpOut, 'design.json')));
  assert.ok(existsSync(join(dumpOut, 'boards/home.json')));
  assert.ok(existsSync(join(dumpOut, 'images/dot.png')));
  assert.ok(existsSync(join(dumpOut, 'comments.json')));
  assert.ok(existsSync(join(dumpOut, '.history.json')));
});

test('项目组与多组件库绑定、跨库引用、实例覆写与删除保护', async () => {
  // 1. 创建分组与两个组件库 + 一个消费项目
  assert.equal((await fetch(`${B}/__api/group/create`, { method: 'POST', body: JSON.stringify({ id: 'g1', name: '业务组' }) })).status, 200);
  assert.equal((await fetch(`${B}/__api/project/create`, { method: 'POST', body: JSON.stringify({ id: 'lib-base', name: '基础库', isLibrary: true }) })).status, 200);
  assert.equal((await fetch(`${B}/__api/project/create`, { method: 'POST', body: JSON.stringify({ id: 'lib-biz', name: '业务库', isLibrary: true }) })).status, 200);
  assert.equal((await fetch(`${B}/__api/project/create`, { method: 'POST', body: JSON.stringify({ id: 'app1', name: '业务应用', groupId: 'g1' }) })).status, 200);

  // 2. 给组一次性绑定多个组件库（lib-base 优先于 lib-biz）
  assert.equal((await fetch(`${B}/__api/group/libraries`, { method: 'POST', body: JSON.stringify({ groupId: 'g1', libraries: ['lib-base', 'lib-biz'] }) })).status, 200);

  const groups = await fetch(`${B}/__api/groups`).then((r) => r.json());
  const g1 = groups.find((x) => x.id === 'g1');
  assert.equal(g1.projectCount, 1);
  assert.deepEqual(g1.libraries.map((l) => l.id), ['lib-base', 'lib-biz']);

  // 3. 在两个组件库里定义组件（新建组件库默认带 components 画板及两个示例组件，再额外加入同名 btn 测试优先级）
  assert.equal(
    (
      await ops(
        `I("components", { id: "btn", type: "frame", name: "主按钮", reusable: true, layout: "horizontal", children: [{ id: "lbl", type: "text", content: "基础按钮" }] })`,
        {},
        'lib-base',
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await ops(
        `I("components", { id: "btn", type: "frame", name: "业务按钮", reusable: true, layout: "horizontal", children: [{ id: "lbl", type: "text", content: "业务按钮" }] });
         I("components", { id: "badge", type: "frame", name: "状态徽章", reusable: true, layout: "horizontal", children: [{ id: "tag", type: "text", content: "已生效" }] })`,
        {},
        'lib-biz',
      )
    ).status,
    200,
  );

  // 4. 在组内项目 app1 中同时引用两个组件库（显式 lib:comp + 短引用按优先级回退）并覆写实例子节点
  const useRes = await ops(
    `
    I("home", { id: "inst1", type: "ref", ref: "lib-base:btn" });
    I("home", { id: "inst2", type: "ref", ref: "lib-biz:badge" });
    I("home", { id: "inst3", type: "ref", ref: "btn" });
    U("inst1/lbl", { content: "提交订单" });
    `,
    {},
    'app1',
  );
  assert.equal(useRes.status, 200, JSON.stringify(useRes));

  // 验证展开与覆写生效
  const lbl = await fetch(`${B}/__api/node?p=app1&id=inst1/lbl`).then((r) => r.json());
  assert.equal(lbl.node.content, '提交订单');
  const shortLbl = await fetch(`${B}/__api/node?p=app1&id=inst3/lbl`).then((r) => r.json());
  assert.equal(shortLbl.node.content, '基础按钮'); // lib-base 优先于 lib-biz

  // 验证 GET /__api/components 汇总外部库与引用计数
  const comps = await fetch(`${B}/__api/components?p=app1`).then((r) => r.json());
  const baseBtn = comps.find((c) => c.ref === 'lib-base:btn');
  const bizBadge = comps.find((c) => c.ref === 'lib-biz:badge');
  assert.equal(baseBtn.uses, 2); // inst1 + inst3
  assert.equal(bizBadge.uses, 1);

  // 5. 组件库删除保护：lib-base 删除仍被 app1 引用的 btn 必须被拦截
  const delBlocked = await ops('D("btn")', {}, 'lib-base');
  assert.equal(delBlocked.status, 422);
  assert.match(delBlocked.error, /无法删除/);

  // 6. 解除关联后变成普通节点（不含 __lib），全部脱离后允许删除组件
  assert.equal((await ops('X("inst1"); X("inst3")', {}, 'app1')).status, 200);
  const detached = await fetch(`${B}/__api/node?p=app1&id=inst1`).then((r) => r.json());
  assert.equal(detached.node.type, 'frame');
  assert.equal(detached.node.__lib, undefined);
  assert.equal((await ops('D("btn")', {}, 'lib-base')).status, 200);
});

test('内置官方组件库预设（Ant Design 5 / shadcn/ui / Element Plus / Apple HIG）安装、多框架 Code Targets 与 L1/L2 代码组件校验', async () => {
  const presets = await fetch(`${B}/__api/library-presets`).then((r) => r.json());
  assert.deepEqual(presets.map((x) => x.id), ['antd', 'shadcn', 'element-plus', 'apple']);
  assert.ok(presets.every((x) => x.componentCount >= 8 && x.boardCount >= 1));

  // 安装全部内置预设，并验证每块画板都通过 doc.ts 结构校验
  for (const pr of presets) {
    const res = await fetch(`${B}/__api/project/create`, { method: 'POST', body: JSON.stringify({ preset: pr.id, isLibrary: true }) }).then((r) => r.json());
    assert.equal(res.ok, true, pr.id);
    const design = await fetch(`${B}/__api/design?p=${pr.id}`).then((r) => r.json());
    const firstBoard = design.pages[0].boards[0].id;
    const check = await ops(`U(${JSON.stringify(firstBoard)}, { opacity: 1 })`, {}, pr.id);
    assert.equal(check.status, 200, `${pr.id} 结构校验失败: ${JSON.stringify(check)}`);
  }

  // 给 g1 追加绑定 antd + shadcn + element-plus（保留 lib-biz）
  assert.equal(
    (await fetch(`${B}/__api/group/libraries`, { method: 'POST', body: JSON.stringify({ groupId: 'g1', libraries: ['lib-biz', 'antd', 'shadcn', 'element-plus'] }) })).status,
    200,
  );

  // 上传一个轻量 ESM Runtime Bundle 到 antd 并配置 runtime，验证 JS MIME 为 text/javascript
  const bundleSrc = `export const Button = (p) => window.__DBOARD_REACT__.React.createElement('button', { style: p.style }, p.children);`;
  const upJs = await fetch(`${B}/__api/asset`, {
    method: 'POST',
    body: JSON.stringify({ p: 'antd', path: 'runtime/bundle.js', dataBase64: Buffer.from(bundleSrc).toString('base64') }),
  }).then((r) => r.json());
  assert.equal(upJs.ok, true);
  const jsRes = await fetch(`${B}/projects/antd/runtime/bundle.js`);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get('content-type') ?? '', /text\/javascript/);

  const curCfg = (await fetch(`${B}/__api/library/code-config?p=antd`).then((r) => r.json())).codeConfig;
  const setCfg = await fetch(`${B}/__api/library/code-config`, {
    method: 'POST',
    body: JSON.stringify({ p: 'antd', codeConfig: { ...curCfg, runtime: { entry: 'runtime/bundle.js' } } }),
  }).then((r) => r.json());
  assert.equal(setCfg.ok, true);

  // 在 app1 中同时放 ref 实例与 type=code 节点（带 L1 props + L2 styleOverrides）
  const useAntd = await ops(
    `
    I("home", { id: "my-antd-btn", type: "ref", ref: "antd:btn-primary" });
    U("my-antd-btn/btn-primary-label", { content: "立即审批" });
    I("home", { id: "live-btn", type: "code", name: "实时 AntD 按钮", ref: "antd:btn-primary", component: "Button", props: { type: "primary", danger: true }, childrenText: "强制驳回", styleOverrides: { borderRadius: 20, width: 160 } });
    I("home", { id: "my-shadcn-card", type: "ref", ref: "shadcn:card" });
    I("home", { id: "my-ep-btn", type: "ref", ref: "element-plus:btn-primary" });
    `,
    {},
    'app1',
  );
  assert.equal(useAntd.status, 200, JSON.stringify(useAntd));
  const txt = await fetch(`${B}/__api/node?p=app1&id=my-antd-btn/btn-primary-label`).then((r) => r.json());
  assert.equal(txt.node.content, '立即审批');

  // 验证多框架 Code API：同一画板分别输出 React 与 Vue 业务代码
  const reactCode = await fetch(`${B}/__api/code?p=app1&id=home&target=react`).then((r) => r.json());
  assert.ok(reactCode.imports.some((l) => l.includes("from 'antd'")));
  assert.ok(reactCode.lines.some((l) => l.includes('<Button type="primary">立即审批</Button>')));
  assert.ok(reactCode.lines.some((l) => l.includes('<Button type="primary" danger style={{ borderRadius: 20, width: 160 }}>强制驳回</Button>')));

  const vueCode = await fetch(`${B}/__api/code?p=app1&id=home&target=vue`).then((r) => r.json());
  assert.ok(vueCode.imports.some((l) => l.includes("from 'ant-design-vue'")));
  assert.ok(vueCode.imports.some((l) => l.includes("from 'element-plus'")));
  assert.ok(vueCode.lines.some((l) => l.includes('<a-button type="primary">立即审批</a-button>')));
  assert.ok(vueCode.lines.some((l) => l.includes('<el-button type="primary">主要按钮</el-button>')));

  // 验证 .dboard base64 导入为组件库
  const expFile = join(root, 'export', 'ep.dboard');
  assert.equal((await fetch(`${B}/__api/project/export`, { method: 'POST', body: JSON.stringify({ p: 'element-plus', out: expFile }) })).status, 200);
  const imp64 = await fetch(`${B}/__api/project/import-base64`, {
    method: 'POST',
    body: JSON.stringify({ dataBase64: readFileSync(expFile).toString('base64'), id: 'ep-imported', asLibrary: true }),
  }).then((r) => r.json());
  assert.equal(imp64.ok, true);
  assert.equal(imp64.projects[0].id, 'ep-imported');
});

test('改动能从 /__poll 拿到', async () => {
  const get = (q = '') => fetch(`${B}/__poll${q}`).then((r) => r.json());
  const { seq } = await get();
  await ops('V({ zz: "#123456" })');
  const p = await get(`?since=${seq}`);
  assert.deepEqual(p.events.map((e) => [e.event, e.data.p]), [['db:changed', 't']]);
});
