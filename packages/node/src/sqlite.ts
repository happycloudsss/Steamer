import { createRequire } from 'node:module';
import { mkdirSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { stableStringify, type Manifest, type ParsedSpec, type LintIssue } from '@steamer/core';

// 用 createRequire 加载 node:sqlite，避免旧版 Vite/Vitest 不识别该内置模块
const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;

/** 权威索引读写（仅 refresh 写 entities/details/relations/architecture/meta；WAL） */
export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA synchronous=NORMAL');
  initSchema(db);
  return db;
}

/** 只读连接（API/查询层只用它；不执行 PRAGMA 写入/建表，确保 index.db 仅 refresh 写） */
export function openReadonlyDb(path: string): DatabaseSync {
  // D5：绝不回退读写连接（否则会静默创建/修改 index.db），失败显式报错
  if (!existsSync(path)) throw new Error(`索引数据库不存在，无法只读打开: ${path}`);
  try {
    return new (DatabaseSync as any)(path, { readOnly: true });
  } catch (err: any) {
    throw new Error(`只读打开索引数据库失败: ${path}: ${err?.message ?? err}`);
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entities (name TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS details (name TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS relations (
      from_entity TEXT NOT NULL, to_entity TEXT NOT NULL,
      kind TEXT NOT NULL, field TEXT,
      PRIMARY KEY (from_entity, to_entity, kind, field)
    );
    CREATE TABLE IF NOT EXISTS architecture (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS specs (name TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lint_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_id TEXT NOT NULL, level TEXT NOT NULL, target TEXT NOT NULL,
      message TEXT NOT NULL, confidence REAL, fixable INTEGER, entity TEXT
    );
  `);
}

export function txn<T>(db: DatabaseSync, tx: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = tx();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}

export function getMeta(db: DatabaseSync, key: string): string | undefined {
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value?: string } | undefined;
    return row?.value;
  } catch {
    return undefined;
  }
}

/** 全量重建写入（事务内）；排序后写入保证确定性 */
export function writeManifestToDb(db: DatabaseSync, manifest: Manifest, parsedSpecs?: ParsedSpec[]): number {
  const prev = Number(getMeta(db, 'indexVersion') ?? '0') || 0;
  const nextVersion = prev + 1;
  txn(db, () => {
    db.exec('DELETE FROM entities');
    db.exec('DELETE FROM details');
    db.exec('DELETE FROM relations');
    db.exec('DELETE FROM architecture');
    db.exec('DELETE FROM specs');
    if (parsedSpecs) {
      // N1：按路径排序后同名只保留第一个，主键绝不因重复 spec 失败
      const insS = db.prepare('INSERT OR IGNORE INTO specs(name,json) VALUES(?,?)');
      const sorted = parsedSpecs.slice().sort((a, b) => (a.path ?? a.name).localeCompare(b.path ?? b.name));
      const seen = new Set<string>();
      for (const s of sorted) {
        if (seen.has(s.name)) continue;
        seen.add(s.name);
        insS.run(s.name, stableStringify(s));
      }
    }
    const insE = db.prepare('INSERT INTO entities(name,json) VALUES(?,?)');
    for (const name of Object.keys(manifest.entities).sort()) {
      insE.run(name, stableStringify(manifest.entities[name]));
    }
    const insD = db.prepare('INSERT INTO details(name,json) VALUES(?,?)');
    for (const name of Object.keys(manifest.details).sort()) {
      insD.run(name, stableStringify(manifest.details[name]));
    }
    const insR = db.prepare('INSERT OR REPLACE INTO relations(from_entity,to_entity,kind,field) VALUES(?,?,?,?)');
    for (const r of manifest.relations) insR.run(r.from, r.to, r.kind, r.field ?? null);
    if (manifest.architecture) {
      db.prepare('INSERT INTO architecture(id,json) VALUES(?,?)').run('arch', stableStringify(manifest.architecture));
    }
    setMeta(db, 'schemaVersion', String(manifest.schemaVersion));
    setMeta(db, 'updatedAt', manifest.updatedAt);
    setMeta(db, 'indexVersion', String(nextVersion));
    setMeta(db, 'manifestVersion', String(manifest.version));
    setMeta(db, 'pipeline', JSON.stringify(manifest.pipeline));
    setMeta(db, 'stacks', JSON.stringify(manifest.stacks));
  });
  return nextVersion;
}

export function readManifestFromDb(db: DatabaseSync): Manifest {
  const entities: Manifest['entities'] = {};
  for (const row of db.prepare('SELECT name,json FROM entities ORDER BY name').all() as { name: string; json: string }[]) {
    entities[row.name] = JSON.parse(row.json);
  }
  const details: Manifest['details'] = {};
  for (const row of db.prepare('SELECT name,json FROM details ORDER BY name').all() as { name: string; json: string }[]) {
    details[row.name] = JSON.parse(row.json);
  }
  const relations = (db.prepare('SELECT from_entity,to_entity,kind,field FROM relations ORDER BY from_entity, kind, to_entity, field').all() as any[])
    .map(r => ({ from: r.from_entity, to: r.to_entity, kind: r.kind, field: r.field ?? undefined }));
  const archRow = db.prepare('SELECT json FROM architecture WHERE id=?').get('arch') as { json?: string } | undefined;
  let pipeline: any = ['spec', 'pseudo', 'impl', 'test', 'sync'];
  let stacks: any = [];
  try { pipeline = JSON.parse(getMeta(db, 'pipeline') ?? 'null') ?? pipeline; } catch { /* ignore */ }
  try { stacks = JSON.parse(getMeta(db, 'stacks') ?? '[]'); } catch { /* ignore */ }
  return {
    version: 1,
    updatedAt: getMeta(db, 'updatedAt') ?? '',
    schemaVersion: Number(getMeta(db, 'schemaVersion') ?? '1'),
    pipeline, stacks, entities, details, relations,
    architecture: archRow?.json ? JSON.parse(archRow.json) : undefined,
  };
}

export function getIndexVersion(db: DatabaseSync): number {
  return Number(getMeta(db, 'indexVersion') ?? '0') || 0;
}

export function readSpecsFromDb(db: DatabaseSync): ParsedSpec[] {
  try {
    return (db.prepare('SELECT json FROM specs ORDER BY name').all() as { json: string }[]).map(r => JSON.parse(r.json));
  } catch {
    return [];
  }
}

export function writeLintIssues(db: DatabaseSync, issues: LintIssue[]): void {
  txn(db, () => {
    db.exec('DELETE FROM lint_issues');
    const ins = db.prepare('INSERT INTO lint_issues(rule_id,level,target,message,confidence,fixable,entity) VALUES(?,?,?,?,?,?,?)');
    for (const i of issues) {
      ins.run(i.ruleId, i.level, i.target, i.message, i.confidence ?? null, i.fixable ? 1 : 0, i.entity ?? null);
    }
    setMeta(db, 'lintCounts', JSON.stringify({
      red: issues.filter(i => i.level === 'error').length,
      yellow: issues.filter(i => i.level === 'warn').length,
      suggest: issues.filter(i => i.level === 'suggestion').length,
      info: issues.filter(i => i.level === 'info').length,
    }));
  });
}

export function readLintIssues(db: DatabaseSync): LintIssue[] {
  try {
    const rows = db.prepare('SELECT rule_id,level,target,message,confidence,fixable,entity FROM lint_issues ORDER BY id').all() as any[];
    return rows.map(r => ({
      ruleId: r.rule_id, level: r.level, target: r.target, message: r.message,
      confidence: r.confidence ?? undefined, fixable: r.fixable ? true : undefined,
      entity: r.entity ?? undefined,
    }));
  } catch {
    return [];
  }
}

export function readLintCounts(db: DatabaseSync): { red: number; yellow: number; suggest: number; info: number } {
  try {
    const raw = getMeta(db, 'lintCounts');
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { red: 0, yellow: 0, suggest: 0, info: 0 };
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, path);
}

export function summaryOf(m: Manifest): Record<string, any> {
  const entities: Record<string, any> = {};
  for (const name of Object.keys(m.entities).sort()) {
    const e = m.entities[name];
    entities[name] = {
      state: e.spec.state,
      sync: e.sync.state,
      spec: e.spec.path,
      owner: e.owner,
      context: e.context,
    };
  }
  const details: Record<string, any> = {};
  for (const name of Object.keys(m.details).sort()) {
    const d = m.details[name];
    details[name] = { kind: d.kind, status: d.status, bindsTo: d.bindsTo, path: d.path };
  }
  return { version: m.version, schemaVersion: m.schemaVersion, updatedAt: m.updatedAt, entities, details };
}

/** 分片 JSON 原子导出：entities/<Name>.json → index.json 最后写（提交点）；字节级确定 */
export function exportShards(root: string, m: Manifest): void {
  const dir = `${root}/.steamer/manifest`;
  mkdirSync(`${dir}/entities`, { recursive: true });
  for (const name of Object.keys(m.entities).sort()) {
    atomicWrite(`${dir}/entities/${name}.json`, stableStringify(m.entities[name], 2) + '\n');
  }
  if (m.architecture) {
    atomicWrite(`${dir}/architecture.json`, stableStringify(m.architecture, 2) + '\n');
  }
  atomicWrite(`${dir}/index.json`, stableStringify(summaryOf(m), 2) + '\n');
}

/** SQLite 提交后若导出失败（崩溃），下次 refresh 会从 SQLite 全量重导 */
export function ensureManifestDir(root: string): void {
  if (!existsSync(`${root}/.steamer`)) mkdirSync(`${root}/.steamer`, { recursive: true });
}
