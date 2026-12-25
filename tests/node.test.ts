import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, delimiter } from 'node:path';
import {
  hashContent, stableStringify, runLint, type Manifest,
} from '@steamer/core';
import {
  refresh, loadManifest, loadIndexMeta, buildLintContext,
  proposeDiff, commitDiff, computeCascadeImpact,
  buildPacket, validatePacket, runIntent, shouldResume, listTasks, getTask, openSessionsDb,
  verifyPostgresDdl, registerAdapter, buildSchemaMigrationDraft,
  listDrafts, deleteDraft, draftFile, withRefreshLock, withWriteLock,
  loadAnnotations, addAnnotation, subscribe, STABLE_SYSTEM_HEAD, openDb, readSpecHashAtGen,
  openReadonlyDb, readLintIssues, readSpecsFromDb,
  writeback, ensureSpecHashStamp, defaultConfig, readProjectConfig, writeProjectConfig,
  buildZcodeArgs, resolveZcodeConfig,
  ZcodeAdapter, resolveCliBinary,
  snapshotFsChanges, diffFsSnapshots, stampSpecHashContent, type ContextPacket,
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

function minimalPacket(overrides: Partial<ContextPacket> = {}): ContextPacket {
  return {
    intent: 'chat',
    target: { entity: 'Lot' },
    systemHead: 'HEAD',
    context: {},
    constraints: '只读',
    outputExpected: [],
    budget: { filesIncluded: [], estimatedTokens: 1, level: 'summary' },
    ...overrides,
  };
}

/** 生成跨平台假 CLI 启动器（Windows .cmd 垫片 / POSIX 可执行 shell 脚本） */
function createCliLauncher(dir: string, name: string, scriptBody: string): string {
  writeFileSync(join(dir, `${name}.cjs`), scriptBody, 'utf8');
  if (process.platform === 'win32') {
    const cmdPath = join(dir, `${name}.cmd`);
    writeFileSync(cmdPath, `@ECHO off\r\nnode "%~dp0\\${name}.cjs" %*\r\n`, 'utf8');
    return cmdPath;
  }
  const shPath = join(dir, name);
  writeFileSync(shPath, `#!/bin/sh\nexec node "$(dirname "$0")/${name}.cjs" "$@"\n`, 'utf8');
  chmodSync(shPath, 0o755);
  return shPath;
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
    expect(issues.some(i => i.ruleId.startsWith('R-SCHEMA-'))).toBe(false);
    const loaded = buildLintContext(tmpRoot);
    expect(loaded.ctx.schemaModels?.map(m => m.name)).toEqual(['Equipment', 'Lot', 'OutboxEvent', 'QualityCheck', 'WorkOrder']);
    expect(loaded.ctx.schemaConventions?.dialects.postgresql.types.json).toBe('jsonb');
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

  test('D1：refresh 锁回调异常原样抛出，且 finally 清理锁文件', async () => {
    const lockPath = join(tmpRoot, '.steamer/.test-refresh-err.lock');
    await expect(withRefreshLock(lockPath, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(existsSync(lockPath)).toBe(false);
  });

  test('D2：死 pid 的残留 refresh 锁会自愈重试；活 pid 锁仍跳过', async () => {
    const lockPath = join(tmpRoot, '.steamer/.test-refresh-stale.lock');
    writeFileSync(lockPath, '999999999', 'utf8');
    let ran = false;
    const ok = await withRefreshLock(lockPath, () => { ran = true; });
    expect(ok).toBe(true);
    expect(ran).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
    // 活进程 pid 的锁视为占用（同进程重入跳过）
    writeFileSync(lockPath, String(process.pid), 'utf8');
    let innerRan = false;
    const skipped = await withRefreshLock(lockPath, () => { innerRan = true; });
    expect(skipped).toBe(false);
    expect(innerRan).toBe(false);
    rmSync(lockPath, { force: true });
  });

  test('N22：活 pid 锁即使很旧也不被年龄回收；无 pid 的陈旧锁可回收；写锁同样坚持活 pid', async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    const livePath = join(tmpRoot, '.steamer/.test-refresh-live-old.lock');
    writeFileSync(livePath, String(process.pid), 'utf8');
    utimesSync(livePath, old, old);
    let ran = false;
    const ok = await withRefreshLock(livePath, () => { ran = true; }, { staleMs: 50 });
    expect(ok).toBe(false);
    expect(ran).toBe(false);
    expect(existsSync(livePath)).toBe(true);
    rmSync(livePath, { force: true });

    const pidless = join(tmpRoot, '.steamer/.test-refresh-pidless-old.lock');
    writeFileSync(pidless, '', 'utf8');
    utimesSync(pidless, old, old);
    let ran2 = false;
    const ok2 = await withRefreshLock(pidless, () => { ran2 = true; }, { staleMs: 50 });
    expect(ok2).toBe(true);
    expect(ran2).toBe(true);
    expect(existsSync(pidless)).toBe(false);

    const writeLive = join(tmpRoot, '.steamer/.test-write-live-old.lock');
    writeFileSync(writeLive, String(process.pid), 'utf8');
    utimesSync(writeLive, old, old);
    await expect(withWriteLock(writeLive, async () => 'never', 120, 50)).rejects.toThrow(/超时/);
    rmSync(writeLive, { force: true });
  });

  test('D3：写锁回收死 pid 残留；活 pid 短等待不会误抢', async () => {
    const deadLock = join(tmpRoot, '.steamer/.test-write-dead.lock');
    writeFileSync(deadLock, '999999999', 'utf8');
    const r = await withWriteLock(deadLock, async () => 'reclaimed');
    expect(r).toBe('reclaimed');
    expect(existsSync(deadLock)).toBe(false);

    const liveLock = join(tmpRoot, '.steamer/.test-write-live.lock');
    writeFileSync(liveLock, String(process.pid), 'utf8');
    await expect(withWriteLock(liveLock, async () => 'never', 120)).rejects.toThrow(/超时/);
    rmSync(liveLock, { force: true });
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

  test('E3/B3：mock 不声称写入 outputExpected，也不创建/改写实现文件（空跑不会变 synced）', async () => {
    const woBefore = loadManifest(tmpRoot)!.entities.WorkOrder;
    expect(woBefore.sync.state).toBe('stale');
    const workorderBefore = readFileSync(join(tmpRoot, 'src/python/workorder.py'), 'utf8');
    const res = await runIntent(tmpRoot, 'mock', 'default', 'replay-entity', { entity: 'WorkOrder', stack: 'python' });
    expect(res.cli.ok).toBe(true);
    expect(res.cli.changedFiles).toEqual([]);
    expect(res.written).not.toContain('src/python/workorder.py');
    expect(readFileSync(join(tmpRoot, 'src/python/workorder.py'), 'utf8')).toBe(workorderBefore);
    const after = loadManifest(tmpRoot)!.entities.WorkOrder;
    expect(after.sync.state).toBe('stale');
    // 无实现文件的实体：mock gen-impl 不会新建空实现文件
    expect(existsSync(join(tmpRoot, 'src/python/qualitycheck.py'))).toBe(false);
    const implRes = await runIntent(tmpRoot, 'mock', 'default', 'gen-impl', { entity: 'QualityCheck', stack: 'python' });
    expect(implRes.cli.ok).toBe(true);
    expect(implRes.written).not.toContain('src/python/qualitycheck.py');
    expect(existsSync(join(tmpRoot, 'src/python/qualitycheck.py'))).toBe(false);
    expect(loadManifest(tmpRoot)!.entities.QualityCheck.sync.state).toBe('absent');
    const task = getTask(tmpRoot, res.taskId)!;
    expect(task.isNewSession).toBe(true);
    expect(task.logs?.some(l => l.includes('新会话'))).toBe(true);
    // sessions/invocation_log 存在独立库
    const db = openSessionsDb(tmpRoot);
    const row = db.prepare('SELECT COUNT(*) AS n FROM invocation_log').get() as any;
    expect(Number(row.n)).toBeGreaterThanOrEqual(2);
    db.close();
  });

  test('B3：writeback 仅对 CLI 实际改动且已存在的实现文件盖 @specHash', async () => {
    const rel = 'src/python/workorder.py';
    const full = join(tmpRoot, rel);
    const original = readFileSync(full, 'utf8');
    const specHash = hashContent(readFileSync(join(tmpRoot, 'specs/WorkOrder.spec.md'), 'utf8'));
    try {
      // 1) 缺文件：不创建
      expect(ensureSpecHashStamp(tmpRoot, 'src/python/nonexistent.py', specHash)).toBe(false);
      expect(existsSync(join(tmpRoot, 'src/python/nonexistent.py'))).toBe(false);
      // 2) 空 changedFiles：不盖章
      await writeback(tmpRoot, 'replay-entity', { entity: 'WorkOrder', stack: 'python' }, {
        ok: true, exitCode: 0, stdout: '', stderr: '', changedFiles: [], durationMs: 1,
      });
      expect(readFileSync(full, 'utf8')).toBe(original);
      // 3) 真实 changedFiles：只盖该文件并同步
      const out = await writeback(tmpRoot, 'replay-entity', { entity: 'WorkOrder', stack: 'python' }, {
        ok: true, exitCode: 0, stdout: '', stderr: '', changedFiles: [rel], durationMs: 1,
      });
      expect(out).toContain(rel);
      expect(readSpecHashAtGen(readFileSync(full, 'utf8'))).toBe(specHash);
      expect(loadManifest(tmpRoot)!.entities.WorkOrder.sync.state).toBe('done');
    } finally {
      writeFileSync(full, original, 'utf8');
      await refresh(tmpRoot, { silent: true });
    }
  });

  test('E1：CLI 配置每次调用重新读取并实际影响参数；未注册适配器报错', async () => {
    const cfgRaw = readFileSync(join(tmpRoot, '.steamer/config.json'), 'utf8');
    try {
      expect(defaultConfig().cli?.mode).toBe('plan');
      expect(defaultConfig().cli?.adapter).toBe('mock');
      writeProjectConfig(tmpRoot, {
        cli: { bin: 'custom-bin', mode: 'plan', outputFormat: 'json', timeoutMs: 1234, resumeFlag: '--resume-x' },
      } as any);
      const resolved = resolveZcodeConfig(tmpRoot, {}, { cwd: tmpRoot });
      expect(resolved.bin).toBe('custom-bin');
      expect(resolved.mode).toBe('plan');
      expect(resolved.outputFormat).toBe('json');
      expect(resolved.timeoutMs).toBe(1234);
      expect(resolved.resumeFlag).toBe('--resume-x');
      const args = buildZcodeArgs(resolved, { prompt: 'P', cwd: tmpRoot, sessionId: 'S1' });
      expect(args).toContain('plan');
      expect(args).toContain('json');
      expect(args).toContain('--resume-x');
      expect(args).toContain('S1');
      // 二次调用读到新配置
      writeProjectConfig(tmpRoot, { cli: { mode: 'yolo', outputFormat: 'text' } } as any);
      const resolved2 = resolveZcodeConfig(tmpRoot, {}, { cwd: tmpRoot });
      expect(resolved2.mode).toBe('yolo');
      expect(resolved2.outputFormat).toBe('text');
      expect(readProjectConfig(tmpRoot).cli?.mode).toBe('yolo');
      // 未注册适配器直接报错，不回退 mock
      await expect(runIntent(tmpRoot, 'no-such-adapter', 'default', 'chat', { entity: 'Lot' })).rejects.toThrow(/未注册适配器/);
    } finally {
      writeFileSync(join(tmpRoot, '.steamer/config.json'), cfgRaw, 'utf8');
      await refresh(tmpRoot, { silent: true });
    }
  });

  test('E5/E6：gen-impl 包含 PDL、tension 按实体过滤、filesIncluded 只含真实路径；detail 名称大小写归一', async () => {
    const p = await buildPacket(tmpRoot, 'replay-entity', { entity: 'lot', stack: 'python' });
    expect(p.target.entity).toBe('Lot');
    expect(p.context.pseudo).toContain('PROCEDURE Start');
    expect(p.context.preflight?.tensions.some(t => t.note.includes('超产'))).toBe(false); // WorkOrder 的张力不应出现在 Lot 包
    expect(p.budget.filesIncluded).toContain('assets/pdl/Lot.pdl.md');
    expect(p.budget.filesIncluded).toContain('specs/Lot.spec.md');
    expect(p.budget.filesIncluded).not.toContain('Lot');
    expect(p.budget.filesIncluded).not.toContain('adr/ADR-001');
    expect(p.budget.filesIncluded).toContain('adr/ADR-001-outbox.md');
    for (const f of p.budget.filesIncluded) {
      expect(existsSync(join(tmpRoot, f))).toBe(true);
    }
    const rd = await buildPacket(tmpRoot, 'revise-detail', { entity: 'Lot', detail: 'Lot-UI' });
    expect(rd.target.detail).toBe('lot-ui');
    expect(rd.budget.filesIncluded).toContain('details/lot-ui.detail.md');
  });
});

describe('refresh 失败不再被吞（D1）', () => {
  test('刷新内部异常向调用方抛出', async () => {
    const badRoot = resolve(__dirname, `../.tmp/refresh-fail-${Date.now()}`);
    mkdirSync(join(badRoot, '.steamer/index.db'), { recursive: true });
    try {
      await expect(refresh(badRoot, { silent: true })).rejects.toThrow();
    } finally {
      rmSync(badRoot, { recursive: true, force: true });
    }
  });
});

describe('N1/N19 重复 spec/detail 不再让 refresh 失败', () => {
  test('同名 spec + 同名 detail：refresh 成功、lint 落库 R-DUP-02 带路径、manifest 保留排序首路径', async () => {
    const root = mkdtempSync(join(tmpdir(), 'steamer-dup-'));
    try {
      copyProject(root);
      const qc = readFileSync(join(root, 'specs/QualityCheck.spec.md'), 'utf8');
      mkdirSync(join(root, 'specs/archive'), { recursive: true });
      writeFileSync(join(root, 'specs/archive/qc-template.spec.md'), qc, 'utf8');
      const detailRaw = readFileSync(join(root, 'details/lot-ui.detail.md'), 'utf8');
      mkdirSync(join(root, 'details/archive'), { recursive: true });
      writeFileSync(join(root, 'details/archive/lot-ui.detail.md'), detailRaw, 'utf8');

      const res = await refresh(root, { silent: true });
      expect(res.refreshed).toBe(true);
      expect(Array.isArray(res.diagnostics)).toBe(true);
      const specDiag = res.diagnostics.find(d => d.ruleId === 'R-DUP-02' && d.target === 'QualityCheck');
      expect(specDiag).toBeTruthy();
      expect(specDiag!.message).toContain('specs/QualityCheck.spec.md');
      expect(specDiag!.message).toContain('specs/archive/qc-template.spec.md');
      const detailDiag = res.diagnostics.find(d => d.ruleId === 'R-DUP-02' && d.target === 'details/lot-ui');
      expect(detailDiag).toBeTruthy();
      expect(detailDiag!.message).toContain('details/lot-ui.detail.md');
      expect(detailDiag!.message).toContain('details/archive/lot-ui.detail.md');

      const sortedSpecPaths = ['specs/QualityCheck.spec.md', 'specs/archive/qc-template.spec.md']
        .sort((a, b) => a.localeCompare(b));
      const sortedDetailPaths = ['details/lot-ui.detail.md', 'details/archive/lot-ui.detail.md']
        .sort((a, b) => a.localeCompare(b));
      const m = loadManifest(root)!;
      expect(Object.keys(m.entities).sort()).toEqual(['Equipment', 'Lot', 'QualityCheck', 'WorkOrder']);
      expect(m.entities.QualityCheck.spec.path).toBe(sortedSpecPaths[0]);
      expect(m.details['lot-ui'].path).toBe(sortedDetailPaths[0]);

      const db = openReadonlyDb(join(root, '.steamer/index.db'));
      try {
        const issues = readLintIssues(db);
        expect(issues.some(i => i.ruleId === 'R-DUP-02' && i.target === 'QualityCheck'
          && i.message.includes('specs/QualityCheck.spec.md') && i.message.includes('specs/archive/qc-template.spec.md'))).toBe(true);
        expect(issues.some(i => i.ruleId === 'R-DUP-02' && i.target === 'details/lot-ui'
          && i.message.includes('details/archive/lot-ui.detail.md'))).toBe(true);
        const specs = readSpecsFromDb(db);
        expect(specs.filter(s => s.name === 'QualityCheck')).toHaveLength(1);
        expect(specs.find(s => s.name === 'QualityCheck')!.path).toBe(sortedSpecPaths[0]);
      } finally {
        db.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('N4 回写只给属于目标实体的文件盖 @specHash', () => {
  test('Lot gen-impl 改动 equipment.ts 时保持其哈希不变并记录顺带改动', async () => {
    const root = mkdtempSync(join(tmpdir(), 'steamer-wb-'));
    try {
      copyProject(root);
      await refresh(root, { silent: true });
      const equipmentFull = join(root, 'src/ts/equipment.ts');
      const lotFull = join(root, 'src/python/lot.py');
      const equipmentBefore = readFileSync(equipmentFull, 'utf8');
      const lotBefore = readFileSync(lotFull, 'utf8');
      writeFileSync(lotFull, lotBefore.replace(/^# @specHash [a-f0-9]+/, '# @specHash 0000000000000000'), 'utf8');
      const logs: string[] = [];
      const lotHash = hashContent(readFileSync(join(root, 'specs/Lot.spec.md'), 'utf8'));
      const out = await writeback(root, 'gen-impl', { entity: 'Lot', stack: 'python' }, {
        ok: true, exitCode: 0, stdout: '', stderr: '',
        changedFiles: ['src/ts/equipment.ts', 'src/python/lot.py'], durationMs: 1,
      }, { onLog: l => logs.push(l) });
      expect(readFileSync(equipmentFull, 'utf8')).toBe(equipmentBefore);
      expect(readSpecHashAtGen(readFileSync(lotFull, 'utf8'))).toBe(lotHash);
      expect(logs.some(l => l.includes('equipment.ts'))).toBe(true);
      expect(out).toContain('src/ts/equipment.ts');
      const m = loadManifest(root)!;
      expect(m.entities.Equipment.sync.state).toBe('done');
      expect(m.entities.Lot.sync.state).toBe('done');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('N24 盖章注释符按文件类型选择', () => {
  test('py/sh/yaml/sql/html/vue/md/ts 等前缀正确；既有标记替换不泄漏 //', () => {
    const h = 'abcdef0123456789';
    const expected: Array<[string, RegExp]> = [
      ['a.py', /^# @specHash abcdef0123456789$/],
      ['a.sh', /^# @specHash abcdef0123456789$/],
      ['a.yaml', /^# @specHash abcdef0123456789$/],
      ['a.yml', /^# @specHash abcdef0123456789$/],
      ['a.ps1', /^# @specHash abcdef0123456789$/],
      ['a.rb', /^# @specHash abcdef0123456789$/],
      ['a.toml', /^# @specHash abcdef0123456789$/],
      ['a.ini', /^# @specHash abcdef0123456789$/],
      ['a.sql', /^-- @specHash abcdef0123456789$/],
      ['a.lua', /^-- @specHash abcdef0123456789$/],
      ['a.html', /^<!-- @specHash abcdef0123456789 -->$/],
      ['a.vue', /^<!-- @specHash abcdef0123456789 -->$/],
      ['a.xml', /^<!-- @specHash abcdef0123456789 -->$/],
      ['a.md', /^<!-- @specHash abcdef0123456789 -->$/],
      ['a.ts', /^\/\/ @specHash abcdef0123456789$/],
      ['a.go', /^\/\/ @specHash abcdef0123456789$/],
    ];
    for (const [file, re] of expected) {
      const out = stampSpecHashContent('body\n', h, file);
      expect(out.split('\n')[0]).toMatch(re);
    }
    const py = stampSpecHashContent('# @specHash 0000000000000000\nx = 1\n', h, 'a.py');
    expect(py.split('\n')[0]).toBe(`# @specHash ${h}`);
    expect(py).not.toContain('// @specHash');
    const sys = stampSpecHashContent('-- @specHash 0000000000000000\nSELECT 1;\n', h, 'a.sql');
    expect(sys.split('\n')[0]).toBe(`-- @specHash ${h}`);
    const html = stampSpecHashContent('<!-- @specHash 0000000000000000 -->\n<div/>\n', h, 'a.html');
    expect(html.split('\n')[0]).toBe(`<!-- @specHash ${h} -->`);
    expect(readSpecHashAtGen(html)).toBe(h);
  });
});

describe('N2 Windows .cmd 垫片与参数原样传递', () => {
  const testWin = process.platform === 'win32' ? test : test.skip;

  testWin('PATH 上的 zcode.cmd（npm 风格）解析为 node 入口，含空格/中文的 prompt 与 cwd 完整到达', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'steamer shim proj '));
    const binDir = mkdtempSync(join(tmpdir(), 'steamer shim bin '));
    const origPath = process.env.PATH;
    try {
      const outPath = join(binDir, 'args.json');
      const script = `const fs = require('node:fs');\n`
        + `fs.writeFileSync(${JSON.stringify(outPath)}, JSON.stringify(process.argv.slice(2)), 'utf8');\n`
        + `process.stdout.write(JSON.stringify({ sessionId: 's-shim' }) + '\\n');\n`;
      writeFileSync(join(binDir, 'argdump.cjs'), script, 'utf8');
      const npmShim = [
        '@ECHO off',
        'SETLOCAL',
        'set "dp0=%~dp0"',
        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\argdump.cjs" %*',
      ].join('\r\n');
      writeFileSync(join(binDir, 'zcode.cmd'), npmShim, 'utf8');
      process.env.PATH = `${binDir}${delimiter}${origPath ?? ''}`;

      const resolved = resolveCliBinary('zcode', { cwd: workDir });
      expect(resolved.ok).toBe(true);
      expect(resolved.command).toBe(process.execPath);
      expect(resolved.argsPrefix).toEqual([join(binDir, 'argdump.cjs')]);

      const adapter = new ZcodeAdapter({ bin: 'zcode', mode: 'plan', packetAsFile: true });
      const res = await adapter.invoke(minimalPacket(), { cwd: workDir });
      expect(res.ok).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(res.sessionId).toBe('s-shim');
      const received = JSON.parse(readFileSync(outPath, 'utf8')) as string[];
      const promptIdx = received.indexOf('--prompt');
      expect(promptIdx).toBeGreaterThanOrEqual(0);
      const prompt = received[promptIdx + 1];
      expect(prompt).toContain('请读取上下文包文件');
      expect(prompt).toContain('；');
      const cwdIdx = received.indexOf('--cwd');
      expect(cwdIdx).toBeGreaterThanOrEqual(0);
      expect(received[cwdIdx + 1]).toBe(workDir);
      expect(received).toContain('--mode');
      expect(received).toContain('plan');
      // 未走 shell：prompt 是一个完整参数（不会出现被拆开的碎片）
      expect(received.filter(a => a.includes('严格按其中')).length).toBe(1);

      // 简单 `node "%~dp0\...js"` 垫片与不可解析垫片
      writeFileSync(join(binDir, 'simple.cmd'), '@ECHO off\r\nnode "%~dp0\\argdump.cjs" %*\r\n', 'utf8');
      const simple = resolveCliBinary(join(binDir, 'simple.cmd'), { cwd: workDir });
      expect(simple.ok).toBe(true);
      expect(simple.argsPrefix).toEqual([join(binDir, 'argdump.cjs')]);

      writeFileSync(join(binDir, 'bad.cmd'), '@ECHO off\r\necho nothing here\r\n', 'utf8');
      const bad = resolveCliBinary(join(binDir, 'bad.cmd'), { cwd: workDir });
      expect(bad.ok).toBe(false);
      expect(bad.error ?? '').toContain('cli.bin');
      expect(bad.error ?? '').toContain('node');
    } finally {
      if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
      rmSync(workDir, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    }
  });
});

describe('N3 超时/取消终止整棵进程树', () => {
  test('假 CLI 起 20s 孙进程，timeout 800ms 时任务 <5s 结束', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steamer-tree-'));
    try {
      const bin = createCliLauncher(dir, 'orphan', [
        "const { spawn } = require('node:child_process');",
        "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' });",
        'setTimeout(() => {}, 20000);',
      ].join('\n'));
      const adapter = new ZcodeAdapter({ bin, timeoutMs: 800, packetAsFile: true });
      const t0 = Date.now();
      const res = await adapter.invoke(minimalPacket(), { cwd: dir });
      const elapsed = Date.now() - t0;
      expect(res.ok).toBe(false);
      expect(res.error ?? '').toContain('超时');
      expect(elapsed).toBeLessThan(5000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('取消时也终止孙进程并快速结束', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steamer-tree-cancel-'));
    try {
      const bin = createCliLauncher(dir, 'orphanCancel', [
        "const { spawn } = require('node:child_process');",
        "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' });",
        'setTimeout(() => {}, 20000);',
      ].join('\n'));
      const adapter = new ZcodeAdapter({ bin, timeoutMs: 30000, packetAsFile: true });
      const ctrl = new AbortController();
      const t0 = Date.now();
      const p = adapter.invoke(minimalPacket(), { cwd: dir, signal: ctrl.signal });
      setTimeout(() => ctrl.abort(), 200);
      const res = await p;
      expect(res.ok).toBe(false);
      expect(res.error ?? '').toContain('取消');
      expect(Date.now() - t0).toBeLessThan(5000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('N10 文件系统快照变更检测（非 git + 沙箱）', () => {
  test('非 git 临时目录中 CLI 改动 src 与 .steamer/sandbox 文件都能被 detected', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steamer-nogit-changes-'));
    try {
      writeFileSync(join(dir, 'marker.txt'), 'x', 'utf8');
      const bin = createCliLauncher(dir, 'writer', [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        'const args = process.argv.slice(2);',
        "const i = args.indexOf('--cwd');",
        'const cwd = i >= 0 ? args[i + 1] : process.cwd();',
        "fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });",
        "fs.writeFileSync(path.join(cwd, 'src', 'touched.txt'), 'changed-' + Date.now());",
        "fs.mkdirSync(path.join(cwd, '.steamer', 'sandbox', 'demo'), { recursive: true });",
        "fs.writeFileSync(path.join(cwd, '.steamer', 'sandbox', 'demo', 'index.html'), '<h1>demo</h1>');",
      ].join('\n'));
      // 清理 src 中可能同名旧文件（新建目录没有）
      const before = snapshotFsChanges(dir);
      const adapter = new ZcodeAdapter({ bin, packetAsFile: true });
      const res = await adapter.invoke(minimalPacket(), { cwd: dir });
      expect(res.ok).toBe(true);
      expect(res.changedFiles).toContain('src/touched.txt');
      expect(res.changedFiles).toContain('.steamer/sandbox/demo/index.html');
      const after = snapshotFsChanges(dir);
      expect(diffFsSnapshots(before, after)).toEqual(expect.arrayContaining([
        'src/touched.txt', '.steamer/sandbox/demo/index.html',
      ]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

describe('P1：gen-ddl 意图（仅 PostgreSQL）与逻辑模型↔DDL 一致性', () => {
  test('refresh 扫描 db/ddl/postgresql/*.sql 并解析进 LintContext；示例项目 R-DDL 零问题', async () => {
    const loaded = buildLintContext(tmpRoot);
    expect(loaded.ctx.ddlFiles?.map(f => f.path)).toEqual([
      'db/ddl/postgresql/equipment.sql',
      'db/ddl/postgresql/infra.sql',
      'db/ddl/postgresql/production.sql',
      'db/ddl/postgresql/quality.sql',
    ]);
    expect(loaded.ctx.ddlFiles?.every(f => f.dialect === 'postgresql')).toBe(true);
    const issues = await runLint(loaded.ctx);
    expect(issues.filter(i => i.ruleId.startsWith('R-DDL-'))).toEqual([]);
  });

  test('buildPacket(gen-ddl) 注入逻辑模型/约定/既有 DDL/modelHash 与产物契约；非 pg 方言被拒绝', async () => {
    const p = await buildPacket(tmpRoot, 'gen-ddl', {});
    expect(p.intent).toBe('gen-ddl');
    expect(p.target.dialect).toBe('postgresql');
    expect(p.outputExpected).toEqual(['db/ddl/postgresql/']);
    expect(p.constraints).toContain('db/ddl/postgresql/*.sql');
    expect(p.context.schema?.dialect).toBe('postgresql');
    expect(p.context.schema?.models.map(m => m.name).sort()).toEqual([
      'Equipment', 'Lot', 'OutboxEvent', 'QualityCheck', 'WorkOrder',
    ]);
    expect(p.context.schema?.modelHash).toMatch(/^[a-f0-9]{16}$/);
    expect(p.context.schema?.conventions).toContain('kind: schema-conventions');
    expect(p.context.schema?.conventionsPath).toBe('schema/conventions.md');
    expect(p.context.existingDdl?.map(f => f.path)).toEqual([
      'db/ddl/postgresql/equipment.sql',
      'db/ddl/postgresql/infra.sql',
      'db/ddl/postgresql/production.sql',
      'db/ddl/postgresql/quality.sql',
    ]);
    expect(p.context.contracts).toContain('-- @dialect postgresql');
    expect(p.context.contracts).toContain(`-- @modelHash ${p.context.schema?.modelHash}`);
    expect(p.context.details).toEqual([]);
    expect(p.budget.filesIncluded).toContain('schema/conventions.md');
    expect(p.budget.filesIncluded).toContain('schema/Lot.model.md');
    expect(p.budget.filesIncluded).toContain('db/ddl/postgresql/production.sql');
    expect(validatePacket(p).ok).toBe(true);

    const bad = await buildPacket(tmpRoot, 'gen-ddl', { dialect: 'mysql' });
    const v = validatePacket(bad);
    expect(v.ok).toBe(false);
    expect(v.errors.join(';')).toContain('仅支持 postgresql 方言');
  });

  test('gen-ddl mock：只记录预期产物不写盘；触发 refresh 且 DDL 文件不被改动', async () => {
    const ddlBefore = readFileSync(join(tmpRoot, 'db/ddl/postgresql/production.sql'), 'utf8');
    const versionBefore = loadIndexMeta(tmpRoot).version;
    const res = await runIntent(tmpRoot, 'mock', 'default', 'gen-ddl', {});
    expect(res.cli.ok).toBe(true);
    expect(res.cli.changedFiles).toEqual([]);
    expect(res.written).not.toContain('db/ddl/postgresql/production.sql');
    expect(readFileSync(join(tmpRoot, 'db/ddl/postgresql/production.sql'), 'utf8')).toBe(ddlBefore);
    expect(res.cli.stdout).toContain('逻辑数据模型 5 个');
    expect(res.packet.context.schema?.modelHash).toBeTruthy();
    expect(loadIndexMeta(tmpRoot).version).toBe(versionBefore + 1);
    const task = getTask(tmpRoot, res.taskId)!;
    expect(task.status).toBe('done');
    expect(task.intent).toBe('gen-ddl');
    expect(task.logs?.some(l => l.includes('预期产物'))).toBe(true);
  });

  test('逻辑模型变更后 refresh：R-DDL-02 报告 @modelHash 过期', async () => {
    const modelPath = join(tmpRoot, 'schema/Lot.model.md');
    const original = readFileSync(modelPath, 'utf8');
    try {
      writeFileSync(modelPath, original + '\n<!-- drift -->\n', 'utf8');
      await refresh(tmpRoot, { silent: true });
      const issues = await runLint(buildLintContext(tmpRoot).ctx);
      const stale = issues.filter(i => i.ruleId === 'R-DDL-02');
      expect(stale.length).toBe(4);
      expect(stale.every(i => i.level === 'warn' && i.message.includes('逻辑模型已变更'))).toBe(true);
    } finally {
      writeFileSync(modelPath, original, 'utf8');
      await refresh(tmpRoot, { silent: true });
    }
    const after = await runLint(buildLintContext(tmpRoot).ctx);
    expect(after.filter(i => i.ruleId.startsWith('R-DDL-'))).toEqual([]);
  });

  test('真实 PostgreSQL 验证默认跳过（未配置 STEAMER_PG_URL）', async () => {
    const old = process.env.STEAMER_PG_URL;
    delete process.env.STEAMER_PG_URL;
    try {
      const r = await verifyPostgresDdl(tmpRoot, ['db/ddl/postgresql/equipment.sql']);
      expect(r.skipped).toBe(true);
      expect(r.reason).toContain('STEAMER_PG_URL');
    } finally {
      if (old !== undefined) process.env.STEAMER_PG_URL = old;
    }
  });

  test('P3 schema diff 节点助手：示例项目无增量变更', () => {
    const draft = buildSchemaMigrationDraft(tmpRoot);
    expect(draft.dialect).toBe('postgresql');
    expect(draft.hasChanges).toBe(false);
    expect(draft.manualNotes).toEqual([]);
  });

  test('P3 gen-ddl 校验修复回路：首轮引入 R-DDL error，次轮注入 ddlIssues 后修复通过', async () => {
    const fixRoot = resolve(__dirname, `../.tmp/test-ddl-fix-${Date.now()}`);
    mkdirSync(resolve(__dirname, '../.tmp'), { recursive: true });
    copyProject(fixRoot);
    await refresh(fixRoot, { silent: true });
    const prodPath = join(fixRoot, 'db/ddl/postgresql/production.sql');
    const good = readFileSync(prodPath, 'utf8');
    const adapterName = `ddl-fixer-${Date.now()}`;
    const calls: ContextPacket[] = [];
    registerAdapter({
      name: adapterName,
      async invoke(p: ContextPacket) {
        calls.push(p);
        if (calls.length === 1) {
          // 故意移除索引，制造 R-DDL-05 error
          writeFileSync(prodPath, good.replace('CREATE INDEX ix_lot_status ON production.lot (status);\n', ''), 'utf8');
          return { ok: true, exitCode: 0, stdout: 'round1', stderr: '', changedFiles: ['db/ddl/postgresql/production.sql'], durationMs: 1 };
        }
        writeFileSync(prodPath, good, 'utf8');
        return { ok: true, exitCode: 0, stdout: 'round2', stderr: '', changedFiles: ['db/ddl/postgresql/production.sql'], durationMs: 1 };
      },
    });
    try {
      const res = await runIntent(fixRoot, adapterName, 'default', 'gen-ddl', {});
      expect(calls).toHaveLength(2);
      expect(calls[1].context.ddlIssues?.some(i => i.ruleId === 'R-DDL-05')).toBe(true);
      expect(calls[1].context.schema?.models.length).toBe(5);
      expect(res.cli.ok).toBe(true);
      expect(res.written).toContain('db/ddl/postgresql/production.sql');
      const task = getTask(fixRoot, res.taskId)!;
      expect(task.logs?.some(l => l.includes('DDL 校验：1 个 error'))).toBe(true);
      expect(task.logs?.some(l => l.includes('发起 DDL 修复（第 1/1 轮）'))).toBe(true);
      expect(task.logs?.some(l => l.includes('DDL 校验通过：R-DDL-* 零 error'))).toBe(true);
      expect(task.status).toBe('done');
      const issues = await runLint(buildLintContext(fixRoot).ctx);
      expect(issues.filter(i => i.ruleId.startsWith('R-DDL-') && i.level === 'error')).toEqual([]);
    } finally {
      rmSync(fixRoot, { recursive: true, force: true });
    }
  });
});
