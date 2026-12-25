import type { LintContext, LintIssue, LintRule, ParsedSpec, SyncLintRule } from '../types.js';
import { findCycles } from '../graph.js';
import { sectionTitleHasDomainKeyword, sectionTitleKind, type SectionKey } from '../parse.js';
import { splitFrontmatter } from '../yaml.js';
import { SCHEMA_RULES } from './schema-rules.js';
import { DDL_RULES } from './ddl-rules.js';

const KEYWORDS = new Set([
  'and', 'or', 'not', 'in', 'true', 'false', 'null', 'undefined', 'len', 'sum', 'min', 'max', 'abs',
  'contains', 'matches', 'startsWith', 'endsWith', 'is', 'isNotNull', 'isNull', 'if', 'else', 'between',
]);

function extractFieldRefs(expr: string): string[] {
  // 去掉字符串字面量、数字字面量，再提取标识符；点路径只校验根标识符
  const cleaned = expr
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, ' ');
  const out: string[] = [];
  const re = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) {
    const root = m[0].split('.')[0];
    if (KEYWORDS.has(root)) continue;
    if (/^[A-Z][A-Z0-9_]+$/.test(root)) continue;
    if (!out.includes(root)) out.push(root);
  }
  return out;
}

export const R_LINK_01: SyncLintRule = {
  id: 'R-LINK-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const entities = new Set(Object.keys(ctx.manifest.entities));
    for (const [name, d] of Object.entries(ctx.manifest.details)) {
      for (const b of d.bindsTo) {
        if (!entities.has(b)) {
          issues.push({
            ruleId: 'R-LINK-01', level: 'error', target: `details/${name}`,
            entity: b, message: `bindsTo 指向不存在的实体 spec: ${b}`,
          });
        }
      }
    }
    return issues;
  },
};

export const R_STATE_01: SyncLintRule = {
  id: 'R-STATE-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      const set = new Set(s.states.map(x => x.name));
      for (const t of s.transitions) {
        if (!set.has(t.from)) {
          issues.push({ ruleId: 'R-STATE-01', level: 'error', target: `${s.name}.${t.action}`, entity: s.name, message: `from 状态不存在: ${t.from}` });
        }
        if (!set.has(t.to)) {
          issues.push({ ruleId: 'R-STATE-01', level: 'error', target: `${s.name}.${t.action}`, entity: s.name, message: `to 状态不存在: ${t.to}` });
        }
      }
    }
    return issues;
  },
};

export const R_REACH_01: SyncLintRule = {
  id: 'R-REACH-01',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      if (!s.states.length) continue;
      const adj = new Map<string, string[]>();
      s.transitions.forEach(t => {
        if (!adj.has(t.from)) adj.set(t.from, []);
        adj.get(t.from)!.push(t.to);
      });
      const seen = new Set<string>();
      const stack = s.initial ? [s.initial] : [];
      while (stack.length) {
        const c = stack.pop()!;
        if (seen.has(c)) continue;
        seen.add(c);
        (adj.get(c) ?? []).forEach(n => stack.push(n));
      }
      for (const st of s.states) {
        if (!seen.has(st.name)) {
          issues.push({
            ruleId: 'R-REACH-01', level: 'warn', target: `${s.name}.${st.name}`, entity: s.name,
            message: `从初始态 ${s.initial || '(未声明)'} 不可达的死状态: ${st.name}`,
          });
        }
      }
    }
    return issues;
  },
};

export const R_INV_01: SyncLintRule = {
  id: 'R-INV-01',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      const fields = new Set(s.attributes.map(a => a.name));
      for (const inv of s.invariants) {
        for (const ref of extractFieldRefs(inv.expr)) {
          if (!fields.has(ref)) {
            issues.push({
              ruleId: 'R-INV-01', level: 'warn', target: `${s.name}.${inv.id}`, entity: s.name,
              message: `不变式引用不存在字段: ${ref}`,
            });
          }
        }
      }
    }
    return issues;
  },
};

export const R_SYNC_01: SyncLintRule = {
  id: 'R-SYNC-01',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const [name, e] of Object.entries(ctx.manifest.entities)) {
      if (!e.spec.path) continue;
      let cur: string;
      try { cur = ctx.hash(e.spec.path); } catch { continue; }
      for (const [key, impl] of Object.entries(e.impl)) {
        if (!impl.path || !impl.specHashAtGen) continue;
        if (cur !== impl.specHashAtGen) {
          issues.push({
            ruleId: 'R-SYNC-01', level: 'warn', target: `${name}.impl.${key}`, entity: name, fixable: true,
            message: `实现基于的 spec 已变更，需重放 (specHashAtGen=${impl.specHashAtGen} cur=${cur})`,
          });
        }
      }
    }
    return issues;
  },
};

export const RUNTIME_KINDS = ['transaction-boundary', 'concurrency-retry', 'query-semantics'] as const;

function behaviorCategories(ctx: LintContext, entity: string): Set<string> {
  const have = new Set<string>();
  const details = ctx.manifest.details;
  for (const d of Object.values(details)) {
    if (d.kind !== 'behavior') continue;
    if (!d.bindsTo.includes(entity)) continue;
    const hay = `${d.category ?? ''} ${d.name} ${d.title ?? ''}`.toLowerCase();
    for (const k of RUNTIME_KINDS) {
      if (hay.includes(k) || (k === 'transaction-boundary' && /事务边界|outbox/.test(hay)) ||
        (k === 'concurrency-retry' && /并发|重试/.test(hay)) ||
        (k === 'query-semantics' && /查询语义|分页/.test(hay))) have.add(k);
    }
  }
  return have;
}

export const R_COV_01: SyncLintRule = {
  id: 'R-COV-01',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const name of Object.keys(ctx.manifest.entities)) {
      if (!ctx.specs.some(s => s.name === name)) continue;
      const have = behaviorCategories(ctx, name);
      for (const k of RUNTIME_KINDS) {
        if (!have.has(k)) {
          issues.push({
            ruleId: 'R-COV-01', level: 'warn', target: name, entity: name,
            message: `缺运行语义 detail: ${k}（后端重放会在此缺口猜错）`,
          });
        }
      }
    }
    return issues;
  },
};

export const R_COV_02: SyncLintRule = {
  id: 'R-COV-02',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    const uiByEntity = new Set<string>();
    for (const d of Object.values(ctx.manifest.details)) {
      if (d.kind === 'ui') d.bindsTo.forEach(b => uiByEntity.add(b));
    }
    for (const [name, e] of Object.entries(ctx.manifest.entities)) {
      if (e.spec.state !== 'done') continue;
      const spec = ctx.specs.find(s => s.name === name);
      const needsUi = spec?.ui !== false;
      if (needsUi && !uiByEntity.has(name)) {
        issues.push({
          ruleId: 'R-COV-02', level: 'warn', target: name, entity: name,
          message: `缺 UI design detail（前端重放会靠猜）；如为纯后端实体可在 spec 标 ui:false 豁免`,
        });
      }
    }
    return issues;
  },
};

export const R_PIPE_01: SyncLintRule = {
  id: 'R-PIPE-01',
  level: 'info',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const [name, e] of Object.entries(ctx.manifest.entities)) {
      const done = ['spec', 'pseudo', 'impl', 'test', 'sync'].filter(k => {
        if (k === 'impl') return Object.values(e.impl).some(i => i.completeness !== 'none');
        if (k === 'sync') return e.sync.state === 'done';
        return (e as any)[k]?.state === 'done';
      }).length;
      issues.push({ ruleId: 'R-PIPE-01', level: 'info', target: name, entity: name, message: `pipeline 覆盖 ${done}/5 段` });
    }
    return issues;
  },
};

export const R_ENUM_01: SyncLintRule = {
  id: 'R-ENUM-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      for (const a of s.attributes) {
        // 仅校验枚举字段的默认值是否在枚举内；不对必填+默认值报错，也不作用于非枚举字段
        if (a.enum && a.enum.length && a.default !== undefined && a.default !== null && a.default !== ''
          && !a.enum.includes(String(a.default))) {
          issues.push({ ruleId: 'R-ENUM-01', level: 'error', target: `${s.name}.${a.name}`, entity: s.name, message: `默认值不在枚举内: ${a.default}` });
        }
      }
    }
    return issues;
  },
};

export const R_DUP_01: SyncLintRule = {
  id: 'R-DUP-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      const sc = new Set<string>();
      s.states.forEach(x => {
        if (sc.has(x.name)) issues.push({ ruleId: 'R-DUP-01', level: 'error', target: `${s.name}.${x.name}`, entity: s.name, message: `重名状态: ${x.name}` });
        sc.add(x.name);
      });
      // 同 from + action：不同 to → 冲突转移；完全相同的 (from, action, to) → 重复行
      const groups = new Map<string, { from: string; action: string; tos: string[] }>();
      for (const t of s.transitions) {
        const key = `${t.from}\u0000${t.action}`;
        let g = groups.get(key);
        if (!g) { g = { from: t.from, action: t.action, tos: [] }; groups.set(key, g); }
        g.tos.push(t.to);
      }
      for (const g of groups.values()) {
        const distinct = [...new Set(g.tos)];
        if (distinct.length > 1) {
          issues.push({
            ruleId: 'R-DUP-01', level: 'error', target: `${s.name}.${g.action}`, entity: s.name,
            message: `冲突转移: ${g.action}（${g.from} → ${distinct.join(' / ')}）`,
          });
        } else if (g.tos.length > 1) {
          issues.push({
            ruleId: 'R-DUP-01', level: 'error', target: `${s.name}.${g.action}`, entity: s.name,
            message: `重名转移: ${g.action}（from ${g.from} → ${g.tos[0]}）`,
          });
        }
      }
      const ac = new Set<string>();
      s.attributes.forEach(a => {
        if (ac.has(a.name)) issues.push({ ruleId: 'R-DUP-01', level: 'error', target: `${s.name}.${a.name}`, entity: s.name, message: `重名属性: ${a.name}` });
        ac.add(a.name);
      });
    }
    return issues;
  },
};

export const R_PARSE_01: SyncLintRule = {
  id: 'R-PARSE-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const domains: { key: SectionKey; label: string }[] = [
      { key: 'attributes', label: 'Attributes' },
      { key: 'states', label: 'States' },
      { key: 'transitions', label: 'Transitions' },
      { key: 'invariants', label: 'Invariants' },
      { key: 'relations', label: 'Relations' },
    ];
    for (const s of ctx.specs ?? []) {
      const { body } = splitFrontmatter(s.raw ?? '');
      for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
        const m = line.match(/^(#{1,6})\s+(.*)$/);
        if (!m) continue;
        const heading = m[2].trim();
        if (!heading) continue;
        if (sectionTitleKind(heading)) continue;
        const matched = domains.filter(d => sectionTitleHasDomainKeyword(heading, d.key)).map(d => d.label);
        if (!matched.length) continue;
        const ref = s.path || s.name;
        issues.push({
          ruleId: 'R-PARSE-01', level: 'error',
          target: `${ref}#${heading}`,
          entity: s.name,
          message: `章节标题疑似 ${matched.join('/')} 但未被识别: ${heading}，请检查标题（可用 Attributes/States/Transitions/Invariants/Relations 或中文“属性/状态/转移/不变式/关系”等标题）`,
        });
      }
    }
    return issues;
  },
};

export const R_DUP_02: SyncLintRule = {
  id: 'R-DUP-02',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const specsByName = new Map<string, string[]>();
    for (const s of ctx.specs ?? []) {
      const list = specsByName.get(s.name) ?? [];
      list.push(s.path || s.name);
      specsByName.set(s.name, list);
    }
    for (const [name, paths] of [...specsByName.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (paths.length > 1) {
        const sorted = paths.slice().sort((a, b) => a.localeCompare(b));
        issues.push({
          ruleId: 'R-DUP-02', level: 'error', target: name, entity: name,
          message: `重复的实体名: ${name}（${sorted.join(', ')}）`,
        });
      }
    }
    const detailSources = ctx.details && ctx.details.length
      ? ctx.details
      : Object.values(ctx.manifest.details ?? {});
    const detailsByName = new Map<string, string[]>();
    for (const d of detailSources) {
      const list = detailsByName.get(d.name) ?? [];
      list.push(d.path || d.name);
      detailsByName.set(d.name, list);
    }
    for (const [name, paths] of [...detailsByName.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (paths.length > 1) {
        const sorted = paths.slice().sort((a, b) => a.localeCompare(b));
        issues.push({
          ruleId: 'R-DUP-02', level: 'error', target: `details/${name}`,
          message: `重复的 detail 名: ${name}（${sorted.join(', ')}）`,
        });
      }
    }
    return issues;
  },
};

export const R_LINK_02: SyncLintRule = {
  id: 'R-LINK-02',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const known = new Set<string>([
      ...Object.keys(ctx.manifest.entities ?? {}),
      ...(ctx.specs ?? []).map(s => s.name),
    ]);
    const sortedKnown = [...known].sort((a, b) => a.localeCompare(b));
    const byLower = new Map<string, string>();
    for (const n of sortedKnown) {
      const k = n.toLowerCase();
      if (!byLower.has(k)) byLower.set(k, n);
    }
    const suggestion = (target: string) => {
      const hit = byLower.get(target.toLowerCase());
      return hit && hit !== target ? `（大小写不匹配，建议: ${hit}）` : '';
    };
    for (const s of ctx.specs ?? []) {
      for (const r of s.relations ?? []) {
        if (!r.to || known.has(r.to)) continue;
        issues.push({
          ruleId: 'R-LINK-02', level: 'error', target: `${s.name}->${r.to}`, entity: s.name,
          message: `关系指向不存在的实体: ${r.to}${suggestion(r.to)}`,
        });
      }
    }
    const detailSources = ctx.details && ctx.details.length
      ? ctx.details
      : Object.values(ctx.manifest.details ?? {});
    const seen = new Set<string>();
    for (const d of detailSources.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      for (const b of d.bindsTo ?? []) {
        if (known.has(b)) continue;
        const key = `${d.name}\u0000${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({
          ruleId: 'R-LINK-02', level: 'error', target: `details/${d.name}`, entity: b,
          message: `detail bindsTo 指向不存在的实体: ${b}${suggestion(b)}`,
        });
      }
    }
    return issues;
  },
};

export const R_ARCH_01: SyncLintRule = {
  id: 'R-ARCH-01',
  level: 'error',
  run(ctx) {
    const arch = ctx.manifest.architecture;
    if (!arch) return [];
    const graph = new Map(arch.modules.map(m => [m.name, m.dependsOn]));
    return findCycles(graph).map(c => ({
      ruleId: 'R-ARCH-01', level: 'error' as const, target: `module:${c.join('→')}`,
      message: `模块依赖成环: ${c.join(' → ')}`,
    }));
  },
};

export const R_ARCH_02: SyncLintRule = {
  id: 'R-ARCH-02',
  level: 'warn',
  run(ctx) {
    const arch = ctx.manifest.architecture;
    if (!arch) return [];
    const owned = new Set(arch.modules.flatMap(m => m.owns));
    const modNames = new Set(arch.modules.map(m => m.name));
    const issues: LintIssue[] = [];
    for (const name of Object.keys(ctx.manifest.entities)) {
      if (!owned.has(name)) {
        issues.push({ ruleId: 'R-ARCH-02', level: 'warn', target: name, entity: name, message: `实体未归属任何模块（architecture/modules.owns 缺失）` });
      }
    }
    for (const m of arch.modules) {
      for (const d of m.dependsOn) {
        if (!modNames.has(d)) {
          issues.push({ ruleId: 'R-ARCH-02', level: 'warn', target: `module:${m.name}`, message: `依赖了不存在的模块: ${d}` });
        }
      }
    }
    return issues;
  },
};

export function extractCrossAggregateRefs(s: ParsedSpec): string[] {
  return s.sideEffects.filter(r => /^[A-Za-z_]\w*->[A-Za-z_]\w*$/.test(r));
}

export const R_ARCH_03: SyncLintRule = {
  id: 'R-ARCH-03',
  level: 'warn',
  run(ctx) {
    const arch = ctx.manifest.architecture;
    if (!arch) return [];
    const declared = new Set(arch.crossAggregate.map(c => `${c.from}->${c.to}`));
    const issues: LintIssue[] = [];
    for (const s of ctx.specs) {
      for (const ref of extractCrossAggregateRefs(s)) {
        if (!declared.has(ref)) {
          issues.push({
            ruleId: 'R-ARCH-03', level: 'warn', target: `${s.name}→${ref.split('->')[1]}`, entity: s.name,
            message: `跨聚合交互 ${ref} 未在 architecture/crossAggregate 声明`,
          });
        }
      }
    }
    return issues;
  },
};

export const R_ARCH_04: SyncLintRule = {
  id: 'R-ARCH-04',
  level: 'warn',
  run(ctx) {
    const arch = ctx.manifest.architecture;
    if (!arch) return [];
    return arch.crossAggregate
      .filter(c => !c.txBoundary)
      .map(c => ({
        ruleId: 'R-ARCH-04', level: 'warn' as const, target: `${c.from}->${c.to}`, entity: c.from,
        message: `跨聚合交互缺事务边界声明(outbox/一致性/崩溃恢复): ${c.from}->${c.to}`,
      }));
  },
};

export const DETERMINISTIC_RULES: LintRule[] = [
  R_LINK_01, R_LINK_02, R_STATE_01, R_REACH_01, R_INV_01, R_SYNC_01, R_COV_01, R_COV_02,
  R_PIPE_01, R_ENUM_01, R_DUP_01, R_DUP_02, R_PARSE_01, R_ARCH_01, R_ARCH_02, R_ARCH_03, R_ARCH_04,
  ...SCHEMA_RULES,
  ...DDL_RULES,
];
