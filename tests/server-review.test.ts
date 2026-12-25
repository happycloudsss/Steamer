import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { app } from '../apps/server/src/app';
import { initWorkspace, openWorkspace } from '../apps/server/src/state';
import {
  createSession, openSessionsDb, refresh, registerAdapter, writeProjectConfig,
  type CliResult, type ContextPacket, type InvokeOpts,
} from '@steamer/node';

const exampleRoot = resolve(__dirname, '../examples/mes-project');
const tmpRoot = resolve(__dirname, `../.tmp/server-review-${Date.now()}`);

function copyProject(dest: string): void {
  cpSync(exampleRoot, dest, {
    recursive: true,
    filter: src => {
      const s = src.replace(/\\/g, '/');
      return !s.includes('/.steamer/index.db') && !s.includes('/.steamer/sessions.db')
        && !s.includes('/.steamer/manifest') && !s.includes('/.steamer/sandbox')
        && !s.includes('/.steamer/.refresh.lock') && !s.includes('/.steamer/.agent-write.lock');
    },
  });
}

function jsonRequest(path: string, method: string, body?: any, headers: Record<string, string> = {}) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  mkdirSync(resolve(__dirname, '../.tmp'), { recursive: true });
  copyProject(tmpRoot);
  const detail = join(tmpRoot, 'details/lot-ui.detail.md');
  const raw = readFileSync(detail, 'utf8').replace(/^title:.*$/m, 'title: 批次页面交互测试标题');
  writeFileSync(detail, raw, 'utf8');
  await refresh(tmpRoot, { silent: true });
  initWorkspace(tmpRoot);
});

afterAll(() => {
  initWorkspace(resolve(__dirname, '..'));
  try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('P2 数据模型 API 与 ER 布局', () => {
  test('GET /api/schema 返回逻辑模型/约定/引用关系/DDL 状态，示例项目无 error', async () => {
    const r = await app.request('/api/schema');
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.models.map((m: any) => m.name).sort()).toEqual(['Equipment', 'Lot', 'OutboxEvent', 'QualityCheck', 'WorkOrder']);
    expect(j.conventions.naming).toBe('snake_case');
    expect(j.modelHash).toMatch(/^[a-f0-9]{16}$/);
    expect(j.relations.some((e: any) => e.from === 'Lot' && e.to === 'WorkOrder' && e.refKind === 'physical')).toBe(true);
    expect(j.relations.some((e: any) => e.from === 'Lot' && e.to === 'Equipment' && e.refKind === 'logical')).toBe(true);
    expect(j.contexts).toEqual(['equipment', 'infra', 'production', 'quality']);
    expect(j.ddl.exists).toBe(true);
    expect(j.ddl.stale).toBe(false);
    expect(j.ddl.files).toHaveLength(4);
    expect(j.lint.ddl).toBe(0);
    expect(j.issues.filter((i: any) => i.level === 'error')).toEqual([]);
  });

  test('GET /api/schema/model/:name 返回实体对应模型与 DDL 状态，未知模型 404', async () => {
    const r = await app.request('/api/schema/model/Lot');
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.model.table).toBe('lot');
    expect(j.model.mapsTo).toBe('Lot');
    expect(j.relations.length).toBeGreaterThanOrEqual(3);
    expect(j.ddl.exists).toBe(true);
    expect(j.ddl.tables.some((t: any) => t.name === 'lot' && t.primaryKey.includes('id'))).toBe(true);
    const r404 = await app.request('/api/schema/model/NoSuch');
    expect(r404.status).toBe(404);
  });

  test('GET /api/schema/export 导出 Mermaid 与 DBML；未知格式 400', async () => {
    const r = await app.request('/api/schema/export?format=mermaid');
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.filename).toBe('schema-er.mmd');
    expect(j.content).toContain('erDiagram');
    expect(j.content).toContain('production_lot }o--|| production_work_order : "work_order_id"');
    expect(j.content).toContain('production_lot }o..|| equipment_equipment : "equipment_id (logical)"');

    const rb = await app.request('/api/schema/export?format=dbml');
    const jb = await rb.json() as any;
    expect(jb.filename).toBe('schema.dbml');
    expect(jb.content).toContain('Table production.lot {');
    expect(jb.content).toContain('Ref: production.lot.work_order_id > production.work_order.id [delete: restrict]');

    const bad = await app.request('/api/schema/export?format=mysql');
    expect(bad.status).toBe(400);
  });

  test('GET /api/schema/diff 生成 PostgreSQL 增量迁移草稿（示例项目一致时无变更）', async () => {
    const r = await app.request('/api/schema/diff');
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.dialect).toBe('postgresql');
    expect(j.modelHash).toMatch(/^[a-f0-9]{16}$/);
    expect(j.hasChanges).toBe(false);
    expect(j.manualNotes).toEqual([]);
    expect(j.sql).toContain('-- @dialect postgresql');
    expect(j.sql).toContain(`-- @modelHash ${j.modelHash}`);
    expect(j.sql).toContain('无增量 DDL 变更');
  });

  test('POST /api/schema/ddl/validate 静态校验通过；未配置 STEAMER_PG_URL 时跳过真实库', async () => {
    const prev = process.env.STEAMER_PG_URL;
    delete process.env.STEAMER_PG_URL;
    try {
      const r = await jsonRequest('/api/schema/ddl/validate', 'POST', {});
      expect(r.status).toBe(200);
      const j = await r.json() as any;
      expect(j.ok).toBe(true);
      expect(j.ddlFiles).toHaveLength(4);
      expect(j.postgresConfigured).toBe(false);
      expect(j.postgres).toBeNull();
    } finally {
      if (prev !== undefined) process.env.STEAMER_PG_URL = prev;
    }
  });

  test('PUT/GET/DELETE /api/layout/schema 保存与重置 ER 图布局', async () => {
    const put = await jsonRequest('/api/layout/schema', 'PUT', { nodes: { Lot: { x: 120, y: 80 } } });
    expect(put.status).toBe(200);
    const got = await app.request('/api/layout/schema');
    const j = await got.json() as any;
    expect(j.scope).toBe('schema');
    expect(j.nodes.Lot).toEqual({ x: 120, y: 80 });
    const del = await app.request('/api/layout/schema', { method: 'DELETE' });
    expect(del.status).toBe(200);
    const after = await (await app.request('/api/layout/schema')).json() as any;
    expect(after.nodes).toEqual({});
  });
});

describe('A2 本地 API 来源与 Content-Type 防护', () => {
  test('跨站 Origin 的写请求 403（即使 Content-Type 正确）', async () => {
    const r = await jsonRequest('/api/diff/preview', 'POST', { path: 'specs/Lot.spec.md' }, { origin: 'http://evil.example' });
    expect(r.status).toBe(403);
    const r2 = await app.request('/api/diff/preview', {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin: 'http://evil.example' },
      body: '{}',
    });
    expect(r2.status).toBe(403);
  });

  test('非 JSON Content-Type 写请求 415', async () => {
    const r = await app.request('/api/diff/preview', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{"path":"specs/Lot.spec.md"}',
    });
    expect(r.status).toBe(415);
  });

  test('本机同源 Origin + Host 的 JSON 写请求正常通过；GET 不受影响', async () => {
    const r = await app.request('/api/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: 'localhost:4317', origin: 'http://localhost:4317' },
      body: '{}',
    });
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.ok).toBe(true);
    expect(typeof j.version).toBe('number');
    const g = await app.request('/api/workspace');
    expect(g.status).toBe(200);
  });

  test('N7：伪造 Host+Origin（DNS rebinding）403；非本机 Host 的 GET 也 403', async () => {
    const cfgPath = join(tmpRoot, '.steamer/config.json');
    const before = readFileSync(cfgPath, 'utf8');
    const evil = await app.request('http://evil.example:4399/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', host: 'evil.example:4399', origin: 'http://evil.example:4399' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(evil.status).toBe(403);
    expect(readFileSync(cfgPath, 'utf8')).toBe(before);
    const evilGet = await app.request('http://evil.example:4399/api/workspace');
    expect(evilGet.status).toBe(403);
    const spoofHost = await app.request('http://127.0.0.1:4317/api/workspace', {
      headers: { host: 'evil.example:4317' },
    });
    expect(spoofHost.status).toBe(403);
    const evilOrigin = await app.request('http://127.0.0.1:4317/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:4317', origin: 'http://evil.example' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(evilOrigin.status).toBe(403);
    const nullOrigin = await app.request('http://127.0.0.1:4317/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:4317', origin: 'null' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(nullOrigin.status).toBe(403);
    const otherLocalPort = await app.request('http://127.0.0.1:4317/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:4317', origin: 'http://localhost:9999' },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(otherLocalPort.status).toBe(403);
    expect(readFileSync(cfgPath, 'utf8')).toBe(before);
  });

  test('N7：Vite dev origin localhost:5173 经代理（Host 回环）放行；Origin 缺省仍兼容 curl', async () => {
    const proxy = await app.request('http://127.0.0.1:4317/api/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:4317', origin: 'http://localhost:5173' },
      body: '{}',
    });
    expect(proxy.status).toBe(200);
    const proxy2 = await app.request('http://localhost:5173/api/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: 'localhost:5173', origin: 'http://127.0.0.1:5173' },
      body: '{}',
    });
    expect(proxy2.status).toBe(200);
    const noOrigin = await app.request('http://127.0.0.1:4317/api/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:4317' },
      body: '{}',
    });
    expect(noOrigin.status).toBe(200);
  });
});

describe('A4 设置校验 / A5 打开工作区校验', () => {
  test('非法设置 patch 返回 400 且不落盘', async () => {
    const cfgPath = join(tmpRoot, '.steamer/config.json');
    const before = readFileSync(cfgPath, 'utf8');
    const r = await jsonRequest('/api/settings', 'PUT', { cli: 'garbage', theme: 123, stack: { backend: 42 } });
    expect(r.status).toBe(400);
    expect(readFileSync(cfgPath, 'utf8')).toBe(before);
    const r2 = await jsonRequest('/api/settings', 'PUT', { cli: { mode: 'nonsense' } });
    expect(r2.status).toBe(400);
    const ok = await jsonRequest('/api/settings', 'PUT', { cli: { mode: 'plan' } });
    expect(ok.status).toBe(200);
    const j = await ok.json() as any;
    expect(j.config.cli.mode).toBe('plan');
    await jsonRequest('/api/settings', 'PUT', { cli: { mode: 'yolo', adapter: 'mock' } });
  });

  test('未初始化的普通目录不会被打开成空工作区', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'steamer-plain-'));
    try {
      const direct = openWorkspace(plain);
      expect(direct.ok).toBe(false);
      expect(direct.error).toContain('specs');
      const r = await jsonRequest('/api/workspace/open', 'POST', { path: plain });
      expect(r.status).toBe(400);
      expect(existsSync(join(plain, '.steamer'))).toBe(false);
      const ws = await (await app.request('/api/workspace')).json() as any;
      expect(ws.root).toBe(tmpRoot);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe('E4 意图与参数校验 / E7 取消与孤儿清理', () => {
  test('未知意图 / 缺失必要参数 / 未注册适配器返回 400', async () => {
    const r1 = await jsonRequest('/api/intent/not-an-intent', 'POST', {});
    expect(r1.status).toBe(400);
    expect((await r1.json() as any).error).toContain('未知意图');
    const r2 = await jsonRequest('/api/intent/replay-entity', 'POST', {});
    expect(r2.status).toBe(400);
    const r3 = await jsonRequest('/api/intent/revise-detail', 'POST', { entity: 'Lot' });
    expect(r3.status).toBe(400);
    expect((await r3.json() as any).error).toContain('detail');
    const r4 = await jsonRequest('/api/intent/replay-entity', 'POST', { entity: 'Lot', adapter: 'no-such-adapter' });
    expect(r4.status).toBe(400);
    expect((await r4.json() as any).error).toContain('未注册适配器');
  });

  test('取消活跃任务会中止子进程并标记 cancelled', async () => {
    const slow = {
      name: 'slow-test',
      invoke(_p: ContextPacket, opts: InvokeOpts): Promise<CliResult> {
        return new Promise<CliResult>(resolveP => {
          const done = () => resolveP({ ok: false, exitCode: -1, stdout: '', stderr: '', changedFiles: [], durationMs: 1, error: '已取消' });
          if (opts.signal?.aborted) return done();
          opts.signal?.addEventListener('abort', done, { once: true });
        });
      },
    };
    registerAdapter(slow);
    const start = await jsonRequest('/api/intent/gen-preview', 'POST', {
      entity: 'Equipment', path: 'cancel-preview', adapter: 'slow-test',
    });
    expect(start.status).toBe(200);
    const { taskId } = await start.json() as any;
    const cancel = await app.request(`/api/tasks/${taskId}/cancel`, { method: 'POST' });
    expect(cancel.status).toBe(200);
    expect((await cancel.json() as any).status).toBe('cancelled');
    await new Promise(r => setTimeout(r, 120));
    const detail = await (await app.request(`/api/tasks/${taskId}`)).json() as any;
    expect(detail.status).toBe('cancelled');
    expect((detail.logs ?? []).some((l: string) => l.includes('取消'))).toBe(true);
  });

  test('cancel 接口对残留 running 会话生效；孤儿 running 会话被清理为 interrupted', async () => {
    const orphanA = createSession(tmpRoot, 'default', 'chat', undefined);
    const cancelA = await app.request(`/api/tasks/${orphanA.id}/cancel`, { method: 'POST' });
    expect(cancelA.status).toBe(200);
    expect((await cancelA.json() as any).status).toBe('cancelled');
    const orphanB = createSession(tmpRoot, 'default', 'chat', undefined);
    const list = await (await app.request('/api/tasks')).json() as any;
    expect(list.tasks.some((t: any) => t.id === orphanB.id && t.status === 'interrupted')).toBe(true);
    const missing = await app.request('/api/tasks/no-such-task/cancel', { method: 'POST' });
    expect(missing.status).toBe(404);
    void openSessionsDb;
  });
});

describe('N1 /api/refresh 诊断与重复 spec 真实链路', () => {
  test('重复 spec 时 /api/refresh 仍成功并返回 diagnostics（R-DUP-02 带路径）', async () => {
    const dupRoot = resolve(__dirname, `../.tmp/server-dup-${Date.now()}`);
    try {
      cpSync(exampleRoot, dupRoot, {
        recursive: true,
        filter: src => {
          const s = src.replace(/\\/g, '/');
          return !s.includes('/.steamer/index.db') && !s.includes('/.steamer/sessions.db')
            && !s.includes('/.steamer/manifest') && !s.includes('/.steamer/sandbox')
            && !s.includes('/.steamer/.refresh.lock') && !s.includes('/.steamer/.agent-write.lock');
        },
      });
      const qc = readFileSync(join(dupRoot, 'specs/QualityCheck.spec.md'), 'utf8');
      mkdirSync(join(dupRoot, 'specs/archive'), { recursive: true });
      writeFileSync(join(dupRoot, 'specs/archive/qc-template.spec.md'), qc, 'utf8');
      initWorkspace(dupRoot);
      const r = await jsonRequest('/api/refresh', 'POST', {});
      expect(r.status).toBe(200);
      const j = await r.json() as any;
      expect(j.ok).toBe(true);
      expect(j.refreshed).toBe(true);
      expect(Array.isArray(j.diagnostics)).toBe(true);
      const dup = j.diagnostics.find((d: any) => d.ruleId === 'R-DUP-02' && d.target === 'QualityCheck');
      expect(dup).toBeTruthy();
      expect(dup.message).toContain('specs/QualityCheck.spec.md');
      expect(dup.message).toContain('specs/archive/qc-template.spec.md');
      const lint = await (await app.request('/api/lint')).json() as any;
      expect(lint.issues.some((i: any) => i.ruleId === 'R-DUP-02' && i.target === 'QualityCheck'
        && i.message.includes('qc-template.spec.md'))).toBe(true);
    } finally {
      initWorkspace(tmpRoot);
      rmSync(dupRoot, { recursive: true, force: true });
    }
  });
});

describe('N14 CLI 健康检查', () => {
  test('GET /api/cli/health：mock 可用；缺失 bin 返回友好不可用信息', async () => {
    const mockRes = await app.request('/api/cli/health');
    expect(mockRes.status).toBe(200);
    const mj = await mockRes.json() as any;
    expect(mj.adapter).toBe('mock');
    expect(mj.available).toBe(true);
    expect(String(mj.message)).toMatch(/Mock/i);

    const cfgPath = join(tmpRoot, '.steamer/config.json');
    const before = readFileSync(cfgPath, 'utf8');
    try {
      writeProjectConfig(tmpRoot, { cli: { adapter: 'zcode', bin: 'steamer-no-such-binary-xyz' } } as any);
      const r = await app.request('/api/cli/health');
      expect(r.status).toBe(200);
      const j = await r.json() as any;
      expect(j.adapter).toBe('zcode');
      expect(j.bin).toBe('steamer-no-such-binary-xyz');
      expect(j.available).toBe(false);
      expect(String(j.message)).toContain('未找到');
      expect(String(j.message)).toContain('PATH');
      expect(String(j.message)).toContain('mock');
    } finally {
      writeFileSync(cfgPath, before, 'utf8');
    }
  });

  test('N26：静态资源路径穿越被 403 拒绝', async () => {
    const r = await app.request('/..%2f..%2fpackage.json');
    expect(r.status).toBe(403);
  });
});

describe('N18/E9 任务参数落库与上下文包快照', () => {
  test('intent 请求参数写入 sessions.params_json，任务列表/详情 API 暴露 params；上下文包快照落盘', async () => {
    const start = await jsonRequest('/api/intent/gen-preview', 'POST', {
      entity: 'Equipment', path: 'params-preview', effectWish: '看看参数',
      customFlag: 'keep-me', adapter: 'mock',
    });
    expect(start.status).toBe(200);
    const { taskId } = await start.json() as any;
    const snapPath = join(tmpRoot, '.steamer/packets', `${taskId}.json`);
    const deadline = Date.now() + 3000;
    while (!existsSync(snapPath) && Date.now() < deadline) await new Promise(r => setTimeout(r, 30));
    expect(existsSync(snapPath)).toBe(true);
    const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
    expect(snap.intent).toBe('gen-preview');
    expect(snap.target.entity).toBe('Equipment');
    expect(snap.target.path).toBe('params-preview');
    expect(snap.context.effectWish).toBe('看看参数');

    const detail = await (await app.request(`/api/tasks/${taskId}`)).json() as any;
    expect(detail.params).toBeTruthy();
    expect(detail.params.entity).toBe('Equipment');
    expect(detail.params.path).toBe('params-preview');
    expect(detail.params.effectWish).toBe('看看参数');
    expect(detail.params.customFlag).toBe('keep-me');
    expect(detail.params.adapter).toBe('mock');
    expect(detail.params_json).toBeUndefined();

    const list = await (await app.request('/api/tasks')).json() as any;
    const item = list.tasks.find((t: any) => t.id === taskId);
    expect(item).toBeTruthy();
    expect(item.params).toBeTruthy();
    expect(item.params.path).toBe('params-preview');
    expect(item.params_json).toBeUndefined();

    const doneDeadline = Date.now() + 3000;
    while (Date.now() < doneDeadline) {
      const d = await (await app.request(`/api/tasks/${taskId}`)).json() as any;
      if (d.status !== 'running') break;
      await new Promise(r => setTimeout(r, 30));
    }
  });

  test('sessions 旧表缺 params_json 时自动 ALTER 迁移', () => {
    const dir = mkdtempSync(join(tmpdir(), 'steamer-migrate-'));
    try {
      mkdirSync(join(dir, '.steamer'), { recursive: true });
      const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
      const db = new DatabaseSync(join(dir, '.steamer/sessions.db'));
      db.exec(`CREATE TABLE sessions (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, agent_session_id TEXT,
        kind TEXT NOT NULL, intent TEXT NOT NULL, entity_name TEXT, status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`);
      db.close();
      const sdb = openSessionsDb(dir);
      const cols = (sdb.prepare('PRAGMA table_info(sessions)').all() as any[]).map(c => String(c.name));
      expect(cols).toContain('params_json');
      sdb.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('B1/G1/D4/H4 正确性与健壮性', () => {
  test('矩阵 rows 返回正确的 completeness（Lot=complete, WorkOrder=partial, QualityCheck=none）', async () => {
    const j = await (await app.request('/api/manifest/matrix')).json() as any;
    const row = (name: string) => j.rows.find((r: any) => r.name === name);
    expect(row('Lot').completeness).toBe('complete');
    expect(row('WorkOrder').completeness).toBe('partial');
    expect(row('QualityCheck').completeness).toBe('none');
  });

  test('detail 响应带 frontmatter title', async () => {
    const r = await app.request('/api/detail/lot-ui');
    expect(r.status).toBe(200);
    const j = await r.json() as any;
    expect(j.title).toBe('批次页面交互测试标题');
  });

  test('H4：仓库子目录项目识别为 git 仓库；非 git 目录不崩溃', async () => {
    const inside = await (await app.request('/api/git/status')).json() as any;
    expect(inside.repo).toBe(true);
    const plain = mkdtempSync(join(tmpdir(), 'steamer-nogit-'));
    try {
      mkdirSync(join(plain, 'specs'), { recursive: true });
      initWorkspace(plain);
      const r = await app.request('/api/git/status');
      expect(r.status).toBe(200);
      const j = await r.json() as any;
      expect(j.repo).toBe(false);
    } finally {
      initWorkspace(tmpRoot);
      rmSync(plain, { recursive: true, force: true });
    }
  });

  test('非法编码路径返回 JSON 400/500 而不是 HTML 500；刷新失败返回 500 JSON', async () => {
    const bad = await app.request('/api/detail/%E0%A4%A');
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.headers.get('content-type') ?? '').toContain('application/json');
    const badStatic = await app.request('/%E0%A4%A');
    expect(badStatic.status).toBeGreaterThanOrEqual(400);
    expect(badStatic.headers.get('content-type') ?? '').toContain('application/json');

    const badRoot = resolve(__dirname, `../.tmp/server-refresh-fail-${Date.now()}`);
    mkdirSync(join(badRoot, '.steamer/index.db'), { recursive: true });
    mkdirSync(join(badRoot, 'specs'), { recursive: true });
    try {
      initWorkspace(badRoot);
      const r = await jsonRequest('/api/refresh', 'POST', {});
      expect(r.status).toBe(500);
      const j = await r.json() as any;
      expect(j.error).toBeTruthy();
    } finally {
      initWorkspace(tmpRoot);
      rmSync(badRoot, { recursive: true, force: true });
    }
  });
});
