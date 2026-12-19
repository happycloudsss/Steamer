import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normalize, hashContent, stableStringify, rebuildIndex, decideSync, decideCompleteness, rollupCompleteness,
  parseSpecFile, parseDetailFile, parseYaml, parseRelations, applySpecPatch, renderTransitionsTable,
  runLint, runLintDeterministic, computePreflight, serializeSpec,
  type ParsedSpec, type Manifest, type LintContext, type ParsedDetail, type SourceFile, type EntityProgress,
} from '@steamer/core';
import {
  R_STATE_01, R_REACH_01, R_DUP_01, R_COV_01, R_COV_02, R_ARCH_01, R_ARCH_02, R_ARCH_03, R_ARCH_04,
  R_ENUM_01, R_INV_01, R_SYNC_01,
} from '../packages/core/src/lint/rules.ts';
import { buildLintContext, refresh } from '@steamer/node';

const root = resolve(__dirname, '../examples/mes-project');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

function spec(partial: Partial<ParsedSpec>): ParsedSpec {
  return {
    name: 'X', path: 'specs/X.spec.md', states: [{ name: 'Idle' }], initial: 'Idle',
    transitions: [], attributes: [], invariants: [], relations: [], sideEffects: [], raw: '',
    ...partial,
  };
}

function ctxWith(opts: { specs?: ParsedSpec[]; details?: ParsedDetail[]; manifest?: Partial<Manifest> }): LintContext {
  const manifest: Manifest = {
    version: 1, updatedAt: '', schemaVersion: 1,
    pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'], stacks: [],
    entities: {}, details: {}, relations: [],
    ...opts.manifest,
  };
  return {
    manifest,
    specs: opts.specs ?? [],
    details: opts.details ?? [],
    repoRoot: root,
    readFile: (p) => read(p),
    fileExists: (p) => { try { read(p); return true; } catch { return false; } },
    hash: (p) => hashContent(read(p)),
  };
}

describe('hash 稳定规范化', () => {
  test('normalize 抹平 CRLF/BOM/行尾空格', () => {
    expect(normalize('\uFEFFa\r\n b \n')).toBe('a\n b\n');
  });
  test('同内容不同换行哈希一致，不同内容不同', () => {
    expect(hashContent('a\r\nb')).toBe(hashContent('a\nb'));
    expect(hashContent('a\nb')).not.toBe(hashContent('a\nc'));
    expect(hashContent('abc')).toHaveLength(16);
  });
  test('stableStringify 键序无关', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe('解析器（示例项目）', () => {
  test('parseYaml 支持列表内多键对象与嵌套映射', () => {
    const y = parseYaml('modules:\n  - name: a\n    owns: [X, Y]\n    dependsOn: []\n  - name: b\n    owns: [Z]\n    dependsOn: [a]\n');
    expect(y.modules).toHaveLength(2);
    expect(y.modules[0].owns).toEqual(['X', 'Y']);
    expect(y.modules[1].dependsOn).toEqual(['a']);
  });
  test('parseSpecFile 解析 Lot 的属性/状态/转移/不变式/关联/副作用', () => {
    const lot = parseSpecFile({ path: 'specs/Lot.spec.md', content: read('specs/Lot.spec.md') });
    expect(lot.name).toBe('Lot');
    expect(lot.owner).toBe('@alice');
    expect(lot.context).toBe('production');
    expect(lot.initial).toBe('Created');
    expect(lot.states.map(s => s.name)).toEqual(['Created', 'InProduction', 'Paused', 'Completed', 'Cancelled']);
    expect(lot.transitions.find(t => t.action === 'Complete')).toMatchObject({ from: 'InProduction', to: 'Completed' });
    expect(lot.attributes.map(a => a.name)).toContain('plannedQty');
    expect(lot.invariants.map(i => i.id)).toEqual(['INV-LOT-01', 'INV-LOT-02']);
    expect(lot.relations.some(r => r.to === 'Equipment' && r.kind === 'aggregate-ref')).toBe(true);
    expect(lot.relations.some(r => r.to === 'WorkOrder' && r.kind === 'logical-fk')).toBe(true);
    expect(lot.sideEffects).toContain('Lot->Equipment');
  });
  test('parseDetailFile 解析 UI detail 的交互语义层与呈现层', () => {
    const d = parseDetailFile({ path: 'details/lot-ui.detail.md', content: read('details/lot-ui.detail.md') });
    expect(d.kind).toBe('ui');
    expect(d.status).toBe('final');
    expect(d.bindsTo).toEqual(['Lot']);
    expect(d.layers?.semantic).toContain('fields:');
    expect(d.layers?.semantic).toContain('commands:');
    expect(d.layers?.presentation).toContain('呈现');
  });
  test('applySpecPatch 无损改写 Transitions 表格并保留其他段落', () => {
    const raw = read('specs/Lot.spec.md');
    const lot = parseSpecFile({ path: 'specs/Lot.spec.md', content: raw });
    const next = applySpecPatch(raw, {
      transitions: [...lot.transitions, { action: 'Freeze', from: 'Paused', to: 'Cancelled', guard: 'manual', raises: ['LotFrozen'] }],
    });
    const reparsed = parseSpecFile({ path: 'specs/Lot.spec.md', content: next });
    expect(reparsed.transitions).toHaveLength(lot.transitions.length + 1);
    expect(reparsed.transitions.at(-1)).toMatchObject({ action: 'Freeze', from: 'Paused', to: 'Cancelled', guard: 'manual' });
    expect(next).toContain('## Invariants');
    expect(renderTransitionsTable(reparsed.transitions)).toContain('Freeze');
    // 仅改状态机时前置字段逐字节保留（引号风格/tags 不被重写）
    expect(next).toContain('owner: "@alice"');
    expect(next).toContain('tags: [wip]');
    // 显式改 frontmatter 字段时只替换该行
    const moved = applySpecPatch(raw, { initial: 'InProduction' });
    expect(moved).toContain('initial: InProduction');
    expect(moved).toContain('owner: "@alice"');
  });
  test('serializeSpec → parseSpecFile 往返无损', () => {
    const lot = parseSpecFile({ path: 'specs/Lot.spec.md', content: read('specs/Lot.spec.md') });
    const round = parseSpecFile({ path: 'specs/Lot.spec.md', content: serializeSpec(lot) });
    expect(round.states.map(s => s.name)).toEqual(lot.states.map(s => s.name));
    expect(round.transitions.map(t => t.action)).toEqual(lot.transitions.map(t => t.action));
    expect(round.attributes.map(a => a.name)).toEqual(lot.attributes.map(a => a.name));
  });
});

describe('sync 与 completeness', () => {
  test('decideSync: 无实现→absent；无 @specHash→unknown；同哈希→done；不同→stale', () => {
    const base: any = { impl: {} };
    expect(decideSync(base, 'h1').state).toBe('absent');
    base.impl = { 'backend:python': { path: 'a.py', specHashAtGen: undefined } };
    expect(decideSync(base, 'h1').state).toBe('unknown');
    base.impl = { 'backend:python': { path: 'a.py', specHashAtGen: 'h1' } };
    expect(decideSync(base, 'h1').state).toBe('done');
    const stale = decideSync(base, 'h2');
    expect(stale.state).toBe('stale');
    expect(stale.reason).toContain('spec 改于 impl 之后');
  });
  test('decideCompleteness 四态', () => {
    expect(decideCompleteness({ hasImplFile: false })).toBe('none');
    expect(decideCompleteness({ hasImplFile: true })).toBe('unknown');
    expect(decideCompleteness({
      hasImplFile: true,
      testResult: { total: 4, passed: 4 },
      declaredCoverage: { commands: ['A'], invariants: ['I1'] },
      specDeclared: { commands: ['A'], invariants: ['I1'] },
    })).toBe('complete');
    expect(decideCompleteness({
      hasImplFile: true,
      testResult: { total: 4, passed: 3 },
      declaredCoverage: { commands: ['A'], invariants: ['I1'] },
      specDeclared: { commands: ['A'], invariants: ['I1'] },
    })).toBe('partial');
    expect(decideCompleteness({
      hasImplFile: true,
      declaredCoverage: { commands: ['A'] },
      specDeclared: { commands: ['A', 'B'] },
    })).toBe('partial');
  });
  test('rollupCompleteness 取最差', () => {
    expect(rollupCompleteness(['complete', 'partial'])).toBe('partial');
    expect(rollupCompleteness(['complete', 'unknown'])).toBe('unknown');
    expect(rollupCompleteness([])).toBe('none');
  });
});

describe('refresh 纯重建（确定性）', () => {
  const collect = (): { specs: SourceFile[]; details: SourceFile[]; pseudos: SourceFile[]; archFiles: SourceFile[]; adrFiles: SourceFile[]; impls: any[] } => {
    const lot = read('specs/Lot.spec.md');
    const detail = read('details/lot-ui.detail.md');
    return {
      specs: [{ path: 'specs/Lot.spec.md', content: lot, mtime: '2026-01-01T00:00:00.000Z' }],
      details: [{ path: 'details/lot-ui.detail.md', content: detail, mtime: '2026-01-01T00:00:00.000Z' }],
      pseudos: [],
      archFiles: [{
        path: 'architecture/modules.md',
        content: '---\nmodules:\n  - name: production\n    owns: [Lot]\n    dependsOn: []\ncrossAggregate:\n  - from: Lot\n    to: Lot\n---\n',
        mtime: '2026-01-01T00:00:00.000Z',
      }],
      adrFiles: [],
      impls: [{
        path: 'src/python/lot.py', stack: 'python', side: 'backend',
        content: `# @specHash ${hashContent(lot)}\n# @test total=2 passed=2\n`,
        specHashAtGen: hashContent(lot),
        declaredCoverage: {
          commands: ['Start', 'Pause', 'Resume', 'Complete', 'CancelCreated', 'CancelInProduction'],
          invariants: ['INV-LOT-01', 'INV-LOT-02'],
        },
        testResult: { total: 2, passed: 2 },
      }],
    };
  };
  test('同一输入两次重建字节级一致', () => {
    const inp = collect();
    const m1 = rebuildIndex({ ...inp, now: () => 'fixed' });
    const m2 = rebuildIndex({ ...inp, now: () => 'fixed' });
    expect(stableStringify(m1)).toBe(stableStringify(m2));
  });
  test('spec 改于 impl 之后 → sync=stale；ui detail 驱动前端泳道', () => {
    const inp = collect();
    const m = rebuildIndex({ ...inp, now: () => 'fixed' });
    expect(m.entities.Lot.impl['backend:python'].completeness).toBe('complete');
    expect(m.entities.Lot.fe.uiDetail.state).toBe('done');
    expect(m.entities.Lot.arch.design.state).toBe('done');
    const changed = { ...inp, specs: [{ ...inp.specs[0], content: inp.specs[0].content + '\n<!-- changed -->\n' }] };
    const m2 = rebuildIndex({ ...changed, now: () => 'fixed' });
    expect(m2.entities.Lot.sync.state).toBe('stale');
  });
});

describe('parseRelations 三类边与确定性', () => {
  test('派生 logical-fk / aggregate-ref / bindsTo 并排序去重', () => {
    const specA = spec({
      name: 'A',
      relations: [{ to: 'B', kind: 'logical-fk', field: 'bId' }, { to: 'B', kind: 'logical-fk', field: 'bId' }],
    });
    const specB = spec({ name: 'B', relations: [{ to: 'A', kind: 'aggregate-ref', field: 'aId' }] });
    const details = {
      d1: { name: 'd1', status: 'final' as const, kind: 'behavior' as const, bindsTo: ['A', 'B'], path: 'details/d1.detail.md' },
    };
    const edges = parseRelations([specB, specA], details, ['A', 'B']);
    expect(edges.filter(e => e.kind === 'logical-fk')).toHaveLength(1);
    expect(edges.some(e => e.kind === 'aggregate-ref')).toBe(true);
    expect(edges.some(e => e.kind === 'bindsTo')).toBe(true);
    const edges2 = parseRelations([specA, specB], details, ['A', 'B']);
    expect(stableStringify(edges)).toBe(stableStringify(edges2));
  });
});

describe('lint 规则层（纯函数）', () => {
  test('R-STATE-01 检出指向不存在状态的转移', () => {
    const s = spec({ transitions: [{ action: 'Begin', from: 'Idle', to: 'Ghost' }] });
    const issues = R_STATE_01.run(ctxWith({ specs: [s] }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('Ghost');
  });
  test('R-REACH-01 检出不可达死状态；死状态之外不误报', () => {
    const s = spec({ states: [{ name: 'Idle' }, { name: 'Run' }, { name: 'Dead' }], transitions: [{ action: 'Go', from: 'Idle', to: 'Run' }] });
    const issues = R_REACH_01.run(ctxWith({ specs: [s] }));
    expect(issues.map(i => i.message).join('|')).toContain('Dead');
    expect(issues.map(i => i.message).join('|')).not.toContain('Run');
  });
  test('R-DUP-01 检出重名状态/转移（完全相同）/属性', () => {
    const s = spec({
      states: [{ name: 'Idle' }, { name: 'Idle' }],
      transitions: [{ action: 'A', from: 'Idle', to: 'Idle' }, { action: 'A', from: 'Idle', to: 'Idle' }],
      attributes: [{ name: 'x' }, { name: 'x' }],
    });
    const issues = R_DUP_01.run(ctxWith({ specs: [s] }));
    expect(issues).toHaveLength(3);
  });
  test('R-INV-01 检出不变式引用不存在字段（warn）', () => {
    const s = spec({ attributes: [{ name: 'a' }], invariants: [{ id: 'INV-X-1', expr: 'a <= ghost' }] });
    const issues = R_INV_01.run(ctxWith({ specs: [s] }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('ghost');
    expect(issues[0].level).toBe('warn');
  });
  test('R-ENUM-01 仅校验枚举字段默认值在枚举内；必填+默认值合法', () => {
    const s = spec({
      attributes: [
        { name: 'a', required: true, default: 'x' },
        { name: 'b', required: true },
        { name: 'c', enum: ['x', 'y'], default: 'z' },
        { name: 'd', enum: ['x', 'y'], default: 'x' },
        { name: 'e', type: 'number', required: true, default: 0 },
      ],
    });
    const issues = R_ENUM_01.run(ctxWith({ specs: [s] }));
    expect(issues).toHaveLength(1);
    expect(issues.map(i => i.target)).toEqual(['X.c']);
  });
  test('R-COV-01 不把 kind=ui 当后端运行语义；R-COV-02 缺 UI detail 报警且 ui:false 豁免', () => {
    const s = spec({ name: 'Lot', ui: true });
    const s2 = spec({ name: 'Api', ui: false });
    const s3 = spec({ name: 'Panel' });
    const blank = (path: string): EntityProgress => ({ spec: { state: 'done', path }, pseudo: { state: 'absent' }, impl: {}, test: { state: 'absent' }, sync: { state: 'absent' }, fe: { uiDetail: { state: 'absent' }, impl: { state: 'absent' }, test: { state: 'absent' } }, arch: { design: { state: 'absent' }, impl: { state: 'absent' }, check: { state: 'absent' } } });
    const m: Manifest = {
      version: 1, updatedAt: '', schemaVersion: 1,
      pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'], stacks: [],
      entities: {
        Lot: blank('specs/Lot.spec.md'), Api: blank('specs/Api.spec.md'), Panel: blank('specs/Panel.spec.md'),
      },
      details: {
        uiOnly: { name: 'uiOnly', status: 'final', kind: 'ui', bindsTo: ['Lot'], path: 'details/uiOnly.detail.md' },
      },
      relations: [],
    };
    const ctx = ctxWith({ specs: [s, s2, s3], manifest: m });
    const cov1 = R_COV_01.run(ctx);
    expect(cov1.filter(i => i.target === 'Lot')).toHaveLength(3);
    const cov2 = R_COV_02.run(ctx);
    expect(cov2.map(i => i.target)).toEqual(['Panel']);
  });
  test('R-ARCH-01 检出 A→B→A 与 A→B→C→A 环，无环不报', () => {
    const make = (mods: any[]) => ctxWith({ manifest: { architecture: { entityContext: {}, modules: mods, crossAggregate: [], adr: [] } } });
    expect(R_ARCH_01.run(make([{ name: 'A', owns: [], dependsOn: ['B'] }, { name: 'B', owns: [], dependsOn: ['A'] }]))).toHaveLength(1);
    const c3 = R_ARCH_01.run(make([{ name: 'A', owns: [], dependsOn: ['B'] }, { name: 'B', owns: [], dependsOn: ['C'] }, { name: 'C', owns: [], dependsOn: ['A'] }]));
    expect(c3).toHaveLength(1);
    expect(R_ARCH_01.run(make([{ name: 'A', owns: [], dependsOn: ['B'] }, { name: 'B', owns: [], dependsOn: [] }]))).toHaveLength(0);
  });
  test('R-ARCH-02 未归属模块 / 依赖不存在模块', () => {
    const ctx = ctxWith({
      manifest: {
        entities: { X: { spec: { state: 'done' } } as any },
        architecture: { entityContext: {}, modules: [{ name: 'A', owns: [], dependsOn: ['Ghost'] }], crossAggregate: [], adr: [] },
      },
    });
    const issues = R_ARCH_02.run(ctx);
    expect(issues.map(i => i.message).join('|')).toContain('未归属');
    expect(issues.map(i => i.message).join('|')).toContain('Ghost');
  });
  test('R-ARCH-03 未声明跨聚合交互；R-ARCH-04 缺事务边界', () => {
    const s = spec({ name: 'Lot', sideEffects: ['Lot->Equipment'] });
    const ctx = ctxWith({
      specs: [s],
      manifest: { architecture: { entityContext: {}, modules: [], crossAggregate: [], adr: [] } },
    });
    expect(R_ARCH_03.run(ctx)).toHaveLength(1);
    const ctx2 = ctxWith({
      specs: [s],
      manifest: { architecture: { entityContext: {}, modules: [], crossAggregate: [{ from: 'Lot', to: 'Equipment' }], adr: [] } },
    });
    expect(R_ARCH_03.run(ctx2)).toHaveLength(0);
    expect(R_ARCH_04.run(ctx2)).toHaveLength(1);
  });
  test('R-SYNC-01 在 spec 变更后报告 stale 且不修改 manifest（纯函数）', () => {
    const ctx = ctxWith({
      manifest: {
        entities: {
          Lot: {
            spec: { state: 'done', path: 'specs/Lot.spec.md' },
            pseudo: { state: 'absent' },
            impl: { 'backend:python': { side: 'backend', stack: 'python', path: 'src/python/lot.py', specHashAtGen: 'old', sync: 'synced', completeness: 'unknown' } },
            test: { state: 'absent' }, sync: { state: 'done' },
            fe: { uiDetail: { state: 'absent' }, impl: { state: 'absent' }, test: { state: 'absent' } },
            arch: { design: { state: 'absent' }, impl: { state: 'absent' }, check: { state: 'absent' } },
          },
        },
      },
    });
    const issues = R_SYNC_01.run(ctx);
    expect(issues[0].ruleId).toBe('R-SYNC-01');
    expect(ctx.manifest.entities.Lot.sync.state).toBe('done');
    expect(ctx.manifest.entities.Lot.impl['backend:python'].sync).toBe('synced');
  });
});

describe('示例项目集成（lint / preflight / 已知矛盾）', () => {
  const tmpRoot = resolve(__dirname, `../.tmp/core-test-${Date.now()}`);
  beforeAll(async () => {
    mkdirSync(resolve(__dirname, '../.tmp'), { recursive: true });
    cpSync(root, tmpRoot, {
      recursive: true,
      filter: src => {
        const s = src.replace(/\\/g, '/');
        return !s.includes('/.steamer/index.db') && !s.includes('/.steamer/sessions.db')
          && !s.includes('/.steamer/manifest') && !s.includes('/.steamer/sandbox')
          && !s.includes('/.steamer/.refresh.lock') && !s.includes('/.steamer/.agent-write.lock');
      },
    });
    await refresh(tmpRoot, { silent: true });
  });
  afterAll(() => {
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  });
  test('确定性规则全部为纯函数，扫出示例缺口与 2 个语义建议', async () => {
    const loaded = buildLintContext(tmpRoot);
    const det1 = await runLintDeterministic(loaded.ctx);
    const det2 = await runLintDeterministic({ ...loaded.ctx, manifest: JSON.parse(JSON.stringify(loaded.manifest)) });
    expect(stableStringify(det1.map(i => [i.ruleId, i.target, i.message]))).toBe(stableStringify(det2.map(i => [i.ruleId, i.target, i.message])));
    const all = await runLint(loaded.ctx);
    expect(all.filter(i => i.level === 'error')).toHaveLength(0);
    const suggestions = all.filter(i => i.level === 'suggestion');
    expect(suggestions.some(i => i.ruleId === 'S-CONTRA-01' && i.message.includes('INV-WO-02'))).toBe(true);
    expect(suggestions.some(i => i.ruleId === 'S-AMBIG-01' && i.message.includes('isFinal'))).toBe(true);
    expect(suggestions.every(i => i.confidence !== undefined && i.confidence > 0)).toBe(true);
    expect(all.some(i => i.ruleId === 'R-COV-01' && i.target === 'Lot' && i.message.includes('transaction-boundary'))).toBe(true);
  });
  test('Lot 重放预检输出后端/前端/架构三组缺口', async () => {
    const loaded = buildLintContext(tmpRoot);
    const issues = await runLintDeterministic(loaded.ctx);
    const pre = computePreflight({ manifest: loaded.manifest, entity: 'Lot', specs: loaded.specs, issues });
    expect(pre.backendGaps.some(g => g.includes('transaction-boundary'))).toBe(true);
    expect(pre.items.some(i => i.group === 'frontend' && i.ok)).toBe(true);
    expect(pre.items.some(i => i.group === 'arch' && i.ok && i.label.includes('无环'))).toBe(true);
    expect(pre.pass).toBe(false);
  });
});
