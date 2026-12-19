import { describe, expect, test } from 'vitest';
import {
  hashContent, stableStringify, rebuildIndex, rebuildIndexData, parseSpecFile, parseDetailFile, parseRelations,
  applySpecPatch, renderTransitionsTable, serializeSpec, renderMarkdown, computePreflight,
  entityNameOf, parseEnumCell, matchEntity, sectionTitleMatches, SECTION_ALIASES,
  DETERMINISTIC_RULES, R_DUP_02, R_LINK_02, R_PARSE_01,
  type ParsedSpec, type ParsedDetail, type Manifest, type LintContext, type EntityProgress,
  type DetailRecord, type ImplSource, type RefreshInput, type SourceFile,
} from '@steamer/core';
import {
  R_DUP_01, R_ENUM_01, R_INV_01, R_SYNC_01,
} from '../packages/core/src/lint/rules.ts';

function makeSpec(partial: Partial<ParsedSpec>): ParsedSpec {
  return {
    name: 'X', path: 'specs/X.spec.md', states: [{ name: 'Idle' }], initial: 'Idle',
    transitions: [], attributes: [], invariants: [], relations: [], sideEffects: [], raw: '',
    ...partial,
  };
}

function makeDetail(partial: Partial<ParsedDetail>): ParsedDetail {
  return {
    name: 'd', path: 'details/d.detail.md', kind: 'behavior', status: 'final',
    bindsTo: [], body: '', raw: '',
    ...partial,
  };
}

function makeManifest(partial: Partial<Manifest> = {}): Manifest {
  return {
    version: 1, updatedAt: '', schemaVersion: 1,
    pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'], stacks: [],
    entities: {}, details: {}, relations: [],
    ...partial,
  };
}

function blankEntity(path = 'specs/X.spec.md'): EntityProgress {
  return {
    spec: { state: 'done', path }, pseudo: { state: 'absent' }, impl: {},
    test: { state: 'absent' }, sync: { state: 'absent' },
    fe: { uiDetail: { state: 'absent' }, impl: { state: 'absent' }, test: { state: 'absent' } },
    arch: { design: { state: 'absent' }, impl: { state: 'absent' }, check: { state: 'absent' } },
  };
}

function makeCtx(opts: {
  specs?: ParsedSpec[];
  details?: ParsedDetail[];
  manifest?: Partial<Manifest>;
  hash?: (p: string) => string;
}): LintContext {
  return {
    manifest: makeManifest(opts.manifest),
    specs: opts.specs ?? [],
    details: opts.details ?? [],
    repoRoot: '',
    readFile: () => '',
    fileExists: () => false,
    hash: opts.hash ?? (() => 'h'),
  };
}

describe('parse.ts 评审修复', () => {
  test('C2 章节精确匹配：状态转移图不会被当作 Transitions；支持编号/强调/大小写', () => {
    const raw = [
      '---', 'name: Order', 'initial: New', '---', '', '# Order', '',
      '## 状态转移图', '', '```mermaid', 'stateDiagram-v2', '  New --> Paid', '```', '',
      '## Transitions', '', '| action | from | to |', '|---|---|---|', '| Pay | New | Paid |', '',
      '## States', '', '- New (initial)', '- Paid', '',
    ].join('\n');
    const s = parseSpecFile({ path: 'specs/Order.spec.md', content: raw });
    expect(s.transitions.map(t => t.action)).toEqual(['Pay']);
    expect(s.transitions[0]).toMatchObject({ from: 'New', to: 'Paid' });

    const aliased = [
      '---', 'name: Alias', '---', '', '# Alias', '',
      '## 2. **Attributes**', '', '| name | type |', '|---|---|', '| id | string |', '',
      '## 1. 状态', '', '- Draft (initial)', '',
      '## 3. 状态转移', '', '- Go: Draft -> Done', '',
    ].join('\n');
    const a = parseSpecFile({ path: 'specs/Alias.spec.md', content: aliased });
    expect(a.attributes.map(x => x.name)).toEqual(['id']);
    expect(a.states.map(x => x.name)).toEqual(['Draft']);
    expect(a.transitions.map(x => `${x.action}:${x.from}->${x.to}`)).toEqual(['Go:Draft->Done']);
  });

  test('C3 enum 单元格解析：方括号/逗号/中文逗号/竖线、trim、去空、去重', () => {
    expect(parseEnumCell('[Created, Done]')).toEqual(['Created', 'Done']);
    expect(parseEnumCell('Created | Done')).toEqual(['Created', 'Done']);
    expect(parseEnumCell('Created, Done')).toEqual(['Created', 'Done']);
    expect(parseEnumCell('Created，Done')).toEqual(['Created', 'Done']);
    expect(parseEnumCell('[Created, Done, Created, ]')).toEqual(['Created', 'Done']);
    expect(parseEnumCell('[]')).toBeUndefined();
    const raw = [
      '---', 'name: E', '---', '', '# E', '',
      '## Attributes', '',
      '| name | type | required | enum | default | ref |',
      '|---|---|---|---|---|---|',
      '| a | enum | false | [Created, Done] | | |',
      '| b | enum | false | Created, Done | | |',
      '| c | enum | false | Created \\| Done | | |',
      '| d | enum | false | Created，Done，Created | | |',
      '',
    ].join('\n');
    const s = parseSpecFile({ path: 'specs/E.spec.md', content: raw });
    expect(s.attributes.map(a => a.enum)).toEqual([
      ['Created', 'Done'], ['Created', 'Done'], ['Created', 'Done'], ['Created', 'Done'],
    ]);
  });

  test('C4/N8 转移去重键为 from+action+to：保留冲突转移，仅去重完全相同行', () => {
    const tableRaw = [
      '---', 'name: T', '---', '', '# T', '',
      '## Transitions', '',
      '| action | from | to |',
      '|---|---|---|',
      '| Cancel | Created | Closed |',
      '| Cancel | Running | Closed |',
      '| Cancel | Created | Closed |',
      '| Cancel | Created | Cancelled |',
      '',
    ].join('\n');
    expect(parseSpecFile({ path: 'specs/T.spec.md', content: tableRaw }).transitions)
      .toEqual([
        { action: 'Cancel', from: 'Created', to: 'Closed', guard: undefined, raises: undefined, sideEffects: undefined },
        { action: 'Cancel', from: 'Running', to: 'Closed', guard: undefined, raises: undefined, sideEffects: undefined },
        { action: 'Cancel', from: 'Created', to: 'Cancelled', guard: undefined, raises: undefined, sideEffects: undefined },
      ]);

    const listRaw = [
      '---', 'name: T', '---', '', '# T', '',
      '## Transitions', '',
      '- cancel: Created -> Closed',
      '- cancel: Running -> Closed',
      '- cancel: Created -> Closed',
      '- cancel: Created -> Cancelled',
      '',
    ].join('\n');
    const listSpec = parseSpecFile({ path: 'specs/T.spec.md', content: listRaw });
    expect(listSpec.transitions.map(t => `${t.action}:${t.from}->${t.to}`))
      .toEqual(['cancel:Created->Closed', 'cancel:Running->Closed', 'cancel:Created->Cancelled']);

    const fmRaw = [
      '---', 'name: T', 'transitions:',
      '  - { action: cancel, from: Created, to: Closed }',
      '  - { action: cancel, from: Running, to: Closed }',
      '  - { action: cancel, from: Created, to: Closed }',
      '  - { action: cancel, from: Created, to: Cancelled }',
      '---', '', '# T', '',
    ].join('\n');
    const fmSpec = parseSpecFile({ path: 'specs/T.spec.md', content: fmRaw });
    expect(fmSpec.transitions.map(t => `${t.action}:${t.from}->${t.to}`))
      .toEqual(['cancel:Created->Closed', 'cancel:Running->Closed', 'cancel:Created->Cancelled']);
  });

  test('C8 entityNameOf 支持 snake_case/kebab-case 并保留 CamelCase', () => {
    expect(entityNameOf('specs/work_order.spec.md')).toBe('WorkOrder');
    expect(entityNameOf('specs/work-order.spec.md')).toBe('WorkOrder');
    expect(entityNameOf('specs/WorkOrder.spec.md')).toBe('WorkOrder');
    expect(entityNameOf('specs/parking_slot.spec.md')).toBe('ParkingSlot');
    expect(entityNameOf('specs/lot-state.md')).toBe('Lot');
  });

  test('G1 parseDetailFile 标题优先取 frontmatter title', () => {
    const withTitle = parseDetailFile({
      path: 'details/x.detail.md',
      content: '---\nname: x\ntitle: FM 标题\nkind: behavior\nstatus: draft\n---\n\n# 正文标题\n\n正文',
    });
    expect(withTitle.title).toBe('FM 标题');
    const noTitle = parseDetailFile({
      path: 'details/y.detail.md',
      content: '---\nname: y\nkind: behavior\nstatus: draft\n---\n\n# 正文标题\n\n正文',
    });
    expect(noTitle.title).toBe('正文标题');
  });
});

describe('serialize.ts 评审修复', () => {
  const raw = [
    '---', 'name: Order', 'owner: "@alice"', 'initial: Created', '---', '',
    '# Order', '',
    '<!-- keep-attrs-comment -->',
    '',
    '## Attributes', '',
    '| name | type | required | enum | default | ref | ref-kind | description |',
    '|---|---|---|---|---|---|---|---|',
    '| id | string | false |  |  |  |  | 主键 |',
    '| status | enum | false | [Created, Done] | Created |  |  | 状态说明 |',
    '| customerId | string | false |  |  | Customer | logical-fk | 客户 |',
    '',
    '## States', '',
    '- Created (initial) -- 草稿，可编辑',
    '- Done (final) -- 已完成',
    '',
    '## Transitions', '',
    '| action | from | to | guard | raises | side-effects |',
    '|---|---|---|---|---|---|',
    '| Pay | Created | Done | amount > 0 | [Paid] | notify |',
    '| Cancel | Created | Done |  |  | audit |',
    '',
    '## Notes', '',
    '保留我的备注', '',
  ].join('\n');

  test('C1 写回保留额外列/单元格、side-effects 与状态行说明', () => {
    const spec = parseSpecFile({ path: 'specs/Order.spec.md', content: raw });
    expect(spec.attributes.find(a => a.name === 'customerId')?.refKind).toBe('logical-fk');
    expect(spec.transitions.find(t => t.action === 'Pay')?.sideEffects).toBe('notify');
    const next = applySpecPatch(raw, {
      attributes: [...spec.attributes, { name: 'note', type: 'string', required: false }],
      transitions: [...spec.transitions, { action: 'Refund', from: 'Done', to: 'Created', sideEffects: 'refund' }],
      states: [...spec.states, { name: 'Archived', kind: 'final' }],
    });
    expect(next).toContain('| name | type | required | enum | default | ref | ref-kind | description |');
    expect(next).toContain('主键');
    expect(next).toContain('状态说明');
    expect(next).toContain('logical-fk');
    expect(next).toContain('客户');
    expect(next).toContain('<!-- keep-attrs-comment -->');
    expect(next).toContain('notify');
    expect(next).toContain('audit');
    expect(next).toContain('side-effects');
    expect(next).toContain('refund');
    expect(next).toContain('保留我的备注');
    expect(next).toContain('- Created (initial) -- 草稿，可编辑');
    expect(next).toContain('- Done (final) -- 已完成');
    expect(next).toContain('- Archived (final)');
    const reparsed = parseSpecFile({ path: 'specs/Order.spec.md', content: next });
    expect(reparsed.attributes.map(a => a.name)).toEqual(['id', 'status', 'customerId', 'note']);
    expect(reparsed.attributes.find(a => a.name === 'customerId')?.refKind).toBe('logical-fk');
    expect(reparsed.transitions.find(t => t.action === 'Pay')?.sideEffects).toBe('notify');
    expect(reparsed.transitions.find(t => t.action === 'Cancel')?.sideEffects).toBe('audit');
    expect(reparsed.transitions.find(t => t.action === 'Refund')?.sideEffects).toBe('refund');
    expect(reparsed.states.find(s => s.name === 'Archived')?.kind).toBe('final');
    expect(renderTransitionsTable(reparsed.transitions)).toContain('Refund');
  });

  test('C2 精确章节替换：状态转移图保留，仅替换真正 Transitions；缺章节时追加', () => {
    const rawExact = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 状态转移图', '', '```mermaid', 'stateDiagram-v2', '  A --> B', '```', '',
      '## Transitions', '', '| action | from | to |', '|---|---|---|', '| Old | A | B |', '',
    ].join('\n');
    const out = applySpecPatch(rawExact, { transitions: [{ action: 'New', from: 'A', to: 'B' }] });
    expect(out).toContain('## 状态转移图');
    expect(out).toContain('stateDiagram-v2');
    expect(out).toContain('| New | A | B |');
    expect(out).not.toContain('| Old |');
    expect((out.match(/^## Transitions$/gm) ?? []).length).toBe(1);

    const rawMissing = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## Attributes', '', '| name | type | required | enum | default | ref |',
      '|---|---|---|---|---|---|', '| id | string | false |  |  |  |', '',
    ].join('\n');
    const appended = applySpecPatch(rawMissing, { transitions: [{ action: 'Pay', from: 'New', to: 'Paid' }] });
    expect(appended).toContain('## Attributes');
    expect(appended).toContain('## Transitions');
    expect(appended).toContain('| action | from | to | guard | raises |');
    expect(appended).toContain('| Pay | New | Paid |');
  });

  test('C5 保留 CRLF 与 BOM；LF 输入保持 LF', () => {
    const lines = [
      '\uFEFF---', 'name: Order', '---', '', '# Order', '',
      '## Attributes', '', '| name | type | required | enum | default | ref |',
      '|---|---|---|---|---|---|', '| id | string | false |  |  |  |', '',
    ];
    const crlf = lines.join('\r\n');
    const out = applySpecPatch(crlf, { attributes: [{ name: 'id', type: 'string', required: false }, { name: 'name', type: 'string', required: false }] });
    expect(out.startsWith('\uFEFF')).toBe(true);
    expect(out).toContain('\r\n');
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(out).toContain('| name | string | false |');

    const lf = lines.join('\n').replace('\uFEFF', '');
    const outLf = applySpecPatch(lf, { attributes: [{ name: 'id', type: 'string', required: false }] });
    expect(outLf.startsWith('\uFEFF')).toBe(false);
    expect(outLf).not.toContain('\r');
    expect(outLf).toContain('| id | string | false |');
  });

  test('serializeSpec 往返仍无损', () => {
    const spec = parseSpecFile({ path: 'specs/Order.spec.md', content: raw });
    const round = parseSpecFile({ path: 'specs/Order.spec.md', content: serializeSpec(spec) });
    expect(round.attributes.map(a => a.name)).toEqual(spec.attributes.map(a => a.name));
    expect(round.transitions.map(t => t.action)).toEqual(spec.transitions.map(t => t.action));
    expect(round.states.map(s => s.name)).toEqual(spec.states.map(s => s.name));
  });
});

describe('lint 规则评审修复', () => {
  test('F1/N6 R-ENUM-01：只校验枚举字段默认值在枚举内；必填+默认值合法', () => {
    const s = makeSpec({
      name: 'X',
      attributes: [
        { name: 'id', required: true },
        { name: 'reqDefault', type: 'number', required: true, default: 0 },
        { name: 'reqStrDefault', required: true, default: 'v' },
        { name: 'nonEnumDefault', type: 'string', default: 'anything' },
        { name: 'status', type: 'enum', required: true, enum: ['Draft', 'Done'], default: 'Draft' },
        { name: 'badEnum', enum: ['A', 'B'], default: 'C' },
        { name: 'okEnum', enum: ['A', 'B'], default: 'A' },
      ],
    });
    const issues = R_ENUM_01.run(makeCtx({ specs: [s] }));
    expect(issues.map(i => i.target)).toEqual(['X.badEnum']);
  });

  test('F2 R-INV-01：去字符串/数字字面量，点路径取根，未知字段 warn', () => {
    const s = makeSpec({
      name: 'Order',
      attributes: [{ name: 'status' }, { name: 'items' }, { name: 'total' }],
      invariants: [
        { id: 'I1', expr: 'status != "Draft"' },
        { id: 'I2', expr: "status != 'Draft'" },
        { id: 'I3', expr: 'sum(items.price) <= total' },
        { id: 'I4', expr: 'total >= 1e3' },
        { id: 'I5', expr: 'total > 0 && unknownField >= 1' },
        { id: 'I6', expr: 'missingRoot.child == 1' },
      ],
    });
    const issues = R_INV_01.run(makeCtx({ specs: [s] }));
    expect(issues.map(i => i.message).join('|')).not.toContain('Draft');
    expect(issues.map(i => i.message).join('|')).not.toContain('price');
    expect(issues).toHaveLength(2);
    expect(issues.every(i => i.level === 'warn')).toBe(true);
    expect(issues.map(i => i.message).join('|')).toContain('unknownField');
    expect(issues.map(i => i.message).join('|')).toContain('missingRoot');
  });

  test('C4/N8 R-DUP-01：同 from+action 不同 to 报冲突转移；完全相同报重复行', () => {
    const conflict = makeSpec({
      name: 'Order',
      transitions: [
        { action: 'Cancel', from: 'Created', to: 'Closed' },
        { action: 'Cancel', from: 'Running', to: 'Closed' },
        { action: 'Cancel', from: 'Created', to: 'Cancelled' },
      ],
    });
    const conflictIssues = R_DUP_01.run(makeCtx({ specs: [conflict] }));
    expect(conflictIssues).toHaveLength(1);
    expect(conflictIssues[0].message).toBe('冲突转移: Cancel（Created → Closed / Cancelled）');

    const exact = makeSpec({
      name: 'Order',
      transitions: [
        { action: 'Go', from: 'Created', to: 'Done' },
        { action: 'Go', from: 'Created', to: 'Done' },
      ],
    });
    const dupIssues = R_DUP_01.run(makeCtx({ specs: [exact] }));
    expect(dupIssues).toHaveLength(1);
    expect(dupIssues[0].message).toContain('重名转移: Go');
  });

  test('F6 R-SYNC-01 纯函数：只报告不修改 manifest', () => {
    const manifest = makeManifest({
      entities: {
        Lot: {
          ...blankEntity('specs/Lot.spec.md'),
          impl: { 'backend:python': { side: 'backend', stack: 'python', path: 'src/python/lot.py', specHashAtGen: 'old', sync: 'synced', completeness: 'unknown' } },
          sync: { state: 'done' },
        },
      },
    });
    const ctx = makeCtx({ manifest, hash: () => 'new' });
    const before = stableStringify(ctx.manifest);
    const issues = R_SYNC_01.run(ctx);
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe('R-SYNC-01');
    expect(stableStringify(ctx.manifest)).toBe(before);
    expect(ctx.manifest.entities.Lot.sync.state).toBe('done');
    expect(ctx.manifest.entities.Lot.impl['backend:python'].sync).toBe('synced');
  });

  test('R-DUP-02 重名实体/detail（确定性 error）且已注册', () => {
    expect(DETERMINISTIC_RULES.some(r => r.id === 'R-DUP-02')).toBe(true);
    expect(R_DUP_02.id).toBe('R-DUP-02');
    const s1 = makeSpec({ name: 'Order', path: 'specs/Order.spec.md' });
    const s2 = makeSpec({ name: 'Order', path: 'specs/order-copy.spec.md' });
    const d1 = makeDetail({ name: 'same', path: 'details/a.detail.md' });
    const d2 = makeDetail({ name: 'same', path: 'details/b.detail.md' });
    const issues1 = R_DUP_02.run(makeCtx({ specs: [s2, s1], details: [d2, d1] }));
    const issues2 = R_DUP_02.run(makeCtx({ specs: [s1, s2], details: [d1, d2] }));
    expect(issues1).toHaveLength(2);
    expect(issues1.every(i => i.level === 'error')).toBe(true);
    expect(issues1.map(i => i.message).join('|')).toContain('Order');
    expect(issues1.map(i => i.message).join('|')).toContain('same');
    expect(stableStringify(issues1)).toBe(stableStringify(issues2));
  });

  test('R-LINK-02 关系/detail bindsTo 指向不存在实体（大小写提示）且已注册', () => {
    expect(DETERMINISTIC_RULES.some(r => r.id === 'R-LINK-02')).toBe(true);
    expect(R_LINK_02.id).toBe('R-LINK-02');
    const order = makeSpec({
      name: 'Order',
      path: 'specs/Order.spec.md',
      relations: [
        { to: 'customer', kind: 'logical-fk', field: 'customerId' },
        { to: 'Missing', kind: 'logical-fk', field: 'x' },
      ],
    });
    const ctx = makeCtx({
      specs: [order],
      details: [makeDetail({ name: 'order-ui', kind: 'ui', bindsTo: ['order', 'Ghost'] })],
      manifest: {
        entities: {
          Order: blankEntity('specs/Order.spec.md'),
          Customer: blankEntity('specs/Customer.spec.md'),
        },
      },
    });
    const issues = R_LINK_02.run(ctx);
    expect(issues).toHaveLength(4);
    expect(issues.every(i => i.level === 'error')).toBe(true);
    const msgs = issues.map(i => i.message).join('|');
    expect(msgs).toContain('大小写不匹配');
    expect(msgs).toContain('Customer');
    expect(msgs).toContain('Order');
    expect(msgs).toContain('Missing');
    expect(msgs).toContain('Ghost');
  });
});

describe('F4 preflight 结构化校验', () => {
  const semantic = [
    'fields:',
    '  - name: id',
    '    control: input',
    'states:',
    '  New: { color: gray }',
    '  Done: { color: green }',
    'commands:',
    '  - command: Finish',
    'list:',
    '  columns: [id]',
  ].join('\n');

  function preflightWith(layers: { semantic?: string; presentation?: string }) {
    const spec = makeSpec({
      name: 'Order',
      states: [{ name: 'New' }, { name: 'Done' }],
      initial: 'New',
      transitions: [{ action: 'Finish', from: 'New', to: 'Done' }],
    });
    const ui: DetailRecord = {
      name: 'order-ui', status: 'final', kind: 'ui', bindsTo: ['Order'],
      path: 'details/order-ui.detail.md', layers,
    };
    const manifest = makeManifest({
      entities: { Order: blankEntity('specs/Order.spec.md') },
      details: { 'order-ui': ui },
    });
    const pre = computePreflight({ manifest, entity: 'Order', specs: [spec] });
    const checks = pre.items.filter(i => i.group === 'frontend' && i.label !== '存在 UI design detail（交互语义层）');
    return { pre, checks };
  }

  function isCheck(issue: { label: string }, text: string): boolean {
    return issue.label.includes(text);
  }

  test('空声明 fields/states/commands/list 与空呈现层全部失败', () => {
    const { pre, checks } = preflightWith({
      semantic: 'fields: []\nstates: {}\ncommands: []\nlist: {}',
      presentation: '',
    });
    expect(checks).toHaveLength(5);
    expect(checks.filter(i => !i.ok)).toHaveLength(5);
    const gaps = pre.frontendGaps.join('|');
    expect(gaps).toContain('fields');
    expect(gaps).toContain('states');
    expect(gaps).toContain('commands');
    expect(gaps).toContain('list');
    expect(gaps).toContain('呈现层');
  });

  test('完整语义层 + 非空呈现层通过；缺状态覆盖失败', () => {
    const okRes = preflightWith({ semantic, presentation: '## 呈现层\n\n表格 + 表单布局' });
    expect(okRes.checks.every(i => i.ok)).toBe(true);
    expect(okRes.pre.frontendGaps).toEqual([]);

    const missingState = preflightWith({
      semantic: semantic.replace('  Done: { color: green }\n', ''),
      presentation: '## 呈现层\n\n表格布局',
    });
    const stateCheck = missingState.checks.find(i => isCheck(i, '状态'));
    expect(stateCheck?.ok).toBe(false);
  });
});

describe('markdown.ts 评审修复', () => {
  test('G1/G8 剥离 frontmatter、有序列表、行内代码保护、链接白名单、HTML 转义', () => {
    const md = [
      '---', 'name: demo', 'title: 标题', '---', '',
      '# 正文', '',
      '- 无序项', '',
      '1. 第一', '2. 第二', '',
      '`a*b*c` 与 **粗体**', '',
      '[ok](https://example.com) [http](http://example.com) [rel](./a.md) [hash](#sec) [mail](mailto:a@b.com)',
      '[bad](javascript:alert) [data](data:text/html,hi) [vb](vbscript:msgbox)', '',
      '<img src=x onerror=alert(1)>', '',
      '说明',
      '1. 紧贴列表一',
      '2. 紧贴列表二', '',
    ].join('\n');
    const html = renderMarkdown(md);
    expect(html).not.toContain('name: demo');
    expect(html).not.toContain('<hr>');
    expect(html).toContain('<h1>正文</h1>');
    expect(html).toContain('<ul><li>无序项</li></ul>');
    expect(html).toContain('<ol><li>第一</li><li>第二</li></ol>');
    expect(html).toContain('<p>说明</p>');
    expect(html).toContain('<ol><li>紧贴列表一</li><li>紧贴列表二</li></ol>');
    expect(html).toContain('<code>a*b*c</code>');
    expect(html).not.toContain('<em>b</em>');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="http://example.com"');
    expect(html).toContain('href="./a.md"');
    expect(html).toContain('href="#sec"');
    expect(html).toContain('href="mailto:a@b.com"');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('vbscript:');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('relations.ts C8/B8', () => {
  test('目标/bindsTo 大小写不敏感解析到规范实体名，去重并丢弃未知目标', () => {
    const order = makeSpec({
      name: 'Order',
      relations: [
        { to: 'customer', kind: 'logical-fk', field: 'customerId' },
        { to: 'Ghost', kind: 'logical-fk', field: 'ghostId' },
      ],
    });
    const customer = makeSpec({ name: 'Customer', relations: [] });
    const details = {
      d1: {
        name: 'd1', status: 'final' as const, kind: 'ui' as const,
        bindsTo: ['order', 'customer', 'ORDER', 'Ghost'],
        path: 'details/d1.detail.md',
      },
    };
    const edges = parseRelations([order, customer], details, ['Order', 'Customer']);
    expect(edges).toContainEqual({ from: 'Order', to: 'Customer', kind: 'logical-fk', field: 'customerId' });
    expect(edges.some(e => e.to === 'Ghost' || e.from === 'Ghost')).toBe(false);
    const bindEdges = edges.filter(e => e.kind === 'bindsTo');
    expect(bindEdges).toEqual([
      { from: 'Order', to: 'Customer', kind: 'bindsTo', field: 'details/d1.detail.md' },
    ]);
  });
});

describe('refresh.ts B2 显式归属与 token 匹配', () => {
  const lotContent = [
    '---', 'name: Lot', 'initial: New', '---', '', '# Lot', '',
    '## States', '', '- New (initial)', '- Done (final)', '',
  ].join('\n');
  const parkingContent = [
    '---', 'name: Parking', 'initial: Open', '---', '', '# Parking', '',
    '## States', '', '- Open (initial)', '',
  ].join('\n');
  const woContent = [
    '---', 'name: WorkOrder', 'initial: Draft', '---', '', '# WorkOrder', '',
    '## States', '', '- Draft (initial)', '',
  ].join('\n');
  const lotHash = hashContent(lotContent);
  const parkingHash = hashContent(parkingContent);
  const woHash = hashContent(woContent);
  const specs: SourceFile[] = [
    { path: 'specs/Lot.spec.md', content: lotContent, mtime: '2026-01-01T00:00:00.000Z' },
    { path: 'specs/Parking.spec.md', content: parkingContent, mtime: '2026-01-01T00:00:00.000Z' },
    { path: 'specs/WorkOrder.spec.md', content: woContent, mtime: '2026-01-01T00:00:00.000Z' },
  ];
  function inputWith(impls: ImplSource[]): RefreshInput {
    return {
      specs, details: [], pseudos: [], impls, archFiles: [], adrFiles: [],
      now: () => 'fixed',
    };
  }

  test('parking_slot.py 不再误归属 Lot；Parking 正常归属', () => {
    const m = rebuildIndex(inputWith([{
      path: 'src/python/parking_slot.py', content: `# @specHash ${parkingHash}\n`,
      stack: 'python', side: 'backend', specHashAtGen: parkingHash,
    }]));
    expect(m.entities.Lot.impl).toEqual({});
    expect(m.entities.Lot.sync.state).toBe('absent');
    expect(Object.keys(m.entities.Parking.impl)).toEqual(['backend:python']);
    expect(m.entities.Parking.impl['backend:python'].sync).toBe('synced');
  });

  test('显式 @entity 覆盖文件名：@entity Lot 归属 Lot 而非 Parking', () => {
    const m = rebuildIndex(inputWith([{
      path: 'src/python/parking_slot.py', content: `# @specHash ${lotHash}\n# @entity Lot\n`,
      stack: 'python', side: 'backend', specHashAtGen: lotHash,
    }]));
    expect(Object.keys(m.entities.Lot.impl)).toEqual(['backend:python']);
    expect(m.entities.Lot.impl['backend:python'].sync).toBe('synced');
    expect(m.entities.Parking.impl).toEqual({});
  });

  test('declaredEntity 字段与 token 文件名（work_order.py → WorkOrder）', () => {
    const m = rebuildIndex(inputWith([
      {
        path: 'src/python/anything.py', content: '// impl',
        stack: 'python', side: 'backend', declaredEntity: 'Parking', specHashAtGen: parkingHash,
      },
      {
        path: 'src/python/work_order.py', content: `# @specHash ${woHash}\n`,
        stack: 'python', side: 'backend', specHashAtGen: woHash,
      },
    ]));
    expect(Object.keys(m.entities.Parking.impl)).toEqual(['backend:python']);
    expect(Object.keys(m.entities.WorkOrder.impl)).toEqual(['backend:python']);
    expect(m.entities.Lot.impl).toEqual({});
  });
});

describe('N1/N19 重名 spec/detail：refresh 不抛错、按路径首胜并产出诊断', () => {
  const dupSpecContent = (owner: string, rel: string) => [
    '---', 'name: QualityCheck', `owner: ${owner}`, 'initial: Draft', '---', '', '# QualityCheck', '',
    '## States', '', '- Draft (initial)', '- Done (final)', '',
    '## Relations', '', '| to | kind | field |', '|---|---|---|',
    `| ${rel} | logical-fk | ref |`, '',
  ].join('\n');

  test('重名 spec：首个路径生效，后者不覆盖 entities/relations；全部 parsedSpecs 保留并输出 R-DUP-02 诊断', () => {
    const first = 'specs/a/QualityCheck.spec.md';
    const second = 'specs/b/qc-template.spec.md';
    const other = 'specs/Other.spec.md';
    const otherContent = [
      '---', 'name: Other', 'initial: New', '---', '', '# Other', '',
      '## States', '', '- New (initial)', '',
    ].join('\n');
    const inp: RefreshInput = {
      specs: [
        { path: second, content: dupSpecContent('@second', 'Ghost'), mtime: '2026-01-02T00:00:00.000Z' },
        { path: first, content: dupSpecContent('@first', 'Other'), mtime: '2026-01-01T00:00:00.000Z' },
        { path: other, content: otherContent, mtime: '2026-01-01T00:00:00.000Z' },
      ],
      details: [], pseudos: [], impls: [], archFiles: [], adrFiles: [], now: () => 'fixed',
    };
    const res = rebuildIndexData(inp);
    expect(res.parsedSpecs).toHaveLength(3);
    expect(res.manifest.entities.QualityCheck.owner).toBe('@first');
    expect(res.manifest.entities.QualityCheck.spec.path).toBe(first);
    expect(res.manifest.relations.some(r => r.from === 'QualityCheck' && r.to === 'Other')).toBe(true);
    expect(res.manifest.relations.some(r => r.to === 'Ghost')).toBe(false);
    const diag = res.diagnostics.filter(d => d.ruleId === 'R-DUP-02');
    expect(diag).toHaveLength(1);
    expect(diag[0].level).toBe('error');
    expect(diag[0].target).toBe('QualityCheck');
    expect(diag[0].message).toContain(first);
    expect(diag[0].message).toContain(second);
    // lint 侧同样能看到全部路径
    const lintIssues = R_DUP_02.run(makeCtx({ specs: res.parsedSpecs, details: res.parsedDetails }));
    expect(lintIssues.map(i => i.message).join('|')).toContain(second);
  });

  test('重名 detail：按路径排序首个生效、后者不覆盖，诊断包含全部路径', () => {
    const first = 'details/a/x.detail.md';
    const second = 'details/b/x-copy.detail.md';
    const content = (title: string) => [
      '---', 'name: x', `title: ${title}`, 'kind: behavior', 'status: final', 'bindsTo: [QualityCheck]', '---', '',
      '正文', '',
    ].join('\n');
    const inp: RefreshInput = {
      specs: [], pseudos: [], impls: [], archFiles: [], adrFiles: [], now: () => 'fixed',
      details: [
        { path: second, content: content('第二个'), mtime: '2026-01-02T00:00:00.000Z' },
        { path: first, content: content('第一个'), mtime: '2026-01-01T00:00:00.000Z' },
      ],
    };
    const res = rebuildIndexData(inp);
    expect(res.parsedDetails).toHaveLength(2);
    expect(res.manifest.details.x.path).toBe(first);
    expect(res.manifest.details.x.title).toBe('第一个');
    const diag = res.diagnostics.find(d => d.target === 'details/x');
    expect(diag).toMatchObject({ ruleId: 'R-DUP-02', level: 'error' });
    expect(diag!.message).toContain(first);
    expect(diag!.message).toContain(second);
  });
});

describe('N9 matchEntity：仅归一化相等或首 token 匹配，无后缀匹配', () => {
  test('work_order.py 不归属 Order；归一化相等/首 token 归属 WorkOrder', () => {
    expect(matchEntity({ path: 'src/python/work_order.py' }, 'Order')).toBe(false);
    expect(matchEntity({ path: 'src/python/work_order.py' }, 'WorkOrder')).toBe(true);
    expect(matchEntity({ path: 'src/python/workorder_service.py' }, 'WorkOrder')).toBe(true);
    expect(matchEntity({ path: 'src/python/feature_order.py' }, 'Order')).toBe(false);
    expect(matchEntity({ path: 'src/python/order_service.py' }, 'Order')).toBe(true);
  });

  test('parking_lot.py 不归属 Lot；lot.py / lot_service.py / 大小写不敏感归属 Lot', () => {
    expect(matchEntity({ path: 'src/python/parking_lot.py' }, 'Lot')).toBe(false);
    expect(matchEntity({ path: 'src/python/lot.py' }, 'Lot')).toBe(true);
    expect(matchEntity({ path: 'src/python/lot_service.py' }, 'Lot')).toBe(true);
    expect(matchEntity({ path: 'src/python/LOT_SERVICE.py' }, 'Lot')).toBe(true);
    expect(matchEntity({ path: 'src/python/lot_repo.py' }, 'Lot')).toBe(true);
    expect(matchEntity({ path: 'src/python/Lot.py' }, 'Lot')).toBe(true);
  });

  test('显式 @entity/declaredEntity 优先于文件名规则', () => {
    expect(matchEntity({ path: 'src/python/work_order.py', content: '# @entity Order\n' }, 'Order')).toBe(true);
    expect(matchEntity({ path: 'src/python/work_order.py', content: '# @entity Order\n' }, 'WorkOrder')).toBe(false);
    expect(matchEntity({ path: 'src/python/lot.py', declaredEntity: 'Parking' }, 'Parking')).toBe(true);
    expect(matchEntity({ path: 'src/python/lot.py', declaredEntity: 'Parking' }, 'Lot')).toBe(false);
  });
});

describe('N5 章节标题容错、写回保护与 R-PARSE-01', () => {
  test('常见标题变体均可识别；状态转移图仍不匹配', () => {
    expect(sectionTitleMatches('Attributes（属性）', SECTION_ALIASES.attributes)).toBe(true);
    expect(sectionTitleMatches('属性表', SECTION_ALIASES.attributes)).toBe(true);
    expect(sectionTitleMatches('字段说明', SECTION_ALIASES.attributes)).toBe(true);
    expect(sectionTitleMatches('Attributes 表', SECTION_ALIASES.attributes)).toBe(true);
    expect(sectionTitleMatches('状态表', SECTION_ALIASES.states)).toBe(true);
    expect(sectionTitleMatches('状态机（States）', SECTION_ALIASES.states)).toBe(true);
    expect(sectionTitleMatches('States 状态表', SECTION_ALIASES.states)).toBe(true);
    expect(sectionTitleMatches('状态转移（Transitions）', SECTION_ALIASES.transitions)).toBe(true);
    expect(sectionTitleMatches('Transitions / 状态转移', SECTION_ALIASES.transitions)).toBe(true);
    expect(sectionTitleMatches('状态转移表', SECTION_ALIASES.transitions)).toBe(true);
    expect(sectionTitleMatches('转移表', SECTION_ALIASES.transitions)).toBe(true);
    expect(sectionTitleMatches('Transitions 表格', SECTION_ALIASES.transitions)).toBe(true);
    expect(sectionTitleMatches('关系表', SECTION_ALIASES.relations)).toBe(true);
    expect(sectionTitleMatches('不变式说明', SECTION_ALIASES.invariants)).toBe(true);
    expect(sectionTitleMatches('状态转移图', SECTION_ALIASES.transitions)).toBe(false);
    expect(sectionTitleMatches('状态转移图', SECTION_ALIASES.states)).toBe(false);
    expect(sectionTitleMatches('状态转移图', SECTION_ALIASES.attributes)).toBe(false);
  });

  test('解析器识别标题变体', () => {
    const raw = [
      '---', 'name: Order', 'initial: New', '---', '', '# Order', '',
      '## 属性表', '', '| name | type | required |', '|---|---|---|', '| id | string | true |', '',
      '## 状态机（States）', '', '- New (initial)', '- Done (final)', '',
      '## 状态转移表', '', '| action | from | to |', '|---|---|---|', '| Finish | New | Done |', '',
      '## 关系表', '', '| to | kind | field |', '|---|---|---|', '| Customer | logical-fk | customerId |', '',
      '## 不变式说明', '', '- INV-ORDER-1: id != null', '',
    ].join('\n');
    const s = parseSpecFile({ path: 'specs/Order.spec.md', content: raw });
    expect(s.attributes.map(a => a.name)).toEqual(['id']);
    expect(s.states.map(x => x.name)).toEqual(['New', 'Done']);
    expect(s.initial).toBe('New');
    expect(s.transitions).toEqual([
      { action: 'Finish', from: 'New', to: 'Done', guard: undefined, raises: undefined, sideEffects: undefined },
    ]);
    expect(s.relations).toEqual([{ to: 'Customer', kind: 'logical-fk', field: 'customerId' }]);
    expect(s.invariants).toEqual([{ id: 'INV-ORDER-1', expr: 'id != null' }]);
  });

  test('applySpecPatch 在变体标题下就地替换，不追加重复章节', () => {
    const raw = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 状态转移表', '', '| action | from | to |', '|---|---|---|', '| Go | Created | Done |', '',
    ].join('\n');
    const out = applySpecPatch(raw, { transitions: [{ action: 'Back', from: 'Done', to: 'Created' }] });
    expect(out).toContain('## 状态转移表');
    expect(out).not.toContain('## Transitions');
    expect((out.match(/^## /gm) ?? []).length).toBe(1);
    const re = parseSpecFile({ path: 'specs/Order.spec.md', content: out });
    expect(re.transitions.map(t => t.action)).toEqual(['Back']);
  });

  test('applySpecPatch 目标章节未识别且疑似同名标题/表格时拒绝追加', () => {
    const diagram = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 状态转移图', '', '```mermaid', 'stateDiagram-v2', '```', '',
    ].join('\n');
    expect(() => applySpecPatch(diagram, { transitions: [{ action: 'Pay', from: 'New', to: 'Paid' }] }))
      .toThrow(/Transitions|拒绝/);

    const attrHeading = ['---', 'name: Order', '---', '', '# Order', '', '## 属性定义', '', '- id', ''].join('\n');
    expect(() => applySpecPatch(attrHeading, { attributes: [{ name: 'id' }] })).toThrow(/Attributes/);

    const stateHeading = ['---', 'name: Order', '---', '', '# Order', '', '## 状态定义', '', '- New', ''].join('\n');
    expect(() => applySpecPatch(stateHeading, { states: [{ name: 'New' }] })).toThrow(/States/);

    const attrTableUnderOther = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 数据', '', '| name | type | required |', '|---|---|---|', '| id | string | true |', '',
    ].join('\n');
    expect(() => applySpecPatch(attrTableUnderOther, { attributes: [{ name: 'id' }] })).toThrow(/Attributes/);

    const relTableUnderOther = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 引用', '', '| to | kind | field |', '|---|---|---|', '| Customer | logical-fk | customerId |', '',
    ].join('\n');
    expect(() => applySpecPatch(relTableUnderOther, { relations: [{ to: 'Customer', kind: 'logical-fk' }] }))
      .toThrow(/Relations/);
  });

  test('applySpecPatch 不因其他章节的正常表格误拒绝', () => {
    const raw = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## Attributes', '',
      '| name | type | required | enum | default | ref |',
      '|---|---|---|---|---|---|',
      '| customerId | string | false |  |  | Customer |',
      '',
    ].join('\n');
    const out = applySpecPatch(raw, {
      transitions: [{ action: 'Pay', from: 'New', to: 'Paid' }],
      relations: [{ to: 'Customer', kind: 'logical-fk' }],
    });
    expect(out).toContain('## Transitions');
    expect(out).toContain('## Relations');
  });

  test('R-PARSE-01 报告疑似但未识别的章节标题（error），已注册并导出', () => {
    expect(DETERMINISTIC_RULES.some(r => r.id === 'R-PARSE-01')).toBe(true);
    expect(R_PARSE_01.id).toBe('R-PARSE-01');
    const raw = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## 属性定义', '', '- id', '',
      '## 状态转移图', '', '```mermaid', 'stateDiagram-v2', '```', '',
      '## 关系图', '', '- x', '',
      '## 关系表', '', '| to | kind | field |', '|---|---|---|', '| Customer | logical-fk | customerId |', '',
      '## Notes', '', '无关键词的标题不报', '',
    ].join('\n');
    const s = makeSpec({ name: 'Order', path: 'specs/Order.spec.md', raw });
    const issues = R_PARSE_01.run(makeCtx({ specs: [s] }));
    expect(issues).toHaveLength(3);
    expect(issues.every(i => i.level === 'error')).toBe(true);
    const targets = issues.map(i => i.target).join('|');
    expect(targets).toContain('specs/Order.spec.md');
    expect(targets).toContain('属性定义');
    expect(targets).toContain('状态转移图');
    expect(targets).toContain('关系图');
    expect(targets).not.toContain('关系表');
    expect(targets).not.toContain('Notes');
    expect(issues.every(i => i.message.includes('请检查标题'))).toBe(true);
  });
});

describe('N8 冲突转移写回保留', () => {
  test('applySpecPatch 按 from+action+to 合并，冲突转移不丢失', () => {
    const raw = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## Transitions', '', '| action | from | to | guard | raises |', '|---|---|---|---|---|',
      '| Go | Created | Done |  |  |',
      '| Go | Created | Cancelled |  |  |',
      '',
    ].join('\n');
    const parsed = parseSpecFile({ path: 'specs/Order.spec.md', content: raw });
    expect(parsed.transitions.map(t => t.to)).toEqual(['Done', 'Cancelled']);
    const out = applySpecPatch(raw, {
      transitions: [...parsed.transitions, { action: 'Back', from: 'Done', to: 'Created' }],
    });
    expect(out).toContain('| Go | Created | Done |');
    expect(out).toContain('| Go | Created | Cancelled |');
    expect(out).toContain('| Back | Done | Created |');
    const re = parseSpecFile({ path: 'specs/Order.spec.md', content: out });
    expect(re.transitions.map(t => `${t.action}:${t.from}->${t.to}`))
      .toEqual(['Go:Created->Done', 'Go:Created->Cancelled', 'Back:Done->Created']);
    expect(R_DUP_01.run(makeCtx({ specs: [re] })).some(i => i.message.includes('冲突转移'))).toBe(true);
  });
});

describe('N25 关系写回归一化', () => {
  test('applySpecPatch 将 snake_case/kebab-case 实体引用归一为 PascalCase，原有 PascalCase 保留', () => {
    const raw = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## Relations', '', '| to | kind | field |', '|---|---|---|',
      '| WorkOrder | logical-fk | workOrderId |',
      '',
    ].join('\n');
    const next = applySpecPatch(raw, {
      relations: [
        { to: 'work_order', kind: 'logical-fk', field: 'workOrderId' },
        { to: 'parking-lot', kind: 'aggregate-ref', field: 'lotId' },
        { to: 'Customer', kind: 'logical-fk', field: 'customerId' },
      ],
    });
    expect(next).toContain('| WorkOrder | logical-fk | workOrderId |');
    expect(next).not.toContain('work_order');
    expect(next).toContain('| ParkingLot | aggregate-ref | lotId |');
    expect(next).toContain('| Customer | logical-fk | customerId |');
    const re = parseSpecFile({ path: 'specs/Order.spec.md', content: next });
    const targets = re.relations.map(r => r.to);
    expect(targets).toEqual(['WorkOrder', 'ParkingLot', 'Customer']);

    const noRel = [
      '---', 'name: Order', '---', '', '# Order', '',
      '## Attributes', '', '| name | type |', '|---|---|', '| id | string |', '',
    ].join('\n');
    const appended = applySpecPatch(noRel, { relations: [{ to: 'work_order', kind: 'logical-fk' }] });
    expect(appended).toContain('| WorkOrder | logical-fk |');
  });
});
