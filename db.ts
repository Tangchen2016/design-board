// SQLite 存储层（基于 Node 22+ 原生 node:sqlite，零外部依赖）
// 单工作区主库：<DATA_DIR>/design-board.db（WAL 模式）；同时支持单项目 .dboard 导入导出与旧目录平滑迁移
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Design, Node } from './doc';
import { getLibraryPreset, listLibraryPresets } from './presets';

export { listLibraryPresets };

export const ROOT = process.cwd();
export const DATA_DIR = resolve(process.env.DB_DATA_DIR ?? join(ROOT, 'projects'));
export const DB_FILE = resolve(process.env.DB_FILE ?? join(DATA_DIR, 'design-board.db'));
export const IS_APP = process.env.DB_APP === '1';

export type OpChange =
  | { kind: 'design'; content: Design }
  | { kind: 'board'; id: string; content: Node | null };

export type Comment = { id: string; board: string; x: number; y: number; text: string; at: string };
export type HistSummary = { id: string; seq: number; at: string; by: string; summary: string; boards: string[]; files: string[] };
export type AssetMeta = { path: string; mime: string; size: number; sha256: string; created_at: string };
export type AssetRow = AssetMeta & { data: Uint8Array };
export type MigrateReport = { id: string; name: string; boards: number; nodes: number; assets: number; comments: number; history: number };
export type GroupLibraryInfo = { id: string; name: string; sortOrder: number };
export type GroupInfo = { id: string; name: string; description: string; projectCount: number; libraries: GroupLibraryInfo[] };
export type CodeTargetConfig = {
  package: string;
  framework: 'react' | 'vue';
  docsUrl?: string;
  importStyle?: 'named' | 'default';
};
export type LibraryRuntimeConfig = {
  entry: string;
  css?: string;
  exportName?: string;
};
export type LibraryCodeConfig = {
  runtime?: LibraryRuntimeConfig;
  defaultTarget?: string;
  targets: Record<string, CodeTargetConfig>;
};
export type ProjectListItem = {
  id: string;
  name: string;
  editable: boolean;
  groupId: string | null;
  groupName: string | null;
  isLibrary: boolean;
  componentCount: number;
  boundGroups: { id: string; name: string }[];
  codeConfig: LibraryCodeConfig | null;
};
export type LibraryBundle = { id: string; name: string; design: Design; boards: Record<string, Node>; codeConfig: LibraryCodeConfig | null };

const MAX_ASSET_BYTES = 20 * 1024 * 1024; // 单资源上限 20 MB
const SCHEMA_VERSION = 3;
const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export const mimeOf = (path: string) => MIME_BY_EXT[extname(path).toLowerCase()] ?? 'application/octet-stream';
const sha256Of = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');
const shortId = () => `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const dump = (v: unknown) => `${JSON.stringify(v, null, 1)}\n`;
const countNodes = (n: Node): number => 1 + (n.children ?? []).reduce((acc, c) => acc + countNodes(c), 0);

/** 规范化并校验资源路径（如 images/logo.png），拒绝路径穿越 */
export function normalizeAssetPath(raw: string): string {
  const s = posix.normalize(String(raw ?? '').replace(/\\/g, '/').replace(/^\/+/, ''));
  if (!s || s === '.' || s.startsWith('..') || s.includes('/../') || /[\0\r\n]/.test(s)) {
    throw new Error(`非法资源路径：${raw}`);
  }
  return s;
}

export function initSchema(conn: DatabaseSync) {
  conn.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  const ver = Number((conn.prepare('PRAGMA user_version').get() as { user_version: number } | undefined)?.user_version ?? 0);
  if (ver >= SCHEMA_VERSION) return;
  if (ver < 1) {
    conn.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        pages_json  TEXT NOT NULL DEFAULT '[]',
        vars_json   TEXT NOT NULL DEFAULT '{}',
        themes_json TEXT NOT NULL DEFAULT '{}',
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS boards (
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        id          TEXT NOT NULL,
        name        TEXT NOT NULL,
        width       REAL NOT NULL DEFAULT 1440,
        height      REAL NOT NULL DEFAULT 900,
        tree_json   TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        PRIMARY KEY (project_id, id)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_boards_project_updated
        ON boards (project_id, updated_at);

      CREATE TABLE IF NOT EXISTS assets (
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        path        TEXT NOT NULL,
        mime        TEXT NOT NULL,
        size        INTEGER NOT NULL,
        sha256      TEXT NOT NULL,
        data        BLOB NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS comments (
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        id          TEXT NOT NULL,
        board_id    TEXT NOT NULL,
        x           REAL NOT NULL,
        y           REAL NOT NULL,
        text        TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (project_id, id)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_comments_project_board
        ON comments (project_id, board_id);

      CREATE TABLE IF NOT EXISTS history (
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        id          TEXT NOT NULL,
        seq         INTEGER NOT NULL,
        at          TEXT NOT NULL,
        by          TEXT NOT NULL,
        summary     TEXT NOT NULL,
        boards_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (project_id, id)
      ) STRICT;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_history_project_seq
        ON history (project_id, seq);

      CREATE TABLE IF NOT EXISTS history_items (
        project_id  TEXT NOT NULL,
        history_id  TEXT NOT NULL,
        kind        TEXT NOT NULL CHECK (kind IN ('design', 'board')),
        target_id   TEXT NOT NULL,
        before_json TEXT,
        after_json  TEXT,
        PRIMARY KEY (project_id, history_id, kind, target_id),
        FOREIGN KEY (project_id, history_id) REFERENCES history(project_id, id) ON DELETE CASCADE
      ) STRICT;
    `);
  }
  if (ver < 2) {
    conn.exec(`
      CREATE TABLE IF NOT EXISTS groups (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS group_libraries (
        group_id           TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        library_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        sort_order         INTEGER NOT NULL DEFAULT 0,
        created_at         TEXT NOT NULL,
        PRIMARY KEY (group_id, library_project_id)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_group_libraries_lib
        ON group_libraries (library_project_id);
    `);
    const cols = new Set((conn.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map((c) => c.name));
    if (!cols.has('group_id')) conn.exec('ALTER TABLE projects ADD COLUMN group_id TEXT REFERENCES groups(id) ON DELETE SET NULL');
    if (!cols.has('is_library')) conn.exec('ALTER TABLE projects ADD COLUMN is_library INTEGER NOT NULL DEFAULT 0');
    conn.exec('CREATE INDEX IF NOT EXISTS idx_projects_group ON projects (group_id)');
  }
  if (ver < 3) {
    const cols = new Set((conn.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map((c) => c.name));
    if (!cols.has('code_config_json')) conn.exec('ALTER TABLE projects ADD COLUMN code_config_json TEXT');
  }
  conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

function inTx<T>(conn: DatabaseSync, fn: () => T): T {
  conn.exec('BEGIN IMMEDIATE');
  try {
    const res = fn();
    conn.exec('COMMIT');
    return res;
  } catch (e) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw e;
  }
}

let singleton: DatabaseSync | null = null;
let bootstrapped = false;

/** 获取主数据库连接（首次调用自动建表，并在空库时自动迁移旧目录或初始化示例项目） */
export function db(): DatabaseSync {
  if (!singleton) {
    mkdirSync(dirname(DB_FILE), { recursive: true });
    singleton = new DatabaseSync(DB_FILE);
    initSchema(singleton);
  }
  if (!bootstrapped) {
    bootstrapped = true;
    bootstrap(singleton);
  }
  return singleton;
}

export function closeDb() {
  if (singleton) {
    singleton.close();
    singleton = null;
    bootstrapped = false;
  }
}

function bootstrap(conn: DatabaseSync) {
  const count = Number((conn.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n);
  if (count > 0) return;
  // 1. 优先扫描 DATA_DIR 下已有的旧目录项目（平滑无损迁移，只读源目录）
  if (existsSync(DATA_DIR)) {
    const legacy = findLegacyProjectDirs(DATA_DIR);
    if (legacy.length) {
      for (const { id, dir } of legacy) {
        try {
          importLegacyProjectTo(conn, dir, { id, overwrite: false });
        } catch (e) {
          console.error(`[db] 迁移旧项目 ${id} 失败:`, e);
        }
      }
      const after = Number((conn.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n);
      if (after > 0) return;
    }
  }
  // 2. 全新空目录：从 template/example 初始化默认示例项目
  const tpl = join(ROOT, 'template', 'example');
  if (existsSync(join(tpl, 'project.json')) && existsSync(join(tpl, 'design.json'))) {
    importLegacyProjectTo(conn, tpl, { id: 'example', overwrite: false });
  }
}

export const validProjectId = (p: unknown): p is string => typeof p === 'string' && /^[\w-]+$/.test(p);

export function hasProject(p: unknown): p is string {
  if (!validProjectId(p)) return false;
  return Boolean(db().prepare('SELECT 1 FROM projects WHERE id = ?').get(p));
}

export function listProjects(): ProjectListItem[] {
  const conn = db();
  const rows = conn
    .prepare(
      `SELECT p.id, p.name, p.group_id, g.name AS group_name, p.is_library, p.code_config_json
       FROM projects p
       LEFT JOIN groups g ON g.id = p.group_id
       ORDER BY p.id ASC`,
    )
    .all() as { id: string; name: string; group_id: string | null; group_name: string | null; is_library: number; code_config_json: string | null }[];
  const boundRows = conn
    .prepare(
      `SELECT gl.library_project_id AS lib_id, g.id, g.name
       FROM group_libraries gl
       JOIN groups g ON g.id = gl.group_id
       ORDER BY g.created_at ASC, g.id ASC`,
    )
    .all() as { lib_id: string; id: string; name: string }[];
  const boundMap = new Map<string, { id: string; name: string }[]>();
  for (const r of boundRows) {
    const arr = boundMap.get(r.lib_id) ?? [];
    arr.push({ id: r.id, name: r.name });
    boundMap.set(r.lib_id, arr);
  }
  const boardRows = conn.prepare('SELECT project_id, tree_json FROM boards').all() as { project_id: string; tree_json: string }[];
  const compCounts = new Map<string, number>();
  const countReusable = (n: Node): number => (n.reusable ? 1 : 0) + (n.children ?? []).reduce((s, c) => s + countReusable(c), 0);
  for (const b of boardRows) {
    if (!b.tree_json.includes('"reusable"')) continue;
    try {
      compCounts.set(b.project_id, (compCounts.get(b.project_id) ?? 0) + countReusable(JSON.parse(b.tree_json) as Node));
    } catch {
      // ignore corrupted board json in list view
    }
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    editable: true,
    groupId: r.group_id ?? null,
    groupName: r.group_name ?? null,
    isLibrary: Boolean(r.is_library),
    componentCount: compCounts.get(r.id) ?? 0,
    boundGroups: boundMap.get(r.id) ?? [],
    codeConfig: r.code_config_json ? (JSON.parse(r.code_config_json) as LibraryCodeConfig) : null,
  }));
}

export function getProjectCodeConfig(projectId: string): LibraryCodeConfig | null {
  const row = db().prepare('SELECT code_config_json FROM projects WHERE id = ?').get(projectId) as { code_config_json: string | null } | undefined;
  if (!row) throw new Error(`没有项目 ${projectId}`);
  return row.code_config_json ? (JSON.parse(row.code_config_json) as LibraryCodeConfig) : null;
}

export function setProjectCodeConfig(projectId: string, config: LibraryCodeConfig | null) {
  if (!hasProject(projectId)) throw new Error(`没有项目 ${projectId}`);
  const raw = config ? JSON.stringify(config) : null;
  db().prepare('UPDATE projects SET code_config_json = ?, updated_at = ? WHERE id = ?').run(raw, new Date().toISOString(), projectId);
}

export function hasGroup(id: unknown): id is string {
  if (!validProjectId(id)) return false;
  return Boolean(db().prepare('SELECT 1 FROM groups WHERE id = ?').get(id));
}

export function listGroups(): GroupInfo[] {
  const conn = db();
  const rows = conn
    .prepare(
      `SELECT g.id, g.name, g.description,
              (SELECT COUNT(*) FROM projects p WHERE p.group_id = g.id) AS project_count
       FROM groups g
       ORDER BY g.created_at ASC, g.id ASC`,
    )
    .all() as { id: string; name: string; description: string; project_count: number }[];
  const libRows = conn
    .prepare(
      `SELECT gl.group_id, gl.library_project_id AS id, p.name, gl.sort_order
       FROM group_libraries gl
       JOIN projects p ON p.id = gl.library_project_id
       ORDER BY gl.sort_order ASC, gl.created_at ASC`,
    )
    .all() as { group_id: string; id: string; name: string; sort_order: number }[];
  const byGroup = new Map<string, GroupLibraryInfo[]>();
  for (const r of libRows) {
    const arr = byGroup.get(r.group_id) ?? [];
    arr.push({ id: r.id, name: r.name, sortOrder: r.sort_order });
    byGroup.set(r.group_id, arr);
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    projectCount: Number(r.project_count),
    libraries: byGroup.get(r.id) ?? [],
  }));
}

export function createGroup(id: string, name: string, description = ''): GroupInfo {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('组 id 只能用小写字母、数字和 -');
  if (hasGroup(id)) throw new Error(`已有同名分组 ${id}`);
  const displayName = String(name || id).trim() || id;
  const now = new Date().toISOString();
  db()
    .prepare('INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, displayName, String(description ?? '').trim(), now, now);
  return { id, name: displayName, description: String(description ?? '').trim(), projectCount: 0, libraries: [] };
}

export function updateGroup(id: string, patch: { name?: string; description?: string }) {
  if (!hasGroup(id)) throw new Error(`没有分组 ${id}`);
  const cur = db().prepare('SELECT name, description FROM groups WHERE id = ?').get(id) as { name: string; description: string };
  const name = patch.name !== undefined ? String(patch.name).trim() || cur.name : cur.name;
  const description = patch.description !== undefined ? String(patch.description).trim() : cur.description;
  db().prepare('UPDATE groups SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(name, description, new Date().toISOString(), id);
}

export function deleteGroup(id: string) {
  if (!hasGroup(id)) throw new Error(`没有分组 ${id}`);
  db().prepare('DELETE FROM groups WHERE id = ?').run(id);
}

export function setProjectGroup(projectId: string, groupId: string | null) {
  if (!hasProject(projectId)) throw new Error(`没有项目 ${projectId}`);
  if (groupId !== null && !hasGroup(groupId)) throw new Error(`没有分组 ${groupId}`);
  db().prepare('UPDATE projects SET group_id = ?, updated_at = ? WHERE id = ?').run(groupId, new Date().toISOString(), projectId);
}

export function setProjectLibrary(projectId: string, isLibrary: boolean) {
  if (!hasProject(projectId)) throw new Error(`没有项目 ${projectId}`);
  db().prepare('UPDATE projects SET is_library = ?, updated_at = ? WHERE id = ?').run(isLibrary ? 1 : 0, new Date().toISOString(), projectId);
}

/** 给分组绑定一个组件库（默认自动将该目标项目标为组件库，追加到排序末尾） */
export function bindGroupLibrary(groupId: string, libraryProjectId: string, sortOrder?: number) {
  if (!hasGroup(groupId)) throw new Error(`没有分组 ${groupId}`);
  if (!hasProject(libraryProjectId)) throw new Error(`没有项目 ${libraryProjectId}`);
  const conn = db();
  const now = new Date().toISOString();
  inTx(conn, () => {
    const order =
      sortOrder ??
      Number((conn.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM group_libraries WHERE group_id = ?').get(groupId) as { n: number }).n);
    conn
      .prepare(
        `INSERT INTO group_libraries (group_id, library_project_id, sort_order, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id, library_project_id) DO UPDATE SET sort_order = excluded.sort_order`,
      )
      .run(groupId, libraryProjectId, order, now);
    conn.prepare('UPDATE projects SET is_library = 1, updated_at = ? WHERE id = ?').run(now, libraryProjectId);
  });
}

export function unbindGroupLibrary(groupId: string, libraryProjectId: string): boolean {
  if (!hasGroup(groupId)) throw new Error(`没有分组 ${groupId}`);
  const info = db().prepare('DELETE FROM group_libraries WHERE group_id = ? AND library_project_id = ?').run(groupId, libraryProjectId);
  return Number(info.changes) > 0;
}

/** 一次性按顺序配置该组绑定的多个组件库 */
export function setGroupLibraries(groupId: string, libraryIds: string[]) {
  if (!hasGroup(groupId)) throw new Error(`没有分组 ${groupId}`);
  const uniq = [...new Set(libraryIds)];
  for (const lid of uniq) if (!hasProject(lid)) throw new Error(`没有项目 ${lid}`);
  const conn = db();
  const now = new Date().toISOString();
  inTx(conn, () => {
    conn.prepare('DELETE FROM group_libraries WHERE group_id = ?').run(groupId);
    const ins = conn.prepare('INSERT INTO group_libraries (group_id, library_project_id, sort_order, created_at) VALUES (?, ?, ?, ?)');
    const mark = conn.prepare('UPDATE projects SET is_library = 1, updated_at = ? WHERE id = ?');
    uniq.forEach((lid, i) => {
      ins.run(groupId, lid, i, now);
      mark.run(now, lid);
    });
  });
}

export function getProjectGroupInfo(projectId: string): { group: { id: string; name: string } | null; isLibrary: boolean; codeConfig: LibraryCodeConfig | null } {
  const row = db()
    .prepare(
      `SELECT p.group_id, g.name AS group_name, p.is_library, p.code_config_json
       FROM projects p
       LEFT JOIN groups g ON g.id = p.group_id
       WHERE p.id = ?`,
    )
    .get(projectId) as { group_id: string | null; group_name: string | null; is_library: number; code_config_json: string | null } | undefined;
  if (!row) throw new Error(`没有项目 ${projectId}`);
  return {
    group: row.group_id && row.group_name ? { id: row.group_id, name: row.group_name } : null,
    isLibrary: Boolean(row.is_library),
    codeConfig: row.code_config_json ? (JSON.parse(row.code_config_json) as LibraryCodeConfig) : null,
  };
}

/** 获取项目所属组绑定的全部组件库（按 sort_order 排序，排除项目自身） */
export function getProjectLibraries(projectId: string): LibraryBundle[] {
  const conn = db();
  const rows = conn
    .prepare(
      `SELECT gl.library_project_id AS id, lp.name, lp.code_config_json
       FROM projects p
       JOIN group_libraries gl ON gl.group_id = p.group_id
       JOIN projects lp ON lp.id = gl.library_project_id
       WHERE p.id = ? AND gl.library_project_id != ?
       ORDER BY gl.sort_order ASC, gl.created_at ASC`,
    )
    .all(projectId, projectId) as { id: string; name: string; code_config_json: string | null }[];
  return rows.map((r) => {
    const snap = getProjectSnapshot(r.id);
    return {
      id: r.id,
      name: r.name,
      design: snap.design,
      boards: snap.boards,
      codeConfig: r.code_config_json ? (JSON.parse(r.code_config_json) as LibraryCodeConfig) : null,
    };
  });
}

/** 查找所有所属组绑定了该组件库的其他项目（用于删除保护与外部引用统计） */
export function getLibraryConsumers(libraryProjectId: string): { id: string; name: string }[] {
  return db()
    .prepare(
      `SELECT DISTINCT p.id, p.name
       FROM group_libraries gl
       JOIN projects p ON p.group_id = gl.group_id
       WHERE gl.library_project_id = ? AND p.id != ?
       ORDER BY p.id ASC`,
    )
    .all(libraryProjectId, libraryProjectId) as { id: string; name: string }[];
}

export function getDesign(p: string): Design {
  const row = db().prepare('SELECT pages_json, vars_json, themes_json FROM projects WHERE id = ?').get(p) as
    | { pages_json: string; vars_json: string; themes_json: string }
    | undefined;
  if (!row) throw new Error(`没有项目 ${p}`);
  const pages = JSON.parse(row.pages_json) as Design['pages'];
  const vars = JSON.parse(row.vars_json) as Design['vars'];
  const themes = JSON.parse(row.themes_json) as Design['themes'];
  return {
    ...(vars && Object.keys(vars).length ? { vars } : {}),
    ...(themes && Object.keys(themes).length ? { themes } : {}),
    pages,
  };
}

export function listBoardMeta(p: string): { id: string; name: string; width: number; height: number }[] {
  return db().prepare('SELECT id, name, width, height FROM boards WHERE project_id = ?').all(p) as {
    id: string;
    name: string;
    width: number;
    height: number;
  }[];
}

export function getBoard(p: string, id: string): Node | null {
  const row = db().prepare('SELECT tree_json FROM boards WHERE project_id = ? AND id = ?').get(p, id) as { tree_json: string } | undefined;
  return row ? (JSON.parse(row.tree_json) as Node) : null;
}

export function getAllBoards(p: string): Record<string, Node> {
  const rows = db().prepare('SELECT id, tree_json FROM boards WHERE project_id = ?').all(p) as { id: string; tree_json: string }[];
  const out: Record<string, Node> = {};
  for (const r of rows) out[r.id] = JSON.parse(r.tree_json) as Node;
  return out;
}

export function getProjectSnapshot(p: string): { design: Design; boards: Record<string, Node> } {
  const design = getDesign(p);
  const all = getAllBoards(p);
  const boards: Record<string, Node> = {};
  for (const pg of design.pages) for (const id of pg.boards) if (all[id]) boards[id] = all[id];
  return { design, boards };
}

export function createProject(
  id: string,
  name: string,
  templateDir = join(ROOT, 'template', 'example'),
  opts: { groupId?: string | null; isLibrary?: boolean; preset?: string } = {},
) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('id 只能用小写字母、数字和 -');
  if (hasProject(id)) throw new Error('已有同名项目');
  if (opts.groupId && !hasGroup(opts.groupId)) throw new Error(`没有分组 ${opts.groupId}`);
  const displayName = String(name || id).trim() || id;
  const now = new Date().toISOString();
  // 基于内置官方预设创建组件库（如 antd / shadcn / apple）
  if (opts.preset) {
    const preset = getLibraryPreset(opts.preset);
    if (!preset) throw new Error(`未知内置组件库预设：${opts.preset}`);
    inTx(db(), () => {
      db()
        .prepare(
          'INSERT INTO projects (id, name, pages_json, vars_json, themes_json, group_id, is_library, code_config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          id,
          displayName,
          JSON.stringify(preset.design.pages),
          JSON.stringify(preset.design.vars ?? {}),
          JSON.stringify(preset.design.themes ?? {}),
          opts.groupId ?? null,
          1,
          preset.codeConfig ? JSON.stringify(preset.codeConfig) : null,
          now,
          now,
        );
      const insBoard = db().prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const [bid, node] of Object.entries(preset.boards)) {
        insBoard.run(id, bid, typeof node.name === 'string' && node.name ? node.name : bid, Number(node.width) || 1440, Number(node.height) || 900, dump(node), now);
      }
    });
    return;
  }
  // 新建独立组件库时，初始化专属「00 组件库」画板与示例组件（开箱即可被 Team 绑定复用）
  if (opts.isLibrary) {
    const vars = {
      brand: { type: 'color', value: '#1f6fff' },
      surface: { type: 'color', value: '#ffffff' },
      text: { type: 'color', value: '#18191c' },
      muted: { type: 'color', value: '#61666d' },
      line: { type: 'color', value: '#e3e5e7' },
    };
    const board: Node = {
      id: 'components',
      type: 'frame',
      name: '基础组件',
      width: 1440,
      height: 900,
      layout: 'vertical',
      gap: 24,
      padding: 48,
      fill: '#f7f8fa',
      children: [
        { id: 'lib-title', type: 'text', name: '标题', content: `${displayName} · 组件库`, fontSize: 28, fontWeight: '600', fill: '$text' },
        { id: 'lib-sub', type: 'text', name: '说明', content: '在此画板中创建并标记 reusable: true 的组件，绑定到 Team 后组内所有项目均可实时复用。', fontSize: 14, fill: '$muted' },
        {
          id: 'btn-row',
          type: 'frame',
          name: '按钮组件示例',
          layout: 'horizontal',
          gap: 16,
          alignItems: 'center',
          children: [
            {
              id: 'btn-primary',
              type: 'frame',
              name: '◆ 主按钮',
              reusable: true,
              layout: 'horizontal',
              alignItems: 'center',
              justifyContent: 'center',
              padding: [10, 20],
              cornerRadius: 8,
              fill: '$brand',
              children: [{ id: 'btn-primary-lbl', type: 'text', name: '文字', content: '主要操作', fontSize: 14, fontWeight: '600', fill: '#ffffff' }],
            },
            {
              id: 'btn-secondary',
              type: 'frame',
              name: '◆ 次按钮',
              reusable: true,
              layout: 'horizontal',
              alignItems: 'center',
              justifyContent: 'center',
              padding: [10, 20],
              cornerRadius: 8,
              fill: '$surface',
              stroke: '$line',
              strokeWidth: 1,
              children: [{ id: 'btn-secondary-lbl', type: 'text', name: '文字', content: '次要操作', fontSize: 14, fontWeight: '500', fill: '$text' }],
            },
          ],
        },
      ],
    };
    inTx(db(), () => {
      db()
        .prepare('INSERT INTO projects (id, name, pages_json, vars_json, themes_json, group_id, is_library, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, displayName, JSON.stringify([{ name: '00 组件库', boards: ['components'] }]), JSON.stringify(vars), '{}', null, 1, now, now);
      db()
        .prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, 'components', '基础组件', 1440, 900, dump(board), now);
    });
    return;
  }
  if (existsSync(join(templateDir, 'design.json'))) {
    importLegacyProjectTo(db(), templateDir, { id, name: displayName, overwrite: false });
    if (opts.groupId) setProjectGroup(id, opts.groupId);
    return;
  }
  inTx(db(), () => {
    db()
      .prepare('INSERT INTO projects (id, name, pages_json, vars_json, themes_json, group_id, is_library, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, displayName, JSON.stringify([{ name: '00 开始', boards: ['home'] }]), '{}', '{}', opts.groupId ?? null, 0, now, now);
    const home: Node = { id: 'home', type: 'frame', name: '首页', width: 1440, height: 900, layout: 'vertical', fill: '#ffffff', children: [] };
    db()
      .prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, 'home', '首页', 1440, 900, dump(home), now);
  });
}

// ── 资源（图片） ──
export function listAssets(p: string): AssetMeta[] {
  return db()
    .prepare('SELECT path, mime, size, sha256, created_at FROM assets WHERE project_id = ? ORDER BY path ASC')
    .all(p) as AssetMeta[];
}

export function getAsset(p: string, rawPath: string): AssetRow | null {
  let path: string;
  try {
    path = normalizeAssetPath(rawPath);
  } catch {
    return null;
  }
  const row = db()
    .prepare('SELECT path, mime, size, sha256, data, created_at FROM assets WHERE project_id = ? AND path = ?')
    .get(p, path) as AssetRow | undefined;
  return row ?? null;
}

export function putAsset(p: string, rawPath: string, data: Uint8Array, mime?: string): AssetMeta {
  if (!hasProject(p)) throw new Error(`没有项目 ${p}`);
  if (data.byteLength > MAX_ASSET_BYTES) throw new Error(`资源超过 ${MAX_ASSET_BYTES / 1024 / 1024} MB 限制`);
  const path = normalizeAssetPath(rawPath);
  const resolvedMime = mime || mimeOf(path);
  const sha256 = sha256Of(data);
  const now = new Date().toISOString();
  db()
    .prepare(
      `INSERT INTO assets (project_id, path, mime, size, sha256, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, path) DO UPDATE SET
         mime = excluded.mime,
         size = excluded.size,
         sha256 = excluded.sha256,
         data = excluded.data,
         created_at = excluded.created_at`,
    )
    .run(p, path, resolvedMime, data.byteLength, sha256, data, now);
  return { path, mime: resolvedMime, size: data.byteLength, sha256, created_at: now };
}

export function deleteAsset(p: string, rawPath: string): boolean {
  const path = normalizeAssetPath(rawPath);
  const info = db().prepare('DELETE FROM assets WHERE project_id = ? AND path = ?').run(p, path);
  return Number(info.changes) > 0;
}

// ── 批注 ──
export function listComments(p: string): Comment[] {
  const rows = db()
    .prepare('SELECT id, board_id, x, y, text, created_at FROM comments WHERE project_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(p) as { id: string; board_id: string; x: number; y: number; text: string; created_at: string }[];
  return rows.map((r) => ({ id: r.id, board: r.board_id, x: r.x, y: r.y, text: r.text, at: r.created_at }));
}

export function addComment(p: string, c: { board: string; x: number; y: number; text: string }): Comment[] {
  const id = shortId();
  const at = new Date().toISOString();
  db()
    .prepare('INSERT INTO comments (project_id, id, board_id, x, y, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(p, id, String(c.board), Number(c.x), Number(c.y), String(c.text), at);
  return listComments(p);
}

export function deleteComment(p: string, id: string): Comment[] {
  db().prepare('DELETE FROM comments WHERE project_id = ? AND id = ?').run(p, id);
  return listComments(p);
}

// ── 历史、原子提交与撤销 ──
const itemToFile = (kind: string, targetId: string) => (kind === 'design' ? 'design.json' : `boards/${targetId}.json`);

export function listHistory(p: string): HistSummary[] {
  const rows = db()
    .prepare('SELECT id, seq, at, by, summary, boards_json FROM history WHERE project_id = ? ORDER BY seq ASC')
    .all(p) as { id: string; seq: number; at: string; by: string; summary: string; boards_json: string }[];
  if (!rows.length) return [];
  const itemRows = db()
    .prepare('SELECT history_id, kind, target_id FROM history_items WHERE project_id = ?')
    .all(p) as { history_id: string; kind: string; target_id: string }[];
  const byHist = new Map<string, string[]>();
  for (const it of itemRows) {
    const arr = byHist.get(it.history_id) ?? [];
    arr.push(itemToFile(it.kind, it.target_id));
    byHist.set(it.history_id, arr);
  }
  return rows.map((r) => ({
    id: r.id,
    seq: r.seq,
    at: r.at,
    by: r.by,
    summary: r.summary,
    boards: JSON.parse(r.boards_json) as string[],
    files: byHist.get(r.id) ?? [],
  }));
}

function writeDesignRow(conn: DatabaseSync, p: string, design: Design, now: string) {
  conn
    .prepare('UPDATE projects SET pages_json = ?, vars_json = ?, themes_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(design.pages ?? []), JSON.stringify(design.vars ?? {}), JSON.stringify(design.themes ?? {}), now, p);
}

function writeBoardRow(conn: DatabaseSync, p: string, id: string, node: Node | null, now: string) {
  if (node === null) {
    conn.prepare('DELETE FROM boards WHERE project_id = ? AND id = ?').run(p, id);
    return;
  }
  const name = typeof node.name === 'string' && node.name ? node.name : id;
  const width = Number(node.width) || 1440;
  const height = Number(node.height) || 900;
  conn
    .prepare(
      `INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, id) DO UPDATE SET
         name = excluded.name,
         width = excluded.width,
         height = excluded.height,
         tree_json = excluded.tree_json,
         updated_at = excluded.updated_at`,
    )
    .run(p, id, name, width, height, dump(node), now);
}

/** 事务 T1：读取 before、写入变更并持久化 history + history_items */
export function applyAndRecord(p: string, changes: OpChange[], meta: { by: string; summary: string; boards: string[] }): { historyId: string; seq: number } {
  const conn = db();
  const now = new Date().toISOString();
  const historyId = shortId();
  return inTx(conn, () => {
    const lastSeq = Number((conn.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM history WHERE project_id = ?').get(p) as { m: number }).m);
    const seq = lastSeq + 1;
    const snapshots: { kind: 'design' | 'board'; targetId: string; before: string | null; after: string | null }[] = [];

    for (const c of changes) {
      if (c.kind === 'design') {
        const before = dump(getDesign(p));
        const after = dump(c.content);
        writeDesignRow(conn, p, c.content, now);
        snapshots.push({ kind: 'design', targetId: '', before, after });
      } else {
        const prev = conn.prepare('SELECT tree_json FROM boards WHERE project_id = ? AND id = ?').get(p, c.id) as { tree_json: string } | undefined;
        const before = prev ? prev.tree_json : null;
        const after = c.content === null ? null : dump(c.content);
        writeBoardRow(conn, p, c.id, c.content, now);
        snapshots.push({ kind: 'board', targetId: c.id, before, after });
      }
    }

    conn
      .prepare('INSERT INTO history (project_id, id, seq, at, by, summary, boards_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(p, historyId, seq, now, meta.by, meta.summary, JSON.stringify(meta.boards));
    const insItem = conn.prepare(
      'INSERT INTO history_items (project_id, history_id, kind, target_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const s of snapshots) insItem.run(p, historyId, s.kind, s.targetId, s.before, s.after);
    return { historyId, seq };
  });
}

function restoreItems(conn: DatabaseSync, p: string, historyId: string, now: string) {
  const items = conn
    .prepare('SELECT kind, target_id, before_json FROM history_items WHERE project_id = ? AND history_id = ?')
    .all(p, historyId) as { kind: 'design' | 'board'; target_id: string; before_json: string | null }[];
  for (const it of items) {
    if (it.kind === 'design') {
      if (it.before_json !== null) writeDesignRow(conn, p, JSON.parse(it.before_json) as Design, now);
    } else {
      writeBoardRow(conn, p, it.target_id, it.before_json === null ? null : (JSON.parse(it.before_json) as Node), now);
    }
  }
}

/** 事务 T2（探针失败回滚）：还原指定历史条目并删除该条记录 */
export function rollbackHistoryEntry(p: string, historyId: string) {
  const conn = db();
  const now = new Date().toISOString();
  inTx(conn, () => {
    restoreItems(conn, p, historyId, now);
    conn.prepare('DELETE FROM history WHERE project_id = ? AND id = ?').run(p, historyId);
  });
}

/** 保留最新 keep 条历史（级联删除 history_items） */
export function pruneHistory(p: string, keep = 100) {
  const conn = db();
  const row = conn.prepare('SELECT MAX(seq) AS m FROM history WHERE project_id = ?').get(p) as { m: number | null };
  if (row.m === null || row.m <= keep) return;
  conn.prepare('DELETE FROM history WHERE project_id = ? AND seq <= ?').run(p, row.m - keep);
}

/** 撤销到指定历史条目之前（不传 id 则撤销最新一条） */
export function revertTo(p: string, id?: string): { count: number; summaries: string[]; boards: string[] } | { error: string } {
  const conn = db();
  const now = new Date().toISOString();
  return inTx(conn, () => {
    const target = (
      id
        ? conn.prepare('SELECT id, seq FROM history WHERE project_id = ? AND id = ?').get(p, id)
        : conn.prepare('SELECT id, seq FROM history WHERE project_id = ? ORDER BY seq DESC LIMIT 1').get(p)
    ) as { id: string; seq: number } | undefined;
    if (!target) return { error: id ? '找不到这条历史' : '没有可撤销的改动' };

    const undone = conn
      .prepare('SELECT id, seq, summary, boards_json FROM history WHERE project_id = ? AND seq >= ? ORDER BY seq DESC')
      .all(p, target.seq) as { id: string; seq: number; summary: string; boards_json: string }[];

    for (const h of undone) restoreItems(conn, p, h.id, now);
    conn.prepare('DELETE FROM history WHERE project_id = ? AND seq >= ?').run(p, target.seq);
    return {
      count: undone.length,
      summaries: undone.map((h) => h.summary),
      boards: undone.flatMap((h) => JSON.parse(h.boards_json) as string[]),
    };
  });
}

// ── 旧目录迁移、反向导出 JSON 目录、单项目 .dboard 导入导出 ──
function findLegacyProjectDirs(baseDir: string): { id: string; dir: string }[] {
  if (!existsSync(baseDir)) return [];
  const out: { id: string; dir: string }[] = [];
  for (const name of readdirSync(baseDir)) {
    if (!validProjectId(name)) continue;
    const dir = join(baseDir, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    if (existsSync(join(dir, 'project.json')) && existsSync(join(dir, 'design.json'))) out.push({ id: name, dir });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function walkFiles(dir: string, relBase: string): { rel: string; full: string }[] {
  if (!existsSync(dir)) return [];
  const out: { rel: string; full: string }[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    const rel = posix.join(relBase, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full, rel));
    else if (st.isFile()) out.push({ rel, full });
  }
  return out;
}

type LegacyHist = {
  id: string;
  at: string;
  by: string;
  summary: string;
  boards?: string[];
  files?: { path: string; before: string | null; after: string | null }[];
};

function importLegacyProjectTo(
  conn: DatabaseSync,
  projectDir: string,
  opts: { id?: string; name?: string; overwrite?: boolean } = {},
): MigrateReport {
  const id = opts.id ?? projectDir.replace(/\/+$/, '').split('/').pop() ?? '';
  if (!validProjectId(id)) throw new Error(`非法项目 id：${id}`);
  const projJsonPath = join(projectDir, 'project.json');
  const designJsonPath = join(projectDir, 'design.json');
  if (!existsSync(projJsonPath) || !existsSync(designJsonPath)) throw new Error(`目录缺少 project.json 或 design.json：${projectDir}`);

  const projMeta = JSON.parse(readFileSync(projJsonPath, 'utf8')) as { name?: string };
  const name = (opts.name ?? projMeta.name ?? id).trim() || id;
  const design = JSON.parse(readFileSync(designJsonPath, 'utf8')) as Design;

  // 收集画板（合并 design.pages 引用和 boards/ 下所有 JSON）
  const boardsDir = join(projectDir, 'boards');
  const boardIds = new Set<string>();
  for (const pg of design.pages ?? []) for (const bid of pg.boards ?? []) boardIds.add(bid);
  if (existsSync(boardsDir)) {
    for (const f of readdirSync(boardsDir)) if (f.endsWith('.json')) boardIds.add(f.slice(0, -5));
  }
  const boardMap = new Map<string, { node: Node; raw: string }>();
  let totalNodes = 0;
  for (const bid of boardIds) {
    const f = join(boardsDir, `${bid}.json`);
    if (!existsSync(f)) continue;
    const raw = readFileSync(f, 'utf8');
    const node = JSON.parse(raw) as Node;
    totalNodes += countNodes(node);
    boardMap.set(bid, { node, raw: dump(node) });
  }

  // 收集图片资源
  const assetFiles = walkFiles(join(projectDir, 'images'), 'images').map(({ rel, full }) => {
    const data = readFileSync(full);
    return { path: normalizeAssetPath(rel), mime: mimeOf(rel), size: data.byteLength, sha256: sha256Of(data), data };
  });

  // 收集批注
  const commentsPath = join(projectDir, 'comments.json');
  const commentsList = existsSync(commentsPath) ? (JSON.parse(readFileSync(commentsPath, 'utf8')) as Comment[]) : [];

  // 收集历史（最多保留最新 100 条）
  const histPath = join(projectDir, '.history.json');
  const histList = existsSync(histPath) ? (JSON.parse(readFileSync(histPath, 'utf8')) as LegacyHist[]).slice(-100) : [];

  const now = new Date().toISOString();
  return inTx(conn, () => {
    const exists = Boolean(conn.prepare('SELECT 1 FROM projects WHERE id = ?').get(id));
    if (exists) {
      if (!opts.overwrite) throw new Error(`项目 ${id} 已存在`);
      conn.prepare('DELETE FROM projects WHERE id = ?').run(id);
    }

    conn
      .prepare('INSERT INTO projects (id, name, pages_json, vars_json, themes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, JSON.stringify(design.pages ?? []), JSON.stringify(design.vars ?? {}), JSON.stringify(design.themes ?? {}), now, now);

    const insBoard = conn.prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [bid, { node, raw }] of boardMap) {
      insBoard.run(id, bid, typeof node.name === 'string' && node.name ? node.name : bid, Number(node.width) || 1440, Number(node.height) || 900, raw, now);
    }

    const insAsset = conn.prepare('INSERT INTO assets (project_id, path, mime, size, sha256, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const a of assetFiles) insAsset.run(id, a.path, a.mime, a.size, a.sha256, a.data, now);

    const insComment = conn.prepare('INSERT INTO comments (project_id, id, board_id, x, y, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const seenCommentIds = new Set<string>();
    for (const c of commentsList) {
      let cid = String(c.id || shortId());
      while (seenCommentIds.has(cid)) cid = shortId();
      seenCommentIds.add(cid);
      insComment.run(id, cid, String(c.board), Number(c.x), Number(c.y), String(c.text), String(c.at || now));
    }

    const insHist = conn.prepare('INSERT INTO history (project_id, id, seq, at, by, summary, boards_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const insItem = conn.prepare(
      'INSERT INTO history_items (project_id, history_id, kind, target_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const seenHistIds = new Set<string>();
    let seq = 0;
    for (const h of histList) {
      seq++;
      let hid = String(h.id || shortId());
      while (seenHistIds.has(hid)) hid = shortId();
      seenHistIds.add(hid);
      insHist.run(id, hid, seq, String(h.at || now), String(h.by || 'Agent'), String(h.summary || ''), JSON.stringify(h.boards ?? []));
      const seenKeys = new Set<string>();
      for (const f of h.files ?? []) {
        let kind: 'design' | 'board' | null = null;
        let targetId = '';
        if (f.path === 'design.json') kind = 'design';
        else if (/^boards\/[\w-]+\.json$/.test(f.path)) {
          kind = 'board';
          targetId = f.path.slice(7, -5);
        }
        if (!kind) continue;
        const key = `${kind}:${targetId}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        insItem.run(id, hid, kind, targetId, f.before ?? null, f.after ?? null);
      }
    }

    // 事务内自动对账核验
    const bCount = Number((conn.prepare('SELECT COUNT(*) AS n FROM boards WHERE project_id = ?').get(id) as { n: number }).n);
    const aRows = conn.prepare('SELECT path, sha256 FROM assets WHERE project_id = ?').all(id) as { path: string; sha256: string }[];
    const cCount = Number((conn.prepare('SELECT COUNT(*) AS n FROM comments WHERE project_id = ?').get(id) as { n: number }).n);
    const hCount = Number((conn.prepare('SELECT COUNT(*) AS n FROM history WHERE project_id = ?').get(id) as { n: number }).n);
    if (bCount !== boardMap.size) throw new Error(`迁移对账失败：画板数不一致 (${bCount} != ${boardMap.size})`);
    if (aRows.length !== assetFiles.length) throw new Error(`迁移对账失败：资源数不一致 (${aRows.length} != ${assetFiles.length})`);
    const shaMap = new Map(aRows.map((r) => [r.path, r.sha256]));
    for (const a of assetFiles) if (shaMap.get(a.path) !== a.sha256) throw new Error(`迁移对账失败：资源 ${a.path} 校验和不一致`);
    if (cCount !== commentsList.length) throw new Error(`迁移对账失败：批注数不一致 (${cCount} != ${commentsList.length})`);
    if (hCount !== histList.length) throw new Error(`迁移对账失败：历史数不一致 (${hCount} != ${histList.length})`);

    return { id, name, boards: bCount, nodes: totalNodes, assets: aRows.length, comments: cCount, history: hCount };
  });
}

/** 导入单个旧项目目录或整个工作区目录 */
export function migrateLegacyDir(dir: string, opts: { id?: string; overwrite?: boolean } = {}): MigrateReport[] {
  const full = resolve(dir);
  if (!existsSync(full)) throw new Error(`目录不存在：${full}`);
  if (existsSync(join(full, 'project.json')) && existsSync(join(full, 'design.json'))) {
    return [importLegacyProjectTo(db(), full, opts)];
  }
  const found = findLegacyProjectDirs(full);
  if (!found.length) throw new Error(`在 ${full} 下未找到旧设计稿项目（需含 project.json 与 design.json）`);
  const reports: MigrateReport[] = [];
  for (const item of found) {
    if (!opts.overwrite && hasProject(item.id)) continue;
    reports.push(importLegacyProjectTo(db(), item.dir, { id: item.id, overwrite: opts.overwrite }));
  }
  return reports;
}

/** 双向可逆：将 SQLite 中指定项目无损导出为旧 JSON 目录结构 */
export function dumpProjectToDir(p: string, outDir: string) {
  if (!hasProject(p)) throw new Error(`没有项目 ${p}`);
  const conn = db();
  const proj = conn.prepare('SELECT name FROM projects WHERE id = ?').get(p) as { name: string };
  const design = getDesign(p);
  const boards = conn.prepare('SELECT id, tree_json FROM boards WHERE project_id = ?').all(p) as { id: string; tree_json: string }[];
  const assets = conn.prepare('SELECT path, data FROM assets WHERE project_id = ?').all(p) as { path: string; data: Uint8Array }[];
  const comments = listComments(p);
  const histRows = conn
    .prepare('SELECT id, at, by, summary, boards_json FROM history WHERE project_id = ? ORDER BY seq ASC')
    .all(p) as { id: string; at: string; by: string; summary: string; boards_json: string }[];
  const itemRows = conn
    .prepare('SELECT history_id, kind, target_id, before_json, after_json FROM history_items WHERE project_id = ?')
    .all(p) as { history_id: string; kind: string; target_id: string; before_json: string | null; after_json: string | null }[];

  const target = resolve(outDir);
  mkdirSync(join(target, 'boards'), { recursive: true });
  writeFileSync(join(target, 'project.json'), `${JSON.stringify({ name: proj.name })}\n`);
  writeFileSync(join(target, 'design.json'), dump(design));
  for (const b of boards) writeFileSync(join(target, 'boards', `${b.id}.json`), b.tree_json);
  for (const a of assets) {
    const f = join(target, a.path);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, a.data);
  }
  if (comments.length) writeFileSync(join(target, 'comments.json'), `${JSON.stringify(comments, null, 2)}\n`);
  if (histRows.length) {
    const byHist = new Map<string, { path: string; before: string | null; after: string | null }[]>();
    for (const it of itemRows) {
      const arr = byHist.get(it.history_id) ?? [];
      arr.push({ path: itemToFile(it.kind, it.target_id), before: it.before_json, after: it.after_json });
      byHist.set(it.history_id, arr);
    }
    const histOut = histRows.map((h) => ({
      id: h.id,
      at: h.at,
      by: h.by,
      summary: h.summary,
      boards: JSON.parse(h.boards_json) as string[],
      files: byHist.get(h.id) ?? [],
    }));
    writeFileSync(join(target, '.history.json'), dump(histOut));
  }
  return { path: target, boards: boards.length, assets: assets.length, comments: comments.length, history: histRows.length };
}

/** 导出单个项目为独立的 .dboard 文件（标准 SQLite 单文件，journal_mode=DELETE） */
export function exportProjectToDboard(p: string, outPath: string) {
  if (!hasProject(p)) throw new Error(`没有项目 ${p}`);
  const src = db();
  const target = resolve(outPath);
  mkdirSync(dirname(target), { recursive: true });
  rmSync(target, { force: true });
  rmSync(`${target}-wal`, { force: true });
  rmSync(`${target}-shm`, { force: true });

  const dst = new DatabaseSync(target);
  try {
    initSchema(dst);
    const proj = src.prepare('SELECT * FROM projects WHERE id = ?').get(p) as Record<string, string>;
    const boards = src.prepare('SELECT * FROM boards WHERE project_id = ?').all(p) as Record<string, string | number>[];
    const assets = src.prepare('SELECT * FROM assets WHERE project_id = ?').all(p) as Record<string, string | number | Uint8Array>[];
    const comments = src.prepare('SELECT * FROM comments WHERE project_id = ?').all(p) as Record<string, string | number>[];
    const histories = src.prepare('SELECT * FROM history WHERE project_id = ? ORDER BY seq ASC').all(p) as Record<string, string | number>[];
    const items = src.prepare('SELECT * FROM history_items WHERE project_id = ?').all(p) as Record<string, string | null>[];

    inTx(dst, () => {
      dst
        .prepare('INSERT INTO projects (id, name, pages_json, vars_json, themes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(proj.id, proj.name, proj.pages_json, proj.vars_json, proj.themes_json, proj.created_at, proj.updated_at);
      const ib = dst.prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const b of boards) ib.run(b.project_id, b.id, b.name, b.width, b.height, b.tree_json, b.updated_at);
      const ia = dst.prepare('INSERT INTO assets (project_id, path, mime, size, sha256, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const a of assets) ia.run(a.project_id, a.path, a.mime, a.size, a.sha256, a.data, a.created_at);
      const ic = dst.prepare('INSERT INTO comments (project_id, id, board_id, x, y, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const c of comments) ic.run(c.project_id, c.id, c.board_id, c.x, c.y, c.text, c.created_at);
      const ih = dst.prepare('INSERT INTO history (project_id, id, seq, at, by, summary, boards_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const h of histories) ih.run(h.project_id, h.id, h.seq, h.at, h.by, h.summary, h.boards_json);
      const ii = dst.prepare('INSERT INTO history_items (project_id, history_id, kind, target_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)');
      for (const it of items) ii.run(it.project_id, it.history_id, it.kind, it.target_id, it.before_json, it.after_json);
    });
    // 切换为 DELETE 模式并整理，保证产物是单一独立文件，不遗留 -wal / -shm
    dst.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE; VACUUM;');
    return { path: target, boards: boards.length, assets: assets.length, comments: comments.length, history: histories.length };
  } finally {
    dst.close();
  }
}

/** 从独立 .dboard 文件导入项目到当前主库 */
export function importProjectFromDboard(filePath: string, opts: { id?: string; overwrite?: boolean } = {}) {
  const full = resolve(filePath);
  if (!existsSync(full)) throw new Error(`文件不存在：${full}`);
  const src = new DatabaseSync(full, { readOnly: true });
  try {
    const projs = src.prepare('SELECT * FROM projects').all() as Record<string, string>[];
    if (!projs.length) throw new Error('dboard 文件里没有项目');
    if (projs.length > 1 && opts.id) throw new Error('dboard 文件包含多个项目，不能同时指定单个 --id');
    const dst = db();
    const results: { id: string; name: string; boards: number; assets: number; comments: number; history: number }[] = [];
    for (const proj of projs) {
      const targetId = opts.id ?? proj.id;
      if (!validProjectId(targetId)) throw new Error(`非法项目 id：${targetId}`);
      const boards = src.prepare('SELECT * FROM boards WHERE project_id = ?').all(proj.id) as Record<string, string | number>[];
      const assets = src.prepare('SELECT * FROM assets WHERE project_id = ?').all(proj.id) as Record<string, string | number | Uint8Array>[];
      const comments = src.prepare('SELECT * FROM comments WHERE project_id = ?').all(proj.id) as Record<string, string | number>[];
      const histories = src.prepare('SELECT * FROM history WHERE project_id = ? ORDER BY seq ASC').all(proj.id) as Record<string, string | number>[];
      const items = src.prepare('SELECT * FROM history_items WHERE project_id = ?').all(proj.id) as Record<string, string | null>[];
      inTx(dst, () => {
        const exists = Boolean(dst.prepare('SELECT 1 FROM projects WHERE id = ?').get(targetId));
        if (exists) {
          if (!opts.overwrite) throw new Error(`项目 ${targetId} 已存在（可传 --id 改名或 --overwrite 覆盖）`);
          dst.prepare('DELETE FROM projects WHERE id = ?').run(targetId);
        }
        dst
          .prepare('INSERT INTO projects (id, name, pages_json, vars_json, themes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(targetId, proj.name, proj.pages_json, proj.vars_json, proj.themes_json, proj.created_at, proj.updated_at);
        const ib = dst.prepare('INSERT INTO boards (project_id, id, name, width, height, tree_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const b of boards) ib.run(targetId, b.id, b.name, b.width, b.height, b.tree_json, b.updated_at);
        const ia = dst.prepare('INSERT INTO assets (project_id, path, mime, size, sha256, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const a of assets) ia.run(targetId, a.path, a.mime, a.size, a.sha256, a.data, a.created_at);
        const ic = dst.prepare('INSERT INTO comments (project_id, id, board_id, x, y, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const c of comments) ic.run(targetId, c.id, c.board_id, c.x, c.y, c.text, c.created_at);
        const ih = dst.prepare('INSERT INTO history (project_id, id, seq, at, by, summary, boards_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const h of histories) ih.run(targetId, h.id, h.seq, h.at, h.by, h.summary, h.boards_json);
        const ii = dst.prepare('INSERT INTO history_items (project_id, history_id, kind, target_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)');
        for (const it of items) ii.run(targetId, it.history_id, it.kind, it.target_id, it.before_json, it.after_json);
      });
      results.push({ id: targetId, name: proj.name, boards: boards.length, assets: assets.length, comments: comments.length, history: histories.length });
    }
    return results;
  } finally {
    src.close();
  }
}
