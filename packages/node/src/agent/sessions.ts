import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Intent, SessionRow, TaskView } from './types.js';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;

/** 当前进程内真正活跃的任务（用于区分运行中与崩溃/重启残留的孤儿会话） */
const activeSessionIds = new Set<string>();

export function markSessionActive(id: string): void {
  activeSessionIds.add(id);
}

export function markSessionInactive(id: string): void {
  activeSessionIds.delete(id);
}

export function isSessionActive(id: string): boolean {
  return activeSessionIds.has(id);
}

/** 清理孤儿 running 会话：无活跃进程/重启残留 → interrupted（E7） */
export function cleanupOrphanSessions(root: string): number {
  const db = openSessionsDb(root);
  try {
    const rows = db.prepare("SELECT id FROM sessions WHERE status='running'").all() as { id: string }[];
    if (!rows.length) return 0;
    const now = new Date().toISOString();
    let n = 0;
    for (const r of rows) {
      if (activeSessionIds.has(r.id)) continue;
      db.prepare('UPDATE sessions SET status=?, updated_at=? WHERE id=?').run('interrupted', now, r.id);
      const seqRow = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS seq FROM task_logs WHERE task_id=?').get(r.id) as any;
      db.prepare('INSERT INTO task_logs(task_id,seq,line,created_at) VALUES(?,?,?,?)')
        .run(r.id, Number(seqRow?.seq ?? 1), '任务中断（服务重启或无活跃进程）', now);
      n++;
    }
    return n;
  } finally { db.close(); }
}

/**
 * 会话与调用日志存储（语义独立于索引；使用独立 .steamer/sessions.db，
 * 确保 refresh 是 index.db 唯一写入者，同时保持附录 B 的 sessions/invocation_log 结构）。
 */
export function openSessionsDb(root: string): DatabaseSync {
  mkdirSync(`${root}/.steamer`, { recursive: true });
  const db = new DatabaseSync(`${root}/.steamer/sessions.db`);
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      agent_session_id TEXT,
      kind TEXT NOT NULL,
      intent TEXT NOT NULL,
      entity_name TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      params_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id);
    CREATE TABLE IF NOT EXISTS invocation_log (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      intent TEXT NOT NULL,
      entity_name TEXT,
      files_included TEXT NOT NULL,
      budget_level TEXT,
      estimated_tokens INTEGER,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      duration_ms INTEGER,
      ok INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_invocation_project ON invocation_log(project_id, created_at);
    CREATE TABLE IF NOT EXISTS task_logs (
      task_id TEXT NOT NULL, seq INTEGER NOT NULL, line TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (task_id, seq)
    );
  `);
  // N18：旧库迁移，补 params_json 列
  const cols = db.prepare('PRAGMA table_info(sessions)').all() as { name?: string }[];
  if (!cols.some(c => String(c.name ?? '').toLowerCase() === 'params_json')) {
    db.exec('ALTER TABLE sessions ADD COLUMN params_json TEXT');
  }
  return db;
}

function serializeParams(params?: Record<string, unknown>): string | null {
  if (!params || typeof params !== 'object') return null;
  if (!Object.keys(params).length) return null;
  try { return JSON.stringify(params); } catch { return null; }
}

function parseParams(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function createSession(
  root: string, projectId: string, intent: Intent, entity: string | undefined,
  kind: 'task' | 'chat' = 'task',
  params?: Record<string, unknown>,
): SessionRow {
  const db = openSessionsDb(root);
  const now = new Date().toISOString();
  const row: SessionRow = {
    id: randomUUID(), project_id: projectId || 'default', kind, intent,
    entity_name: entity, status: 'running', created_at: now, updated_at: now,
    ...(params ? { params } : {}),
  };
  db.prepare('INSERT INTO sessions(id,project_id,agent_session_id,kind,intent,entity_name,status,created_at,updated_at,params_json) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(row.id, row.project_id, null, row.kind, row.intent, row.entity_name ?? null, row.status, row.created_at, row.updated_at, serializeParams(params));
  db.close();
  return row;
}

export function updateSession(
  root: string, id: string, patch: { status?: string; agentSessionId?: string },
): void {
  const db = openSessionsDb(root);
  const now = new Date().toISOString();
  try {
    if (patch.agentSessionId !== undefined) {
      db.prepare('UPDATE sessions SET agent_session_id=?, updated_at=? WHERE id=?').run(patch.agentSessionId, now, id);
    }
    if (patch.status !== undefined) {
      db.prepare('UPDATE sessions SET status=?, updated_at=? WHERE id=?').run(patch.status, now, id);
    }
  } finally { db.close(); }
}

export function getAgentSessionId(root: string, id: string): string | undefined {
  const db = openSessionsDb(root);
  try {
    const r = db.prepare('SELECT agent_session_id FROM sessions WHERE id=?').get(id) as any;
    return r?.agent_session_id ?? undefined;
  } finally { db.close(); }
}

export function appendTaskLog(root: string, taskId: string, line: string): void {
  const db = openSessionsDb(root);
  try {
    const row = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS seq FROM task_logs WHERE task_id=?').get(taskId) as any;
    db.prepare('INSERT INTO task_logs(task_id,seq,line,created_at) VALUES(?,?,?,?)').run(taskId, Number(row?.seq ?? 1), line, new Date().toISOString());
  } finally { db.close(); }
}

export function getTaskLogs(root: string, taskId: string): string[] {
  const db = openSessionsDb(root);
  try {
    return (db.prepare('SELECT line FROM task_logs WHERE task_id=? ORDER BY seq').all(taskId) as any[]).map(r => r.line);
  } finally { db.close(); }
}

export function startInvocation(
  root: string, id: string, projectId: string, intent: string, entity: string | undefined,
  filesIncluded: string[], budgetLevel: string, estimatedTokens: number,
): void {
  const db = openSessionsDb(root);
  try {
    db.prepare(`INSERT OR REPLACE INTO invocation_log
      (id,project_id,intent,entity_name,files_included,budget_level,estimated_tokens,created_at)
      VALUES(?,?,?,?,?,?,?,?)`)
      .run(id, projectId, intent, entity ?? null, JSON.stringify(filesIncluded), budgetLevel, estimatedTokens, new Date().toISOString());
  } finally { db.close(); }
}

export function finishInvocation(
  root: string, id: string,
  opts: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; durationMs: number; ok: boolean },
): void {
  const db = openSessionsDb(root);
  try {
    db.prepare(`UPDATE invocation_log SET input_tokens=?, output_tokens=?, cache_read_tokens=?, duration_ms=?, ok=? WHERE id=?`)
      .run(opts.inputTokens ?? 0, opts.outputTokens ?? 0, opts.cacheReadTokens ?? 0, opts.durationMs, opts.ok ? 1 : 0, id);
  } finally { db.close(); }
}

export function listTasks(root: string, limit = 50): TaskView[] {
  cleanupOrphanSessions(root);
  const db = openSessionsDb(root);
  try {
    const rows = db.prepare(`
      SELECT s.*, i.files_included, i.estimated_tokens, i.input_tokens, i.output_tokens,
             i.cache_read_tokens, i.duration_ms, i.ok, i.budget_level
      FROM sessions s LEFT JOIN invocation_log i ON i.id = s.id
      ORDER BY s.created_at DESC LIMIT ?
    `).all(limit) as any[];
    return rows.map(r => {
      const { params_json, ...rest } = r;
      return {
        ...rest,
        files_included: r.files_included ? JSON.parse(r.files_included) : [],
        params: parseParams(params_json),
        logs: [],
      };
    });
  } finally { db.close(); }
}

export function getTask(root: string, id: string): TaskView | undefined {
  const db = openSessionsDb(root);
  try {
    const r = db.prepare(`
      SELECT s.*, i.files_included, i.estimated_tokens, i.input_tokens, i.output_tokens,
             i.cache_read_tokens, i.duration_ms, i.ok, i.budget_level
      FROM sessions s LEFT JOIN invocation_log i ON i.id = s.id WHERE s.id = ?
    `).get(id) as any;
    if (!r) return undefined;
    const { params_json, ...rest } = r;
    return {
      ...rest,
      files_included: r.files_included ? JSON.parse(r.files_included) : [],
      params: parseParams(params_json),
      logs: getTaskLogs(root, id),
      isNewSession: r.intent !== 'chat',
    };
  } finally { db.close(); }
}

export function getSessionRow(root: string, id: string): SessionRow | undefined {
  const db = openSessionsDb(root);
  try {
    const r = db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as any;
    return r ?? undefined;
  } finally { db.close(); }
}

export function listSessions(root: string, projectId = 'default'): SessionRow[] {
  const db = openSessionsDb(root);
  try {
    return db.prepare('SELECT * FROM sessions WHERE project_id=? ORDER BY created_at DESC').all(projectId) as any[];
  } finally { db.close(); }
}

export function countRunningTasks(root: string): number {
  cleanupOrphanSessions(root);
  const db = openSessionsDb(root);
  try {
    const r = db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE status='running'").get() as any;
    return Number(r?.n ?? 0);
  } finally { db.close(); }
}
