import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import {
  hashContent, stableStringify, runLint, type Manifest,
} from '@steamer/core';
import {
  refresh, loadManifest, loadIndexMeta, buildLintContext,
  proposeDiff, commitDiff, computeCascadeImpact,
  buildPacket, runIntent, shouldResume, listTasks, getTask, openSessionsDb,
  listDrafts, deleteDraft, draftFile, withRefreshLock, withWriteLock,
  loadAnnotations, addAnnotation, subscribe, STABLE_SYSTEM_HEAD, openDb, readSpecHashAtGen,
} from '@steamer/node';

const exampleRoot = resolve(__dirname, '../examples/mes-project');
const tmpRoot = resolve(__dirname, `../.tmp/test-${Date.now()}`);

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

beforeAll(async () => {
  mkdirSync(resolve(__dirname, '../.tmp'), { recursive: true });
  copyProject(tmpRoot);
  await refresh(tmpRoot);
});

afterAll(() => {
  try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('refresh 引擎（SQLite + 分片原子导出）', () => {
  test('生成索引：实体/泳道/sync/completeness/关系/架构/规则结果', () => {
    const m = loadManifest(tmpRoot)!;
    expect(Object.keys(m.entities).sort()).toEqual(['Equipment', 'Lot', 'QualityCheck', 'WorkOrder']);
    expect(m.entities.Lot.impl['backend:python'].completeness).toBe('complete');
    expect(m.entities.Lot.impl['backend:python'].sync).toBe('synced');
    expect(m.entities.Equipment.impl['backend:ts'].completeness).toBe('unknown');
    expect(m.entities.WorkOrder.impl['backend:python'].completeness).toBe('partial');
    expect(m.entities.WorkOrder.impl['backend:python'].sync).toBe('stale');
    expect(m.entities.WorkOrder.sync.state).toBe('stale');
    expect(m.entities.QualityCheck.sync.state).toBe('absent');
    expect(Object.keys(m.entities.QualityCheck.impl)).toHaveLength(0);
    expect(m.entities.Lot.fe.uiDetail.state).toBe('draft');
    expect(m.entities.Equipment.fe.uiDetail.state).toBe('done');
    expect(m.entities.Lot.arch.design.state).toBe('done');
    expect(m.architecture?.modules).toHaveLength(3);
    expect(m.architecture?.crossAggregate).toHaveLength(2);
    expect(m.architecture?.adr[0].id).toBe('ADR-001');
    expect(m.architecture?.entityContext.Lot).toBe('production');
    const kinds = new Set(m.relations.map(r => r.kind));
    expect(kinds.has('logical-fk')).toBe(true);
    expect(kinds.has('aggregate-ref')).toBe(true);
    expect(kinds.has('bindsTo')).toBe(true);
    // 分片导出相对路径、存在
    expect(existsSync(join(tmpRoot, '.steamer/manifest/index.json'))).toBe(true);
    expect(existsSync(join(tmpRoot, '.steamer/manifest/entities/Lot.json'))).toBe(true);
    const lotShard = readFileSync(join(tmpRoot, '.steamer/manifest/entities/Lot.json'), 'utf8');
    expect(lotShard).not.toContain(tmpRoot.replace(/\\/g, '/'));
    expect(lotShard).toContain('"path": "specs/Lot.spec.md"');
  });

  test('同一真相源连续两次 refresh 分片字节级一致（确定性），版本号递增', async () => {
    const a = readFileSync(join(tmpRoot, '.steamer/manifest/entities/Lot.json'), 'utf8');
    const idxA = readFileSync(join(tmpRoot, '.steamer/manifest/index.json'), 'utf8');
    const v1 = loadIndexMeta(tmpRoot).version;
    const r = await refresh(tmpRoot, { silent: true });
    expect(r.refreshed).toBe(true);
    expect(r.version).toBe(v1 + 1);
    expect(readFileSync(join(tmpRoot, '.steamer/manifest/entities/Lot.json'), 'utf8')).toBe(a);
    expect(readFileSync(join(tmpRoot, '.steamer/manifest/index.json'), 'utf8')).toBe(idxA);
  });

  test('lint 落库可只读查询：无 error；扫出 INV-WO-02 与 isFinal 两处 suggestion；Lot 缺事务边界', async () => {
    const issues = await runLint(buildLintContext(tmpRoot).ctx);
    expect(issues.filter(i => i.level === 'error')).toHaveLength(0);
    expect(issues.some(i => i.ruleId === 'S-CONTRA-01' && i.message.includes('INV-WO-02'))).toBe(true);
    expect(issues.some(i => i.ruleId === 'S-AMBIG-01' && i.message.includes('isFinal'))).toBe(true);
    expect(issues.some(i => i.ruleId === 'R-COV-01' && i.target === 'Lot' && i.message.includes('transaction-boundary'))).toBe(true);
    expect(issues.some(i => i.ruleId === 'R-COV-02' && i.target === 'QualityCheck')).toBe(false);
    expect(issues.some(i => i.ruleId === 'R-SYNC-01' && i.entity === 'WorkOrder')).toBe(true);
    expect(issues.some(i => i.ruleId === 'R-ARCH-01')).toBe(false);
  });

  test('refresh 不冲掉人工备注（JSONL 追加式）', async () => {
    const before = loadAnnotations(tmpRoot);
    expect(before.some(a => a.id === 'ann-lot-wip')).toBe(true);
    const added = addAnnotation(tmpRoot, {
      target: { type: 'lint', ref: 'R-COV-01:Lot' }, body: '下个迭代补齐事务边界', author: 'tester', tags: ['blocked'], pinned: true,
    });
    expect(added.id).toBeTruthy();
    await refresh(tmpRoot, { silent: true });
    const after = loadAnnotations(tmpRoot);
    expect(after.some(a => a.id === 'ann-lot-wip')).toBe(true);
    expect(after.some(a => a.id === added.id && a.body === '下个迭代补齐事务边界')).toBe(true);
    expect(after.some(a => a.body === '下个迭代补齐事务边界' && a.tags.includes('blocked'))).toBe(true);
  });
});

describe('锁（仅本地 advisory）', () => {
  test('refresh 单飞锁：重入跳过不重复干活', async () => {
    const lockPath = join(tmpRoot, '.steamer/.test-refresh.lock');
    let inner: boolean | undefined;
    const outer = await withRefreshLock(lockPath, async () => {
      inner = await withRefreshLock(lockPath, () => { /* should skip */ });
    });
    expect(outer).toBe(true);
    expect(inner).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  test('写类意图排队（withWriteLock 串行）', async () => {
    const lockPath = join(tmpRoot, '.steamer/.test-write.lock');
    const order: string[] = [];
    const p1 = withWriteLock(lockPath, async () => {
      order.push('a-start');
      await new Promise(r => setTimeout(r, 60));
      order.push('a-end');
    });
    const p2 = withWriteLock(lockPath, async () => {
      order.push('b-start');
      order.push('b-end');
    });
    await Promise.all([p1, p2]);
    expect(order).toEqual(['a-start', 'a-end', 'b-start', 'b-end']);
  });
});

describe('mdWriter / diff 确认闭环（L2）', () => {
  test('proposeDiff 只算不写；级联影响显示；commitDiff 落盘并刷新为 stale', async () => {
    const rel = 'specs/Equipment.spec.md';
    const full = join(tmpRoot, rel);
    const original = readFileSync(full, 'utf8');
    const proposed = original.replace('设备（Equipment）是机台能力的边界', '设备（Equipment）是机台能力的唯一边界');
    const preview = proposeDiff(tmpRoot, rel, proposed);
    expect(preview.diff).toContain('-设备（Equipment）是机台能力的边界');
    expect(preview.diff).toContain('+设备（Equipment）是机台能力的唯一边界');
    expect(preview.additions).toBeGreaterThan(0);
    expect(readFileSync(full, 'utf8')).toBe(original); // 未落盘
    const m = loadManifest(tmpRoot)!;
    const cascade = computeCascadeImpact(m, rel, proposed);
    expect(cascade.message).toContain('1 个实体');
    expect(cascade.affectedEntities[0].to).toBe('stale');
    // 非白名单路径拒绝
    expect(() => proposeDiff(tmpRoot, 'src/hack.py', 'x')).toThrow();
    const c = commitDiff(tmpRoot, rel, proposed);
    expect(c.written).toBe(true);
    expect(readFileSync(full, 'utf8')).toBe(proposed);
    const r = await refresh(tmpRoot, { silent: true });
    expect(r.manifest!.entities.Equipment.sync.state).toBe('stale');
    // 还原
    writeFileSync(full, original, 'utf8');
    await refresh(tmpRoot, { silent: true });
  });
});

describe('L7 上下文包最小化', () => {
  test('replay-entity：目标 spec 全文 + bindsTo 直达 detail + 预检缺口；稳定头字节一致', async () => {
    const p1 = await buildPacket(tmpRoot, 'replay-entity', { entity: 'Lot', stack: 'python' });
    const p2 = await buildPacket(tmpRoot, 'replay-entity', { entity: 'Lot', stack: 'python' });
    expect(stableStringify(p1)).toBe(stableStringify(p2));
    expect(p1.systemHead).toBe(STABLE_SYSTEM_HEAD);
    expect(p1.context.spec).toContain('INV-LOT-01');
    expect(p1.context.details?.some(d => d.name === 'lot-concurrency-retry' && d.level === 'full')).toBe(true);
    const ui = p1.context.details?.find(d => d.kind === 'ui');
    expect(ui).toBeTruthy();
    expect(ui!.layer).toBe('interaction');
    expect(ui!.content).toContain('fields:');
    expect(ui!.content).not.toContain('呈现层');
    expect(p1.context.preflight?.backendGaps.some(g => g.includes('transaction-boundary'))).toBe(true);
    expect(p1.context.architecture?.modules?.some(m => m.name === 'production')).toBe(true);
    expect(p1.context.architecture?.crossAggregate?.find(c => c.from === 'Lot')?.txBoundary).toBe('outbox');
    expect(p1.context.annotations?.some(a => a.target === 'Lot')).toBe(true);
    expect(p1.budget.filesIncluded).toContain('specs/Lot.spec.md');
  });

  test('chat 摘要级包明显小于 replay 全量包；gen-preview 只带 UI 交互语义层且输出圈定在沙箱', async () => {
    const replay = await buildPacket(tmpRoot, 'replay-entity', { entity: 'Lot', stack: 'python' });
    const chat = await buildPacket(tmpRoot, 'chat', { entity: 'Lot' });
    expect(chat.budget.estimatedTokens).toBeLessThan(replay.budget.estimatedTokens);
    expect(chat.budget.level).toBe('summary');
    const gp = await buildPacket(tmpRoot, 'gen-preview', { entity: 'Equipment', path: 'demo', effectWish: '看看设备表单' });
    expect(gp.context.effectWish).toBe('看看设备表单');
    expect(gp.context.details?.every(d => d.kind === 'ui')).toBe(true);
    expect(gp.outputExpected).toEqual(['.steamer/sandbox/demo/']);
    expect(gp.constraints).toContain('.steamer/sandbox/demo/');
    expect(gp.context.architecture).toBeUndefined();
  });

  test('会话策略：任务意图永远新开；chat 可续聊', () => {
    expect(shouldResume('replay-entity', true)).toBe(false);
    expect(shouldResume('gen-preview', true)).toBe(false);
    expect(shouldResume('chat', true)).toBe(true);
  });
});

describe('MockAdapter 全链路：意图 → 任务 → 日志/成本 → 回写 → refresh → SSE', () => {
  test('gen-preview 生成草稿到 .steamer/sandbox/，不触发 refresh 且真相源零写入', async () => {
    const beforeVersion = loadIndexMeta(tmpRoot).version;
    const specBefore = readFileSync(join(tmpRoot, 'specs/Equipment.spec.md'), 'utf8');
    const events: string[] = [];
    const unsub = subscribe(ev => events.push(ev.event));
    const res = await runIntent(tmpRoot, 'mock', 'default', 'gen-preview', { entity: 'Equipment', path: 'equip-preview', effectWish: '看看设备表单' });
    unsub();
    expect(res.cli.ok).toBe(true);
    expect(res.written.some(f => f.startsWith('.steamer/sandbox/equip-preview/'))).toBe(true);
    const drafts = listDrafts(tmpRoot);
    expect(drafts.some(d => d.name === 'equip-preview')).toBe(true);
    const html = readFileSync(draftFile(tmpRoot, 'equip-preview', 'index.html')!, 'utf8');
    expect(html).toContain('视觉示意，非仿真');
    expect(html).toContain('scratch 临时草稿');
    expect(html).toContain('postMessage');
    expect(readFileSync(join(tmpRoot, 'specs/Equipment.spec.md'), 'utf8')).toBe(specBefore);
    expect(loadIndexMeta(tmpRoot).version).toBe(beforeVersion);
    expect(events).toContain('task.progress');
    expect(events).toContain('task.log');
    expect(events).toContain('task.done');
    const tasks = listTasks(tmpRoot);
    const task = tasks.find(t => t.id === res.taskId)!;
    expect(task.status).toBe('done');
    expect(task.intent).toBe('gen-preview');
    expect((task.files_included ?? []).length).toBeGreaterThan(0);
    expect(task.input_tokens).toBeGreaterThan(0);
    const detail = getTask(tmpRoot, res.taskId)!;
    expect(detail.logs && detail.logs.length).toBeGreaterThan(0);
    // 删除草稿只能删 sandbox 内
    expect(deleteDraft(tmpRoot, '../specs')).toBe(false);
    expect(deleteDraft(tmpRoot, 'equip-preview')).toBe(true);
    expect(listDrafts(tmpRoot).some(d => d.name === 'equip-preview')).toBe(false);
  });

  test('replay-entity：补盖 @specHash 并触发 refresh，sync 从 stale → synced；索引只由 refresh 写', async () => {
    const woBefore = loadManifest(tmpRoot)!.entities.WorkOrder;
    expect(woBefore.sync.state).toBe('stale');
    const res = await runIntent(tmpRoot, 'mock', 'default', 'replay-entity', { entity: 'WorkOrder', stack: 'python' });
    expect(res.cli.ok).toBe(true);
    expect(res.written).toContain('src/python/workorder.py');
    const content = readFileSync(join(tmpRoot, 'src/python/workorder.py'), 'utf8');
    const specHash = hashContent(readFileSync(join(tmpRoot, 'specs/WorkOrder.spec.md'), 'utf8'));
    expect(readSpecHashAtGen(content)).toBe(specHash);
    const after = loadManifest(tmpRoot)!.entities.WorkOrder;
    expect(after.sync.state).toBe('done');
    expect(after.impl['backend:python'].sync).toBe('synced');
    const task = getTask(tmpRoot, res.taskId)!;
    expect(task.isNewSession).toBe(true);
    expect(task.logs?.some(l => l.includes('新会话'))).toBe(true);
    // sessions/invocation_log 存在独立库
    const db = openSessionsDb(tmpRoot);
    const row = db.prepare('SELECT COUNT(*) AS n FROM invocation_log').get() as any;
    expect(Number(row.n)).toBeGreaterThanOrEqual(2);
    db.close();
  });
});

describe('SQLite 只读约束（代码层）', () => {
  test('index.db 表包含实体/详情/关系/架构/spec/lint，刷新后 meta 版本存在', () => {
    const db = openDb(join(tmpRoot, '.steamer/index.db'));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map(r => r.name);
    for (const t of ['meta', 'entities', 'details', 'relations', 'architecture', 'specs', 'lint_issues']) {
      expect(tables).toContain(t);
    }
    db.close();
  });
});
