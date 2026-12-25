import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applySpecPatch, computePreflight, computeSchemaModelHash, parseDetailFile, parseSpecFile, parseYaml,
  renderMarkdown, schemaExportContent, schemaRelations, serializeSpec, splitFrontmatter,
  type LintIssue, type ParsedSpec, type SpecPatch,
} from '@steamer/core';
import {
  addAnnotation, buildLintContext, cancelTask, checkCliHealth, commitDiff, computeCascadeImpact, deleteDraft, draftFile,
  ensureDefaultAdapters, getIndexVersion, hasAdapter, isIntent, listDrafts, listTasks, getTask,
  loadAnnotations, manifestExists, proposeDiff,
  readLintCounts, readLintIssues, readManifestFromDb, readProjectConfig, readSpecsFromDb,
  openReadonlyDb, refresh, SANDBOX_SLOTS, startIntent, subscribe, writeProjectConfig, countRunningTasks,
  readRelationsLayout, writeRelationsLayout, clearRelationsLayout,
  readSchemaLayout, writeSchemaLayout, clearSchemaLayout, verifyPostgresDdl, buildSchemaMigrationDraft,
  type Intent, type ContextTarget,
} from '@steamer/node';
import { getRoot, getWorkspaceInfo, initWorkspace, openWorkspace } from './state.js';

const SANDBOX_HEADERS = { 'x-content-type-options': 'nosniff' };

export const app = new Hono();

ensureDefaultAdapters();

app.onError((err: any, c) => {
  console.error('[steamer] 未处理异常:', err);
  return c.json({ error: err?.message ?? 'Internal Server Error' }, 500);
});

/* ============ A2/N7：本地 API Host/Origin 与 Content-Type 防护 ============ */
function parseHostHeader(raw: string | undefined): { hostname: string; port: string } | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  if (value === '::1') return { hostname: '::1', port: '80' };
  try {
    const u = new URL(`http://${value}`);
    return {
      hostname: u.hostname.replace(/^\[|\]$/g, '').toLowerCase(),
      port: u.port || '80',
    };
  } catch {
    return null;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

app.use('/api/*', async (c, next) => {
  const method = c.req.method.toUpperCase();
  // N7：/api/* 的 Host 必须是本机回环，防御 DNS rebinding（Host 与 Origin 均为攻击者域名）
  const rawHost = c.req.header('host') ?? new URL(c.req.url).host;
  const reqHost = parseHostHeader(rawHost);
  if (!reqHost || !isLoopbackHostname(reqHost.hostname)) {
    return c.json({ error: '拒绝非本机 Host 请求' }, 403);
  }
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();
  const origin = c.req.header('origin');
  if (origin !== undefined && origin !== '') {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { return c.json({ error: '非法 Origin' }, 403); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return c.json({ error: '拒绝跨站写请求' }, 403);
    const originHostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!isLoopbackHostname(originHostname)) return c.json({ error: '拒绝跨站写请求' }, 403);
    const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    const sameAsHost = originHostname === reqHost.hostname && originPort === reqHost.port;
    // 开发模式 Vite 代理：仅放行 localhost/127.0.0.1:5173 这一个 dev origin
    const devOrigin = (originHostname === 'localhost' || originHostname === '127.0.0.1') && originPort === '5173';
    if (!sameAsHost && !devOrigin) return c.json({ error: '拒绝跨站写请求' }, 403);
  }
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const path = c.req.path;
    const bodylessAction = path === '/api/refresh' || /^\/api\/tasks\/[^/]+\/cancel$/.test(path);
    if (!bodylessAction) {
      const ct = (c.req.header('content-type') ?? '').toLowerCase().split(';')[0].trim();
      if (ct !== 'application/json') {
        return c.json({ error: '请求 Content-Type 必须为 application/json' }, 415);
      }
    }
  }
  return next();
});

function safeDecode(s: string): string | null {
  try { return decodeURIComponent(s); } catch { return null; }
}

function dbFile() {
  return `${getRoot()}/.steamer/index.db`;
}

// API 层一律只读连接，绝不写 index.db（refresh 是唯一写入者）
function readManifestOrThrow() {
  if (!manifestExists(getRoot())) return null;
  const db = openReadonlyDb(dbFile());
  try { return readManifestFromDb(db); } finally { db.close(); }
}

function readSpecs(): ParsedSpec[] {
  if (!manifestExists(getRoot())) return [];
  const db = openReadonlyDb(dbFile());
  try { return readSpecsFromDb(db); } finally { db.close(); }
}

function readLintFromDb(): LintIssue[] {
  if (!manifestExists(getRoot())) return [];
  const db = openReadonlyDb(dbFile());
  try { return readLintIssues(db); } finally { db.close(); }
}

function readCountsFromDb() {
  if (!manifestExists(getRoot())) return { red: 0, yellow: 0, suggest: 0, info: 0 };
  const db = openReadonlyDb(dbFile());
  try { return readLintCounts(db); } finally { db.close(); }
}

function readVersion(): number {
  if (!manifestExists(getRoot())) return 0;
  const db = openReadonlyDb(dbFile());
  try { return getIndexVersion(db); } finally { db.close(); }
}

/* ============ workspace / settings ============ */
app.get('/api/workspace', c => c.json(getWorkspaceInfo()));

app.post('/api/workspace/open', async c => {
  const body = await c.req.json().catch(() => ({}));
  const r = openWorkspace(String(body.path ?? ''));
  if (!r.ok) return c.json({ ok: false, error: r.error }, 400);
  try {
    const res = await refresh(getRoot());
    return c.json({ ok: true, workspace: getWorkspaceInfo(), refresh: { version: res.version, stale: res.stale, lint: res.lint, skipped: !!res.skipped, diagnostics: res.diagnostics } });
  } catch (e: any) {
    return c.json({ ok: false, error: `索引刷新失败: ${e?.message ?? String(e)}` }, 500);
  }
});

/* ============ N14：适配器健康检查 ============ */
app.get('/api/cli/health', c => c.json(checkCliHealth(getRoot())));

app.get('/api/settings', c => {
  const config = readProjectConfig(getRoot());
  return c.json({
    config,
    configPath: '.steamer/config.json',
    projectRoot: getRoot(),
    note: '此文件进 git；凭证由 `zcode login` 写入 ~/.zcode，不进本文件',
  });
});

app.put('/api/settings', async c => {
  let patch: any;
  try { patch = await c.req.json(); } catch { return c.json({ error: '请求体必须是合法 JSON 对象' }, 400); }
  try {
    const saved = writeProjectConfig(getRoot(), patch);
    return c.json({ ok: true, config: saved, configPath: '.steamer/config.json' });
  } catch (e: any) {
    return c.json({ error: e?.message ?? String(e) }, 400);
  }
});

/* ============ D4：手动刷新索引 ============ */
app.post('/api/refresh', async c => {
  try {
    const res = await refresh(getRoot());
    return c.json({ ok: true, ...res });
  } catch (e: any) {
    return c.json({ error: e?.message ?? String(e) }, 500);
  }
});

/* ============ manifest ============ */
app.get('/api/manifest/summary', c => {
  const m = readManifestOrThrow();
  const counts = readCountsFromDb();
  const version = readVersion();
  if (!m) {
    return c.json({
      empty: true, entityCount: 0, staleCount: 0, detailCount: 0,
      lint: { red: 0, yellow: 0, suggest: 0 }, runningTasks: countRunningTasks(getRoot()),
      indexVersion: version, updatedAt: '', contexts: [],
    });
  }
  const entities = Object.values(m.entities);
  const contexts = [...new Set(Object.values(m.architecture?.entityContext ?? {}).concat(entities.map(e => e.context ?? '').filter(Boolean)))].sort();
  return c.json({
    empty: entities.length === 0,
    entityCount: entities.length,
    staleCount: entities.filter(e => e.sync.state === 'stale').length,
    detailCount: Object.keys(m.details).length,
    lint: { red: counts.red, yellow: counts.yellow, suggest: counts.suggest },
    runningTasks: countRunningTasks(getRoot()),
    indexVersion: version,
    updatedAt: m.updatedAt,
    contexts,
    adrCount: m.architecture?.adr.length ?? 0,
  });
});

app.get('/api/manifest/matrix', c => {
  const m = readManifestOrThrow();
  if (!m) return c.json({ rows: [], updatedAt: '', lanes: lanesMeta() });
  const annotations = loadAnnotations(getRoot());
  const rows = Object.keys(m.entities).sort().map(name => {
    const e = m.entities[name];
    const entityAnns = annotations.filter(a => a.target.ref === name || a.target.ref.startsWith(name + '.'));
    const detailCount = Object.values(m.details).filter(d => d.bindsTo.includes(name)).length;
    const completeness = rollupEntityCompleteness(e);
    return {
      name,
      owner: e.owner,
      context: e.context,
      tags: [...new Set([...(e.tags ?? []), ...entityAnns.flatMap(a => a.tags)])],
      completeness,
      spec: e.spec,
      pseudo: e.pseudo,
      impl: e.impl,
      test: e.test,
      sync: e.sync,
      staleReason: e.staleReason,
      fe: e.fe,
      arch: e.arch,
      detailCount,
      ui: e.ui,
      summary: e.summary,
    };
  });
  return c.json({ rows, updatedAt: m.updatedAt, indexVersion: readVersion(), lanes: lanesMeta() });
});

function lanesMeta() {
  return {
    backend: ['spec', 'pseudo', 'impl', 'test', 'sync'],
    frontend: ['uiDetail', 'impl', 'test'],
    arch: ['design', 'impl', 'check'],
  };
}

function rollupEntityCompleteness(e: any): 'none' | 'unknown' | 'partial' | 'complete' {
  const rank: Record<string, number> = { none: 0, unknown: 1, partial: 2, complete: 3 };
  const list = Object.values(e.impl ?? {}) as any[];
  if (!list.length) return 'none';
  let worst: 'none' | 'unknown' | 'partial' | 'complete' = 'complete';
  for (const b of list) {
    const c = typeof b?.completeness === 'string' && b.completeness in rank
      ? b.completeness as 'none' | 'unknown' | 'partial' | 'complete'
      : 'unknown';
    if (rank[c] < rank[worst]) worst = c;
  }
  return worst;
}

app.get('/api/manifest/entity/:name', c => {
  const name = c.req.param('name');
  const m = readManifestOrThrow();
  if (!m || !m.entities[name]) return c.json({ error: `实体不存在: ${name}` }, 404);
  const e = m.entities[name];
  const specs = readSpecs();
  const parsed = specs.find(s => s.name === name);
  const details = Object.values(m.details).filter(d => d.bindsTo.includes(name));
  const annotations = loadAnnotations(getRoot()).filter(a => a.target.ref === name || a.target.ref.startsWith(name + '.'));
  const dependencies = m.relations.filter(r => r.from === name || r.to === name);
  return c.json({
    name,
    overview: {
      name,
      owner: e.owner,
      context: e.context,
      specVersion: e.spec.version,
      specState: e.spec.state,
      sync: e.sync,
      staleReason: e.staleReason,
      completeness: rollupEntityCompleteness(e),
      detailCount: details.length,
      tags: [...new Set([...(e.tags ?? []), ...annotations.flatMap(a => a.tags)])],
      summary: e.summary,
      ui: e.ui,
      specPath: e.spec.path,
    },
    entity: e,
    spec: parsed,
    details,
    annotations,
    relations: dependencies,
    artifacts: {
      spec: e.spec.path,
      pseudo: e.pseudo.path ?? null,
      impl: Object.values(e.impl).map(i => i.path).filter(Boolean),
      uiDetails: details.filter(d => d.kind === 'ui').map(d => d.path),
      arch: m.architecture ? 'architecture/modules.md' : null,
    },
  });
});

/* ============ relations ============ */
function edgeKeyBase(e: { from: string; to: string; kind: string; field?: string }): string {
  return `${e.from}|${e.to}|${e.kind}|${e.field ?? ''}`;
}

/** 为派生关系补稳定 id（布局以 id 为 key；同 key 重复边追加确定性序号） */
function withEdgeIds<T extends { from: string; to: string; kind: string; field?: string }>(edges: T[]): (T & { id: string })[] {
  const seen = new Map<string, number>();
  return edges.map(e => {
    const base = edgeKeyBase(e);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...e, id: n === 1 ? base : `${base}#${n}` };
  });
}

app.get('/api/relations', c => {
  const m = readManifestOrThrow();
  if (!m) return c.json({ nodes: [], edges: [], contexts: [], selected: 'all' });
  const contextParam = c.req.query('context') ?? 'all';
  const ec = m.architecture?.entityContext ?? {};
  const allContexts = [...new Set(Object.keys(m.entities).map(n => ec[n] ?? m.entities[n].context ?? '未归属'))].sort();
  const nodes = Object.keys(m.entities).sort().map(name => ({
    id: name,
    name,
    context: ec[name] ?? m.entities[name].context ?? '未归属',
    stale: m.entities[name].sync.state === 'stale',
    owner: m.entities[name].owner,
    completeness: rollupEntityCompleteness(m.entities[name]),
  }));
  let visible = nodes;
  if (contextParam && contextParam !== 'all') visible = nodes.filter(n => n.context === contextParam);
  const ids = new Set(visible.map(n => n.id));
  const edges = withEdgeIds(m.relations.filter(e => ids.has(e.from) && ids.has(e.to)));
  return c.json({
    nodes: visible,
    allNodes: nodes,
    edges,
    contexts: allContexts,
    selected: contextParam || 'all',
    legends: [
      { kind: 'logical-fk', label: '逻辑外键', style: 'solid' },
      { kind: 'aggregate-ref', label: '聚合引用', style: 'dashed' },
      { kind: 'bindsTo', label: 'bindsTo', style: 'dotted' },
    ],
  });
});

/* ============ relations layout (独立于关系存储) ============ */
app.get('/api/layout/relations', c => c.json(readRelationsLayout(getRoot())));

app.put('/api/layout/relations', async c => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '布局数据格式非法' }, 400);
  const layout = writeRelationsLayout(getRoot(), { nodes: body.nodes, edges: body.edges });
  return c.json({ ok: true, layout });
});

app.delete('/api/layout/relations', c => {
  clearRelationsLayout(getRoot());
  return c.json({ ok: true });
});

/* ============ schema：逻辑数据模型 / ER 图 / DDL 校验（P2） ============ */
function schemaPayload() {
  const root = getRoot();
  const loaded = buildLintContext(root);
  const models = loaded.ctx.schemaModels ?? [];
  const conventions = loaded.ctx.schemaConventions;
  const ddlFiles = loaded.ctx.ddlFiles ?? [];
  const issues = readLintFromDb().filter(i => i.ruleId.startsWith('R-SCHEMA-') || i.ruleId.startsWith('R-DDL-'));
  const modelHash = computeSchemaModelHash(models, conventions);
  const contexts = [...new Set(models.map(m => m.context ?? '').filter(Boolean))].sort();
  return {
    models: models.map(m => ({
      name: m.name, table: m.table, schema: m.schema, mapsTo: m.mapsTo, context: m.context,
      kind: m.kind, path: m.path, columns: m.columns, indexes: m.indexes,
    })),
    conventions: conventions ? {
      path: conventions.path, naming: conventions.naming, primaryKey: conventions.primaryKey,
      physicalFkAcrossModules: conventions.physicalFkAcrossModules, enumStrategy: conventions.enumStrategy,
      dialects: conventions.dialects,
    } : null,
    modelHash,
    relations: schemaRelations(models),
    contexts,
    ddl: {
      files: ddlFiles.map(f => ({
        path: f.path, dialect: f.dialect, modelHash: f.modelHash,
        tableCount: f.tables.length, indexCount: f.indexes.length,
        stale: !!f.modelHash && f.modelHash !== modelHash,
      })),
      stale: ddlFiles.some(f => !!f.modelHash && f.modelHash !== modelHash),
      exists: ddlFiles.length > 0,
    },
    issues,
    lint: {
      schema: issues.filter(i => i.ruleId.startsWith('R-SCHEMA-')).length,
      ddl: issues.filter(i => i.ruleId.startsWith('R-DDL-')).length,
      errors: issues.filter(i => i.level === 'error').length,
      warns: issues.filter(i => i.level === 'warn').length,
    },
  };
}

app.get('/api/schema', c => c.json(schemaPayload()));

app.get('/api/schema/model/:name', c => {
  const name = c.req.param('name');
  const loaded = buildLintContext(getRoot());
  const models = loaded.ctx.schemaModels ?? [];
  const model = models.find(m => m.name === name) ?? models.find(m => m.name.toLowerCase() === name.toLowerCase());
  if (!model) return c.json({ error: `逻辑模型不存在: ${name}` }, 404);
  const conventions = loaded.ctx.schemaConventions;
  const modelHash = computeSchemaModelHash(models, conventions);
  const issues = readLintFromDb().filter(i => i.ruleId.startsWith('R-DDL-') || i.ruleId.startsWith('R-SCHEMA-'));
  const ddlFiles = (loaded.ctx.ddlFiles ?? []).map(f => ({
    path: f.path, dialect: f.dialect, modelHash: f.modelHash, stale: !!f.modelHash && f.modelHash !== modelHash,
  }));
  return c.json({
    model,
    conventions: conventions?.dialects ?? {},
    modelHash,
    relations: schemaRelations(models).filter(r => r.from === model.name || r.to === model.name),
    ddl: {
      files: ddlFiles,
      tables: (loaded.ctx.ddlFiles ?? []).flatMap(f => f.tables).filter(t => t.name === model.table),
      exists: ddlFiles.length > 0,
      stale: ddlFiles.some(f => f.stale),
    },
    issues,
  });
});

app.get('/api/schema/export', c => {
  const format = (c.req.query('format') ?? 'mermaid').toLowerCase();
  if (format !== 'mermaid' && format !== 'dbml') {
    return c.json({ error: `未知导出格式: ${format}（可用: mermaid / dbml）` }, 400);
  }
  const loaded = buildLintContext(getRoot());
  const out = schemaExportContent(format, loaded.ctx.schemaModels ?? [], loaded.ctx.schemaConventions);
  return c.json(out);
});

app.get('/api/schema/diff', c => c.json(buildSchemaMigrationDraft(getRoot())));

app.post('/api/schema/ddl/validate', async c => {
  const loaded = buildLintContext(getRoot());
  const issues = readLintFromDb().filter(i => i.ruleId.startsWith('R-DDL-'));
  const files = (loaded.scanResult.ddlFiles ?? []).map(f => f.path);
  const postgresConfigured = !!process.env.STEAMER_PG_URL;
  const postgres = postgresConfigured && files.length ? await verifyPostgresDdl(getRoot(), files) : null;
  return c.json({
    ok: issues.filter(i => i.level === 'error').length === 0,
    issues,
    ddlFiles: files,
    postgresConfigured,
    postgres,
  });
});

/* ============ schema layout（ER 图布局，独立于逻辑模型） ============ */
app.get('/api/layout/schema', c => c.json(readSchemaLayout(getRoot())));

app.put('/api/layout/schema', async c => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '布局数据格式非法' }, 400);
  const layout = writeSchemaLayout(getRoot(), { nodes: body.nodes, edges: body.edges });
  return c.json({ ok: true, layout });
});

app.delete('/api/layout/schema', c => {
  clearSchemaLayout(getRoot());
  return c.json({ ok: true });
});

/* ============ spec / detail ============ */
app.get('/api/spec/:name', c => {
  const name = c.req.param('name');
  const m = readManifestOrThrow();
  if (!m) return c.json({ error: '索引为空，请先 refresh' }, 404);
  const entity = m.entities[name];
  let rel = entity?.spec.path;
  if (!rel) {
    const specs = readSpecs();
    rel = specs.find(s => s.name === name || s.path.endsWith(name))?.path;
  }
  if (!rel) return c.json({ error: `规格不存在: ${name}` }, 404);
  const full = join(getRoot(), rel);
  if (!existsSync(full)) return c.json({ error: `文件不存在: ${rel}` }, 404);
  const raw = readFileSync(full, 'utf8');
  const parsed = parseSpecFile({ path: rel, content: raw });
  return c.json({ name: parsed.name, path: rel, raw, html: renderMarkdown(raw), parsed });
});

app.get('/api/detail/*', c => {
  const m = readManifestOrThrow();
  if (!m) return c.json({ error: '索引为空' }, 404);
  const rawPath = c.req.path.replace(/^\/api\/detail\//, '');
  const key = safeDecode(rawPath);
  if (key === null) return c.json({ error: '非法编码路径' }, 400);
  const record = Object.values(m.details).find(d =>
    d.path === key || d.name === key || d.path === `details/${key}` || (d.path ?? '').endsWith(`/${key}`),
  );
  if (!record) return c.json({ error: `detail 不存在: ${key}` }, 404);
  const full = join(getRoot(), record.path);
  if (!existsSync(full)) return c.json({ error: `文件不存在: ${record.path}` }, 404);
  const raw = readFileSync(full, 'utf8');
  const parsed = parseDetailFile({ path: record.path, content: raw });
  let fmTitle: string | undefined;
  try {
    const { data: fm } = splitFrontmatter(raw);
    if (fm?.title !== undefined && fm?.title !== null && String(fm.title).trim()) fmTitle = String(fm.title);
  } catch { /* ignore */ }
  const title = fmTitle ?? parsed.title ?? record.title ?? record.name;
  return c.json({
    name: record.name, title, path: record.path, kind: record.kind, status: record.status,
    bindsTo: record.bindsTo, tension: record.tension, summary: record.summary,
    layers: record.layers, raw, html: renderMarkdown(raw), parsed,
  });
});

app.get('/api/details', c => {
  const m = readManifestOrThrow();
  if (!m) return c.json({ details: [], counts: { behavior: 0, ui: 0, integration: 0 } });
  const list = Object.values(m.details).map(d => ({
    ...d,
    entityNames: d.bindsTo,
  }));
  return c.json({
    details: list,
    counts: {
      behavior: list.filter(d => d.kind === 'behavior').length,
      ui: list.filter(d => d.kind === 'ui').length,
      integration: list.filter(d => d.kind === 'integration').length,
    },
  });
});

app.get('/api/pseudo/:entity', c => {
  const name = c.req.param('entity');
  const m = readManifestOrThrow();
  const e = m?.entities[name];
  const rel = e?.pseudo.path;
  if (!rel) return c.json({ error: `实体 ${name} 暂无伪代码` }, 404);
  const full = join(getRoot(), rel);
  if (!existsSync(full)) return c.json({ error: '伪代码文件不存在' }, 404);
  const raw = readFileSync(full, 'utf8');
  return c.json({ entity: name, path: rel, raw, html: renderMarkdown(raw) });
});

/* ============ 沙箱声明式模型（L1：只读结构化规格 + UI 交互语义层） ============ */
app.get('/api/sandbox/model/:entity', c => {
  const entity = c.req.param('entity');
  const m = readManifestOrThrow();
  if (!m || !m.entities[entity]) return c.json({ error: `实体不存在: ${entity}` }, 404);
  const specs = readSpecs();
  const spec = specs.find(s => s.name === entity);
  const uiDetails = Object.values(m.details)
    .filter(d => d.kind === 'ui' && d.bindsTo.includes(entity))
    .sort((a, b) => (a.status === 'final' ? 0 : 1) - (b.status === 'final' ? 0 : 1));
  let ui: Record<string, any> = {};
  const merged: Record<string, any> = { fields: [], states: {}, commands: [], list: {} };
  for (const d of uiDetails) {
    const sem = d.layers?.semantic ?? '';
    if (!sem) continue;
    let parsed: any = {};
    try { parsed = parseYaml(sem) ?? {}; } catch { parsed = {}; }
    if (Array.isArray(parsed.fields) && !merged.fields.length) merged.fields = parsed.fields;
    if (parsed.states && typeof parsed.states === 'object' && !Array.isArray(parsed.states)) {
      merged.states = { ...parsed.states, ...merged.states };
    }
    if (Array.isArray(parsed.commands) && !merged.commands.length) merged.commands = parsed.commands;
    if (parsed.list && typeof parsed.list === 'object' && !Object.keys(merged.list).length) merged.list = parsed.list;
    if (parsed.states && typeof parsed.states === 'string') {
      // 兼容 states 为单个字符串的情况
    }
  }
  ui = merged;
  // 兜底：无 UI detail 时从 spec 属性生成字段控件
  if (!ui.fields.length && spec) {
    ui.fields = spec.attributes.map(a => ({
      name: a.name,
      label: a.name,
      control: a.enum ? 'select' : a.type === 'number' ? 'number' : 'input',
      options: a.enum,
    }));
  }
  const stateList = (spec?.states ?? []).map(s => ({
    name: s.name,
    kind: s.kind,
    initial: s.name === spec?.initial,
    ui: ui.states?.[s.name] ?? {},
  }));
  const behaviorDetails = Object.values(m.details).filter(d => d.kind === 'behavior' && d.bindsTo.includes(entity));
  const retryDetail = behaviorDetails.find(d => /concurrency|retry|并发|重试/i.test(`${d.name} ${d.category ?? ''}`));
  const algorithmDetail = behaviorDetails.find(d => /algorithm|算法/i.test(`${d.name} ${d.category ?? ''}`)) ?? behaviorDetails[0];
  return c.json({
    entity,
    summary: m.entities[entity].summary,
    attributes: spec?.attributes ?? [],
    states: stateList,
    initial: spec?.initial ?? '',
    transitions: spec?.transitions ?? [],
    invariants: spec?.invariants ?? [],
    ui,
    uiDetailName: uiDetails[0]?.name ?? null,
    uiDetailPath: uiDetails[0]?.path ?? null,
    retryDetail: retryDetail ? { name: retryDetail.name, path: retryDetail.path, summary: retryDetail.summary } : null,
    algorithmDetail: algorithmDetail ? { name: algorithmDetail.name, path: algorithmDetail.path, summary: algorithmDetail.summary } : null,
  });
});

/* ============ lint / preflight / annotations ============ */
app.get('/api/lint', c => {
  const issues = readLintFromDb();
  const counts = readCountsFromDb();
  const annotations = loadAnnotations(getRoot());
  const m = readManifestOrThrow();
  return c.json({
    issues,
    counts,
    annotations,
    entities: m ? Object.keys(m.entities).sort() : [],
  });
});

app.get('/api/preflight/:entity', c => {
  const entity = c.req.param('entity');
  const m = readManifestOrThrow();
  if (!m) return c.json({ error: '索引为空' }, 404);
  if (!m.entities[entity]) return c.json({ error: `实体不存在: ${entity}` }, 404);
  const issues = readLintFromDb();
  const loaded = buildLintContext(getRoot(), m);
  const pre = computePreflight({ manifest: m, entity, specs: loaded.specs, issues, detailMap: m.details });
  return c.json(pre);
});

app.post('/api/annotations', async c => {
  const body = await c.req.json().catch(() => ({}));
  if (!body?.target?.ref || !body?.body) return c.json({ error: 'target.ref 与 body 必填' }, 400);
  const rec = addAnnotation(getRoot(), {
    target: { type: body.target.type ?? 'entity', ref: String(body.target.ref) },
    body: String(body.body),
    author: body.author ? String(body.author) : '',
    tags: Array.isArray(body.tags) ? body.tags : ['note'],
    pinned: !!body.pinned,
  });
  return c.json({ ok: true, annotation: rec });
});

app.get('/api/annotations', c => c.json({ annotations: loadAnnotations(getRoot()) }));

/* ============ architecture ============ */
app.get('/api/architecture', c => {
  const m = readManifestOrThrow();
  if (!m) return c.json({ architecture: null, cycles: [], adr: [], entities: [] });
  const arch = m.architecture ?? null;
  const issues = readLintFromDb().filter(i => i.ruleId === 'R-ARCH-01');
  const graph = new Map((arch?.modules ?? []).map(x => [x.name, x.dependsOn]));
  // 轻量环检测（与服务端 lint 结果一致）
  const cycles: string[][] = [];
  const color = new Map<string, number>();
  const stack: string[] = [];
  const dfs = (n: string) => {
    color.set(n, 1); stack.push(n);
    for (const nb of graph.get(n) ?? []) {
      if (color.get(nb) === 1) cycles.push([...stack.slice(stack.indexOf(nb)), nb]);
      else if (!color.get(nb)) dfs(nb);
    }
    stack.pop(); color.set(n, 2);
  };
  for (const n of graph.keys()) if (!color.get(n)) dfs(n);
  return c.json({
    architecture: arch,
    modules: arch?.modules ?? [],
    crossAggregate: arch?.crossAggregate ?? [],
    cycles,
    cyclePass: issues.length === 0 && cycles.length === 0,
    cycleIssues: issues,
    adr: arch?.adr ?? [],
    entities: Object.keys(m.entities).sort(),
  });
});

app.get('/api/adr/:id', c => {
  const m = readManifestOrThrow();
  const id = c.req.param('id');
  const rec = m?.architecture?.adr.find(a => a.id === id || a.id.toLowerCase() === id.toLowerCase());
  if (!rec?.path) return c.json({ error: `ADR 不存在: ${id}` }, 404);
  const full = join(getRoot(), rec.path);
  if (!existsSync(full)) return c.json({ error: 'ADR 文件不存在' }, 404);
  const raw = readFileSync(full, 'utf8');
  return c.json({ ...rec, raw, html: renderMarkdown(raw) });
});

/* ============ diff (L2 唯一写入口) ============ */
async function resolveProposedContent(body: any): Promise<{ path: string; content: string } | { error: string }> {
  const path = String(body.path ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!path) return { error: 'path 必填' };
  if (typeof body.content === 'string') return { path, content: body.content };
  let raw: string;
  if (existsSync(join(getRoot(), path))) {
    raw = readFileSync(join(getRoot(), path), 'utf8');
  } else if (body.structured) {
    return { path, content: serializeSpec(body.structured as ParsedSpec) };
  } else {
    return { error: 'content 或 structured 必填' };
  }
  if (body.patch) {
    const patched = applySpecPatch(raw, body.patch as SpecPatch);
    return { path, content: patched };
  }
  if (body.structured) {
    const patched = applySpecPatch(raw, body.structured as SpecPatch);
    return { path, content: patched };
  }
  return { error: 'content / patch / structured 必填' };
}

app.post('/api/diff/preview', async c => {
  const body = await c.req.json().catch(() => ({}));
  const resolved = await resolveProposedContent(body);
  if ('error' in resolved) return c.json({ error: resolved.error }, 400);
  let preview;
  try {
    preview = proposeDiff(getRoot(), resolved.path, resolved.content);
  } catch (e: any) {
    return c.json({ error: e?.message ?? String(e) }, 400);
  }
  const m = readManifestOrThrow();
  const cascade = m ? computeCascadeImpact(m, resolved.path, resolved.content) : { affectedEntities: [], message: '无级联影响' };
  return c.json({
    path: preview.path,
    fileName: preview.path,
    oldContent: preview.oldContent,
    newContent: preview.newContent,
    diff: preview.diff,
    additions: preview.additions,
    deletions: preview.deletions,
    cascade,
  });
});

app.post('/api/diff/commit', async c => {
  const body = await c.req.json().catch(() => ({}));
  const resolved = await resolveProposedContent(body);
  if ('error' in resolved) return c.json({ error: resolved.error }, 400);
  let committed;
  try {
    committed = commitDiff(getRoot(), resolved.path, resolved.content, body.author ?? 'web');
  } catch (e: any) {
    return c.json({ error: e?.message ?? String(e) }, 400);
  }
  try {
    const m = readManifestOrThrow();
    const cascade = m ? computeCascadeImpact(m, resolved.path, resolved.content) : { affectedEntities: [], message: '' };
    const res = await refresh(getRoot());
    return c.json({
      ok: true, written: true, path: committed.path,
      additions: committed.additions, deletions: committed.deletions,
      cascade, refresh: { version: res.version, stale: res.stale, lint: res.lint, skipped: !!res.skipped, diagnostics: res.diagnostics },
    });
  } catch (e: any) {
    return c.json({ error: `索引刷新失败: ${e?.message ?? String(e)}`, written: true, path: committed.path }, 500);
  }
});

/* ============ intent / tasks ============ */
function validateIntentTarget(intent: Intent, target: ContextTarget): string | undefined {
  const entityRequired: Intent[] = ['replay-entity', 'gen-impl', 'gen-pseudo', 'revise-detail'];
  if (entityRequired.includes(intent) && !(target.entity ?? '').trim()) return `${intent} 需要 entity`;
  if (intent === 'revise-detail' && !(target.detail ?? '').trim()) return 'revise-detail 需要 detail';
  if (intent === 'gen-ddl' && target.dialect && target.dialect.toLowerCase() !== 'postgresql') {
    return `gen-ddl 仅支持 postgresql 方言: ${target.dialect}`;
  }
  return undefined;
}

app.post('/api/intent/:intent', async c => {
  const rawIntent = c.req.param('intent');
  if (!isIntent(rawIntent)) return c.json({ error: `未知意图: ${rawIntent}` }, 400);
  const intent = rawIntent;
  const body = await c.req.json().catch(() => ({}));
  const target: ContextTarget = {
    entity: body.entity, stack: body.stack, detail: body.detail, path: body.path,
    effectWish: body.effectWish, dialect: body.dialect,
  };
  const argError = validateIntentTarget(intent, target);
  if (argError) return c.json({ error: argError }, 400);
  const adapterName = body.adapter ?? readProjectConfig(getRoot()).cli?.adapter ?? 'mock';
  if (!hasAdapter(adapterName)) return c.json({ error: `未注册适配器: ${adapterName}` }, 400);
  try {
    const { taskId, promise } = startIntent(getRoot(), adapterName, body.project ?? 'default', intent, target, {
      resumeId: body.resumeId,
      effectWish: body.effectWish,
      params: body && typeof body === 'object' && !Array.isArray(body) ? body : undefined,
    });
    promise.catch(() => { /* 错误已记录到 task logs，通过 SSE task.done 通知前端 */ });
    return c.json({ ok: true, taskId, status: 'running' });
  } catch (e: any) {
    return c.json({ error: e?.message ?? String(e) }, 400);
  }
});

app.get('/api/tasks', c => {
  const tasks = listTasks(getRoot());
  return c.json({
    tasks,
    running: countRunningTasks(getRoot()),
    current: tasks.find(t => t.status === 'running') ?? null,
  });
});

app.get('/api/tasks/:id', c => {
  const task = getTask(getRoot(), c.req.param('id'));
  if (!task) return c.json({ error: '任务不存在' }, 404);
  return c.json(task);
});

app.post('/api/tasks/:id/cancel', async c => {
  const id = c.req.param('id');
  const r = cancelTask(getRoot(), id);
  if (!r.ok) return c.json({ error: r.error ?? '任务不存在' }, r.error === '任务不存在' ? 404 : 400);
  return c.json({ ok: true, taskId: id, status: r.status });
});

/* ============ events SSE ============ */
app.get('/api/events', c => {
  return streamSSE(c, async stream => {
    const m = readManifestOrThrow();
    const counts = readCountsFromDb();
    await stream.writeSSE({
      event: 'index.updated',
      data: JSON.stringify({
        version: readVersion(),
        stale: m ? Object.values(m.entities).filter(e => e.sync.state === 'stale').length : 0,
        lint: { red: counts.red, yellow: counts.yellow, suggest: counts.suggest },
        initial: true,
      }),
    });
    let closed = false;
    const unsub = subscribe(ev => {
      if (closed) return;
      stream.writeSSE({ event: ev.event, data: JSON.stringify(ev.data) }).catch(() => { /* ignore */ });
    });
    stream.onAbort(() => { closed = true; unsub(); });
    // 保活
    while (!closed) {
      await stream.sleep(25000);
      if (closed) break;
      try { await stream.writeSSE({ event: 'ping', data: '{}' }); } catch { break; }
    }
    unsub();
  });
});

/* ============ sandbox (L4 零写入) ============ */
app.get('/api/sandbox/slots', c => c.json({ slots: SANDBOX_SLOTS }));

app.get('/api/sandbox/drafts', c => {
  const m = readManifestOrThrow();
  return c.json({
    drafts: listDrafts(getRoot()),
    sandboxDir: '.steamer/sandbox/',
    note: '沙箱只读真相源 + 假数据，零写入；草稿 scratch 可随时清空',
    entityNames: m ? Object.keys(m.entities).sort() : [],
  });
});

app.delete('/api/sandbox/drafts/:name', c => {
  const name = c.req.param('name');
  const ok = deleteDraft(getRoot(), name);
  if (!ok) return c.json({ error: '草稿不存在或名称非法' }, 404);
  return c.json({ ok: true, deleted: name });
});

app.get('/sandbox-static/*', c => {
  const pathname = safeDecode(new URL(c.req.url).pathname);
  if (pathname === null) return c.text('bad request', 400);
  const rest = pathname.replace(/^\/sandbox-static\//, '');
  const slash = rest.indexOf('/');
  if (slash <= 0) return c.text('not found', 404);
  const name = rest.slice(0, slash);
  const file = rest.slice(slash + 1) || 'index.html';
  const full = draftFile(getRoot(), name, file);
  if (!full) return c.text('not found', 404);
  const content = readFileSync(full);
  const ext = extname(full).toLowerCase();
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  };
  return new Response(content, {
    headers: {
      'content-type': mime[ext] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      ...SANDBOX_HEADERS,
    },
  });
});

/* ============ git status (沙箱零写入证据) ============ */
app.get('/api/git/status', async c => {
  const root = getRoot();
  const run = (args: string[]) => new Promise<{ ok: boolean; out: string; onlyOut: string }>(resolveP => {
    execFile('git', args, { cwd: root, windowsHide: true }, (err, stdout, stderr) => {
      resolveP({ ok: !err, out: (stdout || '') + (stderr || ''), onlyOut: stdout || '' });
    });
  });
  // H4：用 git rev-parse 判断仓库（支持 monorepo 子目录 / worktree .git 文件），非 git 环境不崩溃
  const inside = await run(['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.onlyOut.trim() !== 'true') {
    return c.json({ repo: false, ok: false, clean: true, output: '当前文件夹不是 git 仓库', specsChanged: false });
  }
  const st = await run(['status', '--porcelain']);
  const specs = await run(['status', '--porcelain', '--', 'specs', 'details', 'architecture', 'adr']);
  return c.json({
    repo: true,
    ok: st.ok,
    clean: st.out.trim() === '',
    output: st.out,
    specsOutput: specs.out,
    specsChanged: specs.out.trim() !== '',
  });
});

/* ============ 静态托管 web dist ============ */
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const webDist = resolve(__dirname, '../../../packages/web/dist');

app.get('*', c => {
  const pathname = safeDecode(new URL(c.req.url).pathname);
  if (pathname === null) return c.json({ error: '非法编码路径' }, 400);
  if (pathname.startsWith('/api/')) return c.json({ error: 'not found' }, 404);
  let file = resolve(webDist, `.${pathname}`);
  // N26：边界检查（避免 dist 兄弟目录如 dist2 绕过前缀判断）
  if (file !== webDist && !file.startsWith(webDist + sep)) return c.text('forbidden', 403);
  let usedFallback = false;
  if (!existsSync(file) || statSync(file).isDirectory()) {
    file = join(webDist, 'index.html');
    usedFallback = true;
  }
  if (!existsSync(file)) {
    return c.text('Steamer web 尚未构建：请在仓库根运行 npm run build，或开发模式运行 npm run dev:web', 404);
  }
  const ext = extname(file).toLowerCase();
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.woff2': 'font/woff2',
  };
  // H5：带内容 hash 的静态资源长缓存 immutable；入口 html 不缓存
  const hashed = !usedFallback && /-[A-Za-z0-9_-]{6,}\.[A-Za-z0-9]+$/.test(pathname) && pathname.startsWith('/assets/');
  const cacheControl = hashed
    ? 'public, max-age=31536000, immutable'
    : (ext === '.html' ? 'no-cache' : 'public, max-age=3600');
  return new Response(readFileSync(file), {
    headers: {
      'content-type': mime[ext] ?? 'application/octet-stream',
      'cache-control': cacheControl,
    },
  });
});

export type AppType = typeof app;
export { initWorkspace };
