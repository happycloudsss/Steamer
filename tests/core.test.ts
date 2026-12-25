import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normalize, hashContent, stableStringify, rebuildIndex, decideSync, decideCompleteness, rollupCompleteness,
  parseSpecFile, parseDetailFile, parseYaml, parseRelations, applySpecPatch, renderTransitionsTable,
  parseSchemaModel, parseSchemaConventions, parseLogicalType, computeSchemaModelHash,
  parsePostgresDdl, parseDdlHeader, normalizePhysicalType,
  schemaRelations, toMermaidEr, toDbml, schemaExportContent, buildPostgresMigrationDraft,
  runLint, runLintDeterministic, computePreflight, serializeSpec,
  R_SCHEMA_01, R_SCHEMA_02, R_SCHEMA_03, R_SCHEMA_04, R_SCHEMA_05, R_SCHEMA_06,
  R_DDL_01, R_DDL_02, R_DDL_03, R_DDL_04, R_DDL_05,
  type ParsedSpec, type Manifest, type LintContext, type ParsedDetail, type SourceFile, type EntityProgress,
  type ParsedSchemaModel, type ParsedSchemaConventions, type ParsedDdlFile,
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

function ctxWith(opts: {
  specs?: ParsedSpec[];
  details?: ParsedDetail[];
  manifest?: Partial<Manifest>;
  schemaModels?: ParsedSchemaModel[];
  schemaConventions?: ParsedSchemaConventions;
  ddlFiles?: ParsedDdlFile[];
}): LintContext {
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
    schemaModels: opts.schemaModels ?? [],
    schemaConventions: opts.schemaConventions,
    ddlFiles: opts.ddlFiles ?? [],
    repoRoot: root,
    readFile: (p) => read(p),
    fileExists: (p) => { try { read(p); return true; } catch { return false; } },
    hash: (p) => hashContent(read(p)),
  };
}

function schemaModel(content: string, path = 'schema/X.model.md'): ParsedSchemaModel {
  return parseSchemaModel({ path, content });
}

function schemaConventions(content: string): ParsedSchemaConventions {
  return parseSchemaConventions({ path: 'schema/conventions.md', content });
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

describe('逻辑数据模型（schema/*.model.md）', () => {
  test('parseSchemaModel 解析 Lot：表/列/逻辑类型/FK/索引', () => {
    const lot = parseSchemaModel({ path: 'schema/Lot.model.md', content: read('schema/Lot.model.md') });
    expect(lot.name).toBe('Lot');
    expect(lot.table).toBe('lot');
    expect(lot.schema).toBe('production');
    expect(lot.context).toBe('production');
    expect(lot.mapsTo).toBe('Lot');
    expect(lot.kind).toBe('entity');
    const id = lot.columns.find(c => c.name === 'id')!;
    expect(id.primaryKey).toBe(true);
    expect(id.nullable).toBe(false);
    const workOrder = lot.columns.find(c => c.name === 'work_order_id')!;
    expect(workOrder.ref).toMatchObject({ model: 'WorkOrder', column: 'id' });
    expect(workOrder.refKind).toBe('physical');
    expect(workOrder.onDelete).toBe('restrict');
    const equipment = lot.columns.find(c => c.name === 'equipment_id')!;
    expect(equipment.ref).toMatchObject({ model: 'Equipment', column: 'id' });
    expect(equipment.refKind).toBe('logical');
    const status = lot.columns.find(c => c.name === 'status')!;
    expect(status.baseType).toBe('enum');
    expect(status.enumValues).toEqual(['Created', 'InProduction', 'Paused', 'Completed', 'Cancelled']);
    const planned = lot.columns.find(c => c.name === 'planned_qty')!;
    expect(planned.baseType).toBe('decimal');
    expect(planned.typeArgs).toEqual(['18', '4']);
    expect(planned.defaultValue).toBe('0');
    expect(planned.check).toBe('>= 0');
    expect(lot.indexes.find(i => i.name === 'ix_lot_work_order')).toMatchObject({ columns: ['work_order_id'], unique: false });
  });

  test('parseSchemaModel 解析 OutboxEvent：非实体表与部分索引；parseLogicalType 辅助', () => {
    const outbox = parseSchemaModel({ path: 'schema/OutboxEvent.model.md', content: read('schema/OutboxEvent.model.md') });
    expect(outbox.kind).toBe('infra');
    expect(outbox.mapsTo).toBeUndefined();
    expect(outbox.schema).toBe('infra');
    expect(outbox.indexes.find(i => i.name === 'ix_outbox_event_pending')?.where).toBe("status = 'Pending'");
    expect(outbox.columns.find(c => c.name === 'payload')?.baseType).toBe('json');
    expect(parseLogicalType('string(64)')).toMatchObject({ baseType: 'string', typeArgs: ['64'] });
    expect(parseLogicalType('enum(A, B)')).toMatchObject({ baseType: 'enum', enumValues: ['A', 'B'] });
  });

  test('parseSchemaConventions 解析命名与方言类型映射', () => {
    const conv = parseSchemaConventions({ path: 'schema/conventions.md', content: read('schema/conventions.md') });
    expect(conv.kind).toBe('schema-conventions');
    expect(conv.naming).toBe('snake_case');
    expect(conv.primaryKey).toBe('uuid');
    expect(conv.physicalFkAcrossModules).toBe('forbid');
    expect(conv.enumStrategy).toBe('check');
    expect(conv.dialects.postgresql.version).toBe('16');
    expect(conv.dialects.postgresql.types.json).toBe('jsonb');
    expect(conv.dialects.postgresql.types.timestamp_utc).toBe('timestamptz');
  });

  test('R-SCHEMA-01 检出缺表名/重复列/未知类型/非法参数/未知 key', () => {
    const model = schemaModel(`---
model: Bad
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| id | mystery | false | | | | | | | |
| name | string | false | | | | | | | |
| amount | decimal(4,6) | false | | | | | | | |
| flag | boolean(1) | false | | | | | | | |
| x | enum() | false | | | | | | | |
| y | uuid | false | badkey | | | | | | |
`);
    const issues = R_SCHEMA_01.run(ctxWith({ schemaModels: [model] }));
    const msgs = issues.map(i => `${i.target}:${i.message}`).join('\n');
    expect(msgs).toContain('缺少表名');
    expect(msgs).toContain('重复的列名: id');
    expect(msgs).toContain('未知逻辑类型: mystery');
    expect(msgs).toContain('string 类型需要一个正整数长度');
    expect(msgs).toContain('decimal 参数非法');
    expect(msgs).toContain('boolean 类型不接受参数');
    expect(msgs).toContain('enum 类型必须声明枚举值');
    expect(msgs).toContain('未知 key 标记: badkey');
    expect(issues.every(i => i.level === 'error' && i.ruleId === 'R-SCHEMA-01')).toBe(true);
  });

  test('R-SCHEMA-02 检出缺主键/可空主键/FK 缺 ref/引用不存在/非法 refKind 与 onDelete', () => {
    const target = schemaModel(`---
model: Target
table: target
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
`);
    const bad = schemaModel(`---
model: Bad
table: bad
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | true | pk | | | | | | |
| ghost_id | uuid | false | fk | | Ghost.id | physical | | | |
| target_id | uuid | false | fk | | Target.missing | physical | restrict | | |
| orphan | uuid | false | fk | | | | | | |
| bad_kind | uuid | false | fk | | Target.id | weird | | | |
| bad_del | uuid | false | fk | | Target.id | physical | explode | | |
| ref_kind_only | uuid | false | | | | logical | | | |
`);
    const issues = R_SCHEMA_02.run(ctxWith({ schemaModels: [target, bad] }));
    const msgs = issues.map(i => i.message).join('\n');
    expect(msgs).toContain('主键列不能为 nullable: true');
    expect(msgs).toContain('ref 指向不存在的模型: Ghost');
    expect(msgs).toContain('ref 指向不存在的列: Target.missing');
    expect(msgs).toContain('key=fk 但缺少 ref');
    expect(msgs).toContain('refKind 必须为 physical 或 logical');
    expect(msgs).toContain('非法 onDelete');
    expect(msgs).toContain('refKind 需要配合 ref');
    const noPk = schemaModel(`---
model: NoPk
table: no_pk
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| code | text | false | | | | | | | |
`);
    expect(R_SCHEMA_02.run(ctxWith({ schemaModels: [noPk] })).some(i => i.message.includes('缺少主键列'))).toBe(true);
  });

  test('R-SCHEMA-03 检出索引问题；R-SCHEMA-04 命名 warn', () => {
    const a = schemaModel(`---
model: A
table: ATable
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| CamelCol | text | false | | | | | | | |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_a_ghost | ghost | false | |
| ix_a_empty | | false | |
| | id | false | |
| BadIndex | CamelCol, CamelCol | false | |
`);
    const b = schemaModel(`---
model: B
table: b_table
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_a_ghost | id | false | |
`);
    const ctx = ctxWith({ schemaModels: [a, b] });
    const idxMsgs = R_SCHEMA_03.run(ctx).map(i => i.message).join('\n');
    expect(idxMsgs).toContain('索引引用不存在的列: ghost');
    expect(idxMsgs).toContain('索引缺少 columns');
    expect(idxMsgs).toContain('索引缺少 name');
    expect(idxMsgs).toContain('索引列重复: CamelCol');
    expect(idxMsgs).toContain('同一 schema 下索引名重复');
    const naming = R_SCHEMA_04.run(ctx);
    const namingMsgs = naming.map(i => i.message).join('\n');
    expect(naming.every(i => i.level === 'warn')).toBe(true);
    expect(namingMsgs).toContain('表名应为 snake_case: ATable');
    expect(namingMsgs).toContain('列名应为 snake_case: CamelCol');
    expect(namingMsgs).toContain('索引名应为 snake_case: BadIndex');
  });

  test('R-SCHEMA-05 跨模块物理外键报错、逻辑外键允许、mapsTo 不存在报错', () => {
    const specs = [
      spec({ name: 'Lot', context: 'production' }),
      spec({ name: 'WorkOrder', context: 'production' }),
      spec({ name: 'Equipment', context: 'equipment' }),
    ];
    const lot = schemaModel(`---
model: Lot
table: lot
schema: production
context: production
mapsTo: Lot
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
`);
    const equipment = schemaModel(`---
model: Equipment
table: equipment
schema: equipment
context: equipment
mapsTo: Equipment
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
`);
    const workOrderPhysical = schemaModel(`---
model: WorkOrder
table: work_order
schema: production
context: production
mapsTo: WorkOrder
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| equipment_id | uuid | true | fk | | Equipment.id | physical | | | |
`);
    const physicalIssues = R_SCHEMA_05.run(ctxWith({ specs, schemaModels: [lot, equipment, workOrderPhysical] }));
    expect(physicalIssues.some(i => i.target === 'WorkOrder.equipment_id' && i.message.includes('跨模块物理外键'))).toBe(true);
    const workOrderLogical = schemaModel(workOrderPhysical.raw.replace('| physical |', '| logical |'), 'schema/WorkOrderLogical.model.md');
    const logicalIssues = R_SCHEMA_05.run(ctxWith({ specs, schemaModels: [lot, equipment, workOrderLogical] }));
    expect(logicalIssues.filter(i => i.message.includes('跨模块物理外键'))).toHaveLength(0);
    const ghost = schemaModel(lot.raw.replace('model: Lot', 'model: Ghost').replace('mapsTo: Lot', 'mapsTo: Ghost'), 'schema/Ghost.model.md');
    const ghostIssues = R_SCHEMA_05.run(ctxWith({ specs, schemaModels: [ghost] }));
    expect(ghostIssues.some(i => i.message.includes('mapsTo 指向不存在的实体: Ghost'))).toBe(true);
  });

  test('R-SCHEMA-06 缺 conventions 或缺 dialect 类型映射时告警', () => {
    const model = schemaModel(`---
model: Lot
table: lot
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| payload | json | false | | | | | | | |
`);
    const noConv = R_SCHEMA_06.run(ctxWith({ schemaModels: [model] }));
    expect(noConv).toHaveLength(1);
    expect(noConv[0].level).toBe('warn');
    expect(noConv[0].message).toContain('缺少 schema/conventions.md');
    const conv = schemaConventions(`---
kind: schema-conventions
naming: snake_case
dialects:
  postgresql:
    version: "16"
    types:
      uuid: uuid
---
`);
    const issues = R_SCHEMA_06.run(ctxWith({ schemaModels: [model], schemaConventions: conv }));
    expect(issues.some(i => i.message.includes('缺少逻辑类型映射: json'))).toBe(true);
    expect(issues.some(i => i.message.includes('缺少逻辑类型映射: uuid'))).toBe(false);
  });
});

describe('物理 DDL 派生与校验（PostgreSQL，P1）', () => {
  const modelFiles = ['Equipment', 'Lot', 'OutboxEvent', 'QualityCheck', 'WorkOrder']
    .map(name => parseSchemaModel({ path: `schema/${name}.model.md`, content: read(`schema/${name}.model.md`) }));
  const conv = parseSchemaConventions({ path: 'schema/conventions.md', content: read('schema/conventions.md') });
  const ddlPaths = ['equipment', 'infra', 'production', 'quality'].map(n => `db/ddl/postgresql/${n}.sql`);
  const exampleDdl = ddlPaths.map(p => parsePostgresDdl({ path: p, content: read(p) }));
  const exampleCtx = () => ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: exampleDdl });

  test('parsePostgresDdl 解析表/列/类型/主键/物理外键/CHECK/索引与部分索引', () => {
    const production = parsePostgresDdl({ path: 'db/ddl/postgresql/production.sql', content: read('db/ddl/postgresql/production.sql') });
    expect(production.dialect).toBe('postgresql');
    expect(production.modelHash).toMatch(/^[a-f0-9]{16}$/);
    expect(production.tables.map(t => `${t.schema}.${t.name}`)).toEqual(['production.work_order', 'production.lot']);
    const lot = production.tables.find(t => t.name === 'lot')!;
    expect(lot.primaryKey).toEqual(['id']);
    const workOrderId = lot.columns.find(c => c.name === 'work_order_id')!;
    expect(workOrderId.type).toBe('uuid');
    expect(workOrderId.notNull).toBe(true);
    expect(lot.foreignKeys).toEqual([{
      columns: ['work_order_id'], refSchema: 'production', refTable: 'work_order', refColumns: ['id'], onDelete: 'restrict',
    }]);
    expect(lot.columns.find(c => c.name === 'equipment_id')?.notNull).toBe(false);
    expect(production.indexes.map(i => i.name)).toEqual([
      'ix_work_order_equipment', 'ix_work_order_status', 'ix_lot_work_order', 'ix_lot_equipment', 'ix_lot_status',
    ]);
    const infra = exampleDdl.find(f => f.path.endsWith('infra.sql'))!;
    const pending = infra.indexes.find(i => i.name === 'ix_outbox_event_pending')!;
    expect(pending.where).toBe("status = 'Pending'");
    expect(infra.tables[0].columns.find(c => c.name === 'payload')?.type).toBe('jsonb');
    const equipment = exampleDdl.find(f => f.path.endsWith('equipment.sql'))!;
    const eq = equipment.tables[0];
    expect(eq.columns.find(c => c.name === 'spindle_speed')).toMatchObject({ type: 'numeric(18,4)', notNull: true, defaultValue: '0' });
    expect(eq.checks.some(c => c.includes('spindle_speed >= 0'))).toBe(true);
  });

  test('类型归一化与文件头解析', () => {
    expect(normalizePhysicalType('TIMESTAMP WITH TIME ZONE')).toBe('timestamptz');
    expect(normalizePhysicalType('character varying(64)')).toBe('varchar(64)');
    expect(normalizePhysicalType('decimal(18, 4)')).toBe('numeric(18,4)');
    expect(normalizePhysicalType('int8')).toBe('bigint');
    expect(normalizePhysicalType('bool')).toBe('boolean');
    const header = parseDdlHeader('-- @dialect postgresql\n-- @modelHash abc123\n');
    expect(header).toEqual({ dialect: 'postgresql', modelHash: 'abc123' });
    expect(parseDdlHeader('SELECT 1;')).toEqual({ dialect: undefined, modelHash: undefined });
  });

  test('computeSchemaModelHash：路径无关顺序、内容变化即变；与示例 DDL 的 @modelHash 一致', () => {
    const hash = computeSchemaModelHash(modelFiles, conv);
    expect(hash).toBe(exampleDdl[0].modelHash);
    const reversed = computeSchemaModelHash([...modelFiles].reverse(), conv);
    expect(reversed).toBe(hash);
    const changed = computeSchemaModelHash(
      modelFiles.map(m => (m.name === 'Lot' ? { ...m, raw: m.raw + '\n<!-- changed -->' } : m)),
      conv,
    );
    expect(changed).not.toBe(hash);
  });

  test('示例项目 DDL 与逻辑模型完全一致：R-DDL-* 零告警', () => {
    const ctx = exampleCtx();
    for (const rule of [R_DDL_01, R_DDL_02, R_DDL_03, R_DDL_04, R_DDL_05]) {
      expect(rule.run(ctx)).toEqual([]);
    }
  });

  test('R-DDL-01/02：非 PostgreSQL 目录报错、缺文件头告警、模型变更后 modelHash 过期告警', () => {
    const mysql = parsePostgresDdl({ path: 'db/ddl/mysql/lot.sql', content: 'CREATE TABLE lot (id char(36));' });
    expect(R_DDL_01.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: [mysql] }))[0].message)
      .toContain('仅支持 PostgreSQL DDL');
    const noHeader = parsePostgresDdl({ path: 'db/ddl/postgresql/lot.sql', content: 'CREATE TABLE lot (id uuid);' });
    const headerIssues = R_DDL_01.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: [noHeader] }));
    expect(headerIssues.some(i => i.message.includes('缺少文件头 -- @dialect postgresql'))).toBe(true);
    const badDialect = parsePostgresDdl({ path: 'db/ddl/postgresql/lot.sql', content: '-- @dialect mysql\nCREATE TABLE lot (id uuid);' });
    expect(R_DDL_01.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: [badDialect] })).some(i => i.message.includes('仅支持 postgresql 方言'))).toBe(true);

    const staleModel = modelFiles.map(m => (m.name === 'Lot' ? { ...m, raw: m.raw + '\n<!-- changed -->' } : m));
    const stale = R_DDL_02.run(ctxWith({ schemaModels: staleModel, schemaConventions: conv, ddlFiles: exampleDdl }));
    expect(stale.length).toBeGreaterThan(0);
    expect(stale[0].level).toBe('warn');
    expect(stale[0].message).toContain('逻辑模型已变更');
    const missingHash = R_DDL_02.run(ctxWith({
      schemaModels: modelFiles, schemaConventions: conv,
      ddlFiles: [parsePostgresDdl({ path: 'db/ddl/postgresql/x.sql', content: '-- @dialect postgresql\nCREATE TABLE x (id uuid);' })],
    }));
    expect(missingHash.some(i => i.message.includes('缺少 -- @modelHash'))).toBe(true);
  });

  test('R-DDL-03：表覆盖率双向校验（缺表 / 多余表 / 重复定义）', () => {
    const onlyProduction = exampleDdl.filter(f => f.path.endsWith('production.sql'));
    const missing = R_DDL_03.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: onlyProduction }));
    expect(missing.some(i => i.message.includes('逻辑模型 Equipment 缺少对应的 CREATE TABLE: equipment.equipment'))).toBe(true);
    expect(missing.some(i => i.message.includes('缺少对应的 CREATE TABLE: infra.outbox_event'))).toBe(true);

    const ghost = parsePostgresDdl({
      path: 'db/ddl/postgresql/ghost.sql',
      content: '-- @dialect postgresql\n-- @modelHash abc\nCREATE TABLE public.ghost_table (id uuid PRIMARY KEY);',
    });
    const extra = R_DDL_03.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: [...exampleDdl, ghost] }));
    expect(extra.some(i => i.message.includes('DDL 表 public.ghost_table 未在逻辑模型'))).toBe(true);

    const dup = parsePostgresDdl({
      path: 'db/ddl/postgresql/dup.sql',
      content: '-- @dialect postgresql\nCREATE TABLE quality.quality_check (id uuid PRIMARY KEY);',
    });
    const dupIssues = R_DDL_03.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: [...exampleDdl, dup] }));
    expect(dupIssues.some(i => i.message.includes('DDL 重复定义表: quality.quality_check'))).toBe(true);
  });

  test('R-DDL-04：列/类型/可空/主键/物理与逻辑外键/CHECK 校验', () => {
    const badDdl = `-- @dialect postgresql
-- @modelHash ${computeSchemaModelHash(modelFiles, conv)}
CREATE SCHEMA IF NOT EXISTS production;
CREATE TABLE production.work_order (
  id uuid NOT NULL,
  equipment_id uuid NOT NULL,
  planned_qty numeric(18,2) NOT NULL DEFAULT 0,
  completed_qty numeric(18,4),
  status text NOT NULL DEFAULT 'Draft',
  ghost_col text NOT NULL,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamp NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_work_order PRIMARY KEY (id),
  CONSTRAINT chk_work_order_status CHECK (status IN ('Draft', 'Running')),
  CONSTRAINT chk_work_order_completed_qty CHECK (completed_qty <= planned_qty)
);
CREATE TABLE production.lot (
  id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  equipment_id uuid NOT NULL,
  planned_qty numeric(18,4) NOT NULL DEFAULT 0,
  qty numeric(18,4) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Created',
  route_step integer NOT NULL DEFAULT 0,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_lot PRIMARY KEY (id),
  CONSTRAINT fk_lot_work_order FOREIGN KEY (work_order_id) REFERENCES production.work_order (id) ON DELETE CASCADE,
  CONSTRAINT fk_lot_equipment FOREIGN KEY (equipment_id) REFERENCES equipment.equipment (id),
  CONSTRAINT chk_lot_status CHECK (status IN ('Created', 'InProduction', 'Paused', 'Completed', 'Cancelled')),
  CONSTRAINT chk_lot_planned_qty CHECK (planned_qty >= 0),
  CONSTRAINT chk_lot_route_step CHECK (route_step >= 0),
  CONSTRAINT chk_lot_lock_version CHECK (lock_version >= 0)
);`;
    const files = [...exampleDdl.filter(f => !f.path.endsWith('production.sql')), parsePostgresDdl({ path: 'db/ddl/postgresql/production.sql', content: badDdl })];
    const issues = R_DDL_04.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: files }));
    const msgs = issues.map(i => `${i.level}:${i.message}`).join('\n');
    expect(msgs).toContain('DDL 存在逻辑模型未声明的列: ghost_col');
    expect(msgs).toContain('列物理类型不匹配: 期望 numeric(18,4)');
    expect(msgs).toContain('列物理类型不匹配: 期望 timestamptz');
    expect(msgs).toContain('列应为 NOT NULL');
    expect(msgs).toContain('物理外键 ON DELETE 不匹配: 期望 restrict，实际 cascade');
    expect(msgs).toContain('逻辑引用不得生成物理外键: equipment_id → Equipment.id');
    expect(msgs).toContain('枚举列缺少包含全部枚举值的 CHECK 约束');
    expect(msgs).toContain('缺少 CHECK 约束（逻辑模型: qty >= 0 AND qty <= planned_qty）');
    expect(msgs).toContain('列在 DDL 中为 NOT NULL，但逻辑模型声明 nullable=true');
    // 主键缺失
    const noPk = parsePostgresDdl({
      path: 'db/ddl/postgresql/quality.sql',
      content: read('db/ddl/postgresql/quality.sql').replace('CONSTRAINT pk_quality_check PRIMARY KEY (id),', ''),
    });
    const pkFiles = [...exampleDdl.filter(f => !f.path.endsWith('quality.sql')), noPk];
    const pkIssues = R_DDL_04.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: pkFiles }));
    expect(pkIssues.some(i => i.message.includes('主键不一致: 期望 (id)，实际 (未声明)'))).toBe(true);
  });

  test('R-DDL-05：索引缺失/列/唯一性/部分谓词/未声明索引校验', () => {
    const badIndexes = `-- @dialect postgresql
-- @modelHash ${computeSchemaModelHash(modelFiles, conv)}
CREATE SCHEMA IF NOT EXISTS quality;
CREATE TABLE quality.quality_check (
  id uuid NOT NULL,
  lot_id uuid NOT NULL,
  result text NOT NULL DEFAULT 'Pending',
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_quality_check PRIMARY KEY (id)
);
CREATE INDEX ix_quality_check_result ON quality.quality_check (result, lot_id);
CREATE INDEX ix_quality_check_extra ON quality.quality_check (id);`;
    const files = [...exampleDdl.filter(f => !f.path.endsWith('quality.sql')), parsePostgresDdl({ path: 'db/ddl/postgresql/quality.sql', content: badIndexes })];
    const issues = R_DDL_05.run(ctxWith({ schemaModels: modelFiles, schemaConventions: conv, ddlFiles: files }));
    const msgs = issues.map(i => `${i.level}:${i.message}`).join('\n');
    expect(msgs).toContain('缺少索引: ix_quality_check_lot');
    expect(msgs).toContain('索引列不匹配: 期望 (result)，实际 (result, lot_id)');
    expect(msgs).toContain('warn:DDL 索引未在逻辑模型中声明: ix_quality_check_extra');

    // 唯一/部分索引
    const partialBad = read('db/ddl/postgresql/infra.sql')
      .replace('CREATE INDEX ix_outbox_event_pending ON infra.outbox_event (created_at_utc) WHERE status = \'Pending\';',
        'CREATE UNIQUE INDEX ix_outbox_event_pending ON infra.outbox_event (created_at_utc) WHERE status = \'Failed\';');
    const infraBad = parsePostgresDdl({ path: 'db/ddl/postgresql/infra.sql', content: partialBad });
    const partialIssues = R_DDL_05.run(ctxWith({
      schemaModels: modelFiles, schemaConventions: conv,
      ddlFiles: [...exampleDdl.filter(f => !f.path.endsWith('infra.sql')), infraBad],
    }));
    expect(partialIssues.some(i => i.message.includes('索引唯一性不匹配: 期望 unique=false，实际 unique=true'))).toBe(true);
    expect(partialIssues.some(i => i.message.includes('部分索引谓词不匹配'))).toBe(true);
  });

  test('ER 关系派生与 Mermaid / DBML 导出（P2）', () => {
    const relations = schemaRelations(modelFiles);
    expect(relations.find(r => r.from === 'Lot' && r.to === 'WorkOrder')).toMatchObject({
      column: 'work_order_id', refColumn: 'id', refKind: 'physical', onDelete: 'restrict',
      fromTable: 'production.lot', toTable: 'production.work_order',
    });
    expect(relations.find(r => r.from === 'Lot' && r.to === 'Equipment')?.refKind).toBe('logical');
    expect(relations.find(r => r.from === 'QualityCheck' && r.to === 'Lot')?.refKind).toBe('logical');

    const mermaid = toMermaidEr(modelFiles);
    expect(mermaid.startsWith('erDiagram')).toBe(true);
    expect(mermaid).toContain('production_lot {');
    expect(mermaid).toContain('uuid id PK');
    expect(mermaid).toContain('uuid work_order_id FK "所属工单"');
    expect(mermaid).toContain('production_lot }o--|| production_work_order : "work_order_id"');
    expect(mermaid).toContain('production_lot }o..|| equipment_equipment : "equipment_id (logical)"');

    const dbml = toDbml(modelFiles);
    expect(dbml).toContain('Table production.lot {');
    expect(dbml).toContain('id uuid [pk, note: \'批次主键\']');
    expect(dbml).toContain("status text [not null, default: 'Created', note: 'enum: Created, InProduction, Paused, Completed, Cancelled | 批次状态']");
    expect(dbml).toContain('(status, created_at_utc) [name: \'ix_outbox_event_status_created\']');
    expect(dbml).toContain('created_at_utc [name: \'ix_outbox_event_pending\', note: \'where status = \\\'Pending\\\'\']');
    expect(dbml).toContain('Ref: production.lot.work_order_id > production.work_order.id [delete: restrict]');
    expect(dbml).toContain("Ref: production.lot.equipment_id > equipment.equipment.id [note: 'logical reference']");

    const exp = schemaExportContent('mermaid', modelFiles, conv);
    expect(exp.filename).toBe('schema-er.mmd');
    expect(schemaExportContent('dbml', modelFiles).filename).toBe('schema.dbml');
  });

  test('P3 schema diff：逻辑模型与 DDL 一致时无增量变更', () => {
    const draft = buildPostgresMigrationDraft(modelFiles, conv, exampleDdl);
    expect(draft.dialect).toBe('postgresql');
    expect(draft.modelHash).toBe(computeSchemaModelHash(modelFiles, conv));
    expect(draft.hasChanges).toBe(false);
    expect(draft.additive).toEqual([]);
    expect(draft.manualNotes).toEqual([]);
    expect(draft.sql).toContain('-- @dialect postgresql');
    expect(draft.sql).toContain(`-- @modelHash ${draft.modelHash}`);
    expect(draft.sql).toContain('无增量 DDL 变更');
  });

  test('P3 schema diff：DDL 表级 UNIQUE 约束按已存在唯一索引识别', () => {
    const widget = schemaModel(`---
model: Widget
table: widget
schema: demo
context: demo
kind: infra
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| code | text | false | | | | | | | |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ux_widget_code | code | true | |
`, 'schema/Widget.model.md');
    const ddl = [parsePostgresDdl({
      path: 'db/ddl/postgresql/demo.sql',
      content: 'CREATE TABLE demo.widget (\n  id uuid NOT NULL PRIMARY KEY,\n  code text NOT NULL,\n  CONSTRAINT ux_widget_code UNIQUE (code)\n);\n',
    })];
    const draft = buildPostgresMigrationDraft([widget], undefined, ddl);
    expect(draft.hasChanges).toBe(false);
    expect(draft.manualNotes).toEqual([]);
  });

  test('P3 schema diff：仅生成增量变更；破坏性变更进入 manualNotes 且不出 DROP/ALTER TYPE', () => {
    const alertModel = schemaModel(`---
model: Alert
table: alert
schema: production
context: production
kind: infra
---

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | |
| lot_id | uuid | false | fk | | Lot.id | physical | cascade | | |
| message | text | false | | | | | | | |
| lock_version | bigint | false | | 0 | | | | | |
| created_at_utc | timestamp_utc | false | | | | | | | |
| updated_at_utc | timestamp_utc | false | | | | | | | |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_alert_lot | lot_id | false | |
`, 'schema/Alert.model.md');
    const models2 = [...modelFiles, alertModel];
    const ddl2 = exampleDdl.map(f => {
      if (f.path.endsWith('production.sql')) {
        let content = f.raw;
        content = content.replace('CREATE INDEX ix_lot_status ON production.lot (status);\n', '');
        content = content.replace('  CONSTRAINT fk_lot_work_order FOREIGN KEY (work_order_id) REFERENCES production.work_order (id) ON DELETE RESTRICT,\n', '');
        return parsePostgresDdl({ path: f.path, content });
      }
      if (f.path.endsWith('quality.sql')) {
        return parsePostgresDdl({ path: f.path, content: f.raw.replace('  result text NOT NULL DEFAULT \'Pending\',', '  result text NOT NULL DEFAULT \'Pending\',\n  legacy_col text,') });
      }
      if (f.path.endsWith('equipment.sql')) {
        return parsePostgresDdl({ path: f.path, content: f.raw.replace('spindle_speed numeric(18,4)', 'spindle_speed numeric(18,2)') });
      }
      return f;
    });
    const draft = buildPostgresMigrationDraft(models2, conv, ddl2);
    expect(draft.hasChanges).toBe(true);
    const sql = draft.sql;
    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS production;');
    expect(sql).toContain('CREATE TABLE production.alert (');
    expect(sql).toContain('CONSTRAINT fk_alert_lot_id FOREIGN KEY (lot_id) REFERENCES production.lot (id) ON DELETE CASCADE');
    expect(sql).toContain('CREATE INDEX ix_alert_lot ON production.alert (lot_id);');
    expect(sql).toContain('CREATE INDEX ix_lot_status ON production.lot (status);');
    expect(sql).toContain('ALTER TABLE production.lot ADD CONSTRAINT fk_lot_work_order_id FOREIGN KEY (work_order_id) REFERENCES production.work_order (id) ON DELETE RESTRICT;');
    // 破坏性/人工项只进 manualNotes
    expect(draft.manualNotes.some(n => n.includes('DDL 列 quality.quality_check.legacy_col 未在逻辑模型中声明'))).toBe(true);
    expect(draft.manualNotes.some(n => n.includes('列类型需人工迁移：equipment.equipment.spindle_speed'))).toBe(true);
    const sqlBody = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
    expect(sqlBody).not.toMatch(/\bDROP\b/i);
    expect(sqlBody).not.toMatch(/ALTER\s+COLUMN\s+\S+\s+TYPE/i);
    expect(draft.additive.every(c => c.action !== 'manual' && c.additive)).toBe(true);
  });

  test('P3 schema diff：无默认值的 NOT NULL 新列不直接加 NOT NULL，转入人工回填提示', () => {
    const modelWithNewCol = modelFiles.map(m => {
      if (m.name !== 'WorkOrder') return m;
      return schemaModel(m.raw.replace('| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |',
        '| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |\n| rework_reason | text | false | | | | | | | 返工原因 |'), m.path);
    });
    // 模型新增列而 DDL 未包含时：ADD COLUMN 不带 NOT NULL，并生成回填后 SET NOT NULL 的人工提示
    const draft = buildPostgresMigrationDraft(modelWithNewCol, conv, exampleDdl);
    const addCol = draft.additive.find(c => c.action === 'add_column' && c.target === 'rework_reason');
    expect(addCol?.sql).toBe('ALTER TABLE production.work_order ADD COLUMN rework_reason text;');
    expect(draft.manualNotes.some(n => n.includes('回填后执行 ALTER TABLE production.work_order ALTER COLUMN rework_reason SET NOT NULL'))).toBe(true);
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
    expect(all.some(i => i.ruleId.startsWith('R-SCHEMA-'))).toBe(false);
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
