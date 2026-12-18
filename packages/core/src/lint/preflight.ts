import type { DetailRecord, EntityProgress, LintContext, LintIssue, Manifest, ParsedSpec, PreflightResult } from '../types.js';
import { RUNTIME_KINDS } from './rules.js';

export interface PreflightInput {
  manifest: Manifest;
  entity: string;
  specs: ParsedSpec[];
  issues?: LintIssue[];
  detailMap?: Record<string, DetailRecord>;
}

function behaviorHas(details: Record<string, DetailRecord>, entity: string, kind: string): boolean {
  return Object.values(details).some(d => {
    if (d.kind !== 'behavior' || !d.bindsTo.includes(entity)) return false;
    const hay = `${d.category ?? ''} ${d.name} ${d.title ?? ''}`.toLowerCase();
    if (hay.includes(kind)) return true;
    if (kind === 'transaction-boundary' && /事务边界|outbox/.test(hay)) return true;
    if (kind === 'concurrency-retry' && /并发|重试/.test(hay)) return true;
    if (kind === 'query-semantics' && /查询语义|分页/.test(hay)) return true;
    return false;
  });
}

/** 重放预检：后端 / 前端 / 架构三组缺口（呼应附录 B preflight.gaps） */
export function computePreflight(input: PreflightInput): PreflightResult {
  const { manifest, entity } = input;
  const details = manifest.details;
  const e: EntityProgress | undefined = manifest.entities[entity];
  const spec = input.specs.find(s => s.name === entity);
  const items: PreflightResult['items'] = [];
  const backendGaps: string[] = [];
  const frontendGaps: string[] = [];
  const archGaps: string[] = [];

  const labels: Record<string, string> = {
    'transaction-boundary': '已声明事务边界（状态变更+事件+投影/崩溃恢复）',
    'concurrency-retry': '已声明并发冲突重试策略（谁重试/次数/失败返回）',
    'query-semantics': '已声明查询语义（分页/排序/过滤）',
  };
  for (const k of RUNTIME_KINDS) {
    const ok = behaviorHas(details, entity, k);
    items.push({ group: 'backend', ok, label: labels[k], detail: ok ? undefined : `缺运行语义 detail: ${k}` });
    if (!ok) backendGaps.push(`缺运行语义 detail: ${k}`);
  }
  const tensionDetails = Object.values(details).filter(d => d.bindsTo.includes(entity) && d.tension);
  for (const d of tensionDetails) {
    backendGaps.push(`存在未决规格张力: ${d.name} — ${d.tension}`);
  }
  items.push({
    group: 'backend', ok: tensionDetails.length === 0,
    label: '无残留「待定稿/规格张力」',
    detail: tensionDetails.length ? `存在未决张力: ${tensionDetails.map(d => d.name).join(', ')}` : undefined,
  });

  // 前端缺口
  const uiDetails = Object.values(details).filter(d => d.kind === 'ui' && d.bindsTo.includes(entity));
  const hasUi = uiDetails.length > 0;
  items.push({ group: 'frontend', ok: hasUi, label: '存在 UI design detail（交互语义层）', detail: hasUi ? undefined : '缺 UI design detail' });
  if (!hasUi) frontendGaps.push('缺 UI design detail（交互语义层）');
  if (hasUi) {
    const sem = uiDetails.map(d => d.layers?.semantic ?? '').join('\n');
    const checks: { ok: boolean; label: string; gap: string }[] = [
      { ok: /fields|字段|control|控件/i.test(sem), label: '字段→控件映射已声明', gap: 'UI detail 缺字段→控件映射' },
      { ok: /state|状态|color|颜色/i.test(sem), label: '状态→颜色映射已声明', gap: 'UI detail 缺状态→颜色映射' },
      { ok: /command|命令|button|按钮/i.test(sem), label: '命令按钮可见性/二次确认已声明', gap: 'UI detail 缺命令按钮可见性/二次确认声明' },
      { ok: /list|列表|sort|排序|filter|过滤/i.test(sem), label: '列表列/排序/过滤已声明', gap: 'UI detail 缺列表列/排序/过滤声明' },
    ];
    for (const c of checks) {
      items.push({ group: 'frontend', ok: c.ok, label: c.label, detail: c.ok ? undefined : c.gap });
      if (!c.ok) frontendGaps.push(c.gap);
    }
    items.push({ group: 'frontend', ok: true, label: '呈现层已标记为框架相关（重放时允许重新诠释）' });
  } else {
    frontendGaps.push('缺字段→控件映射', '缺状态→颜色映射', '缺命令按钮可见性/二次确认声明');
  }

  // 架构缺口
  const arch = manifest.architecture;
  const mod = arch?.modules.find(m => m.owns.includes(entity));
  items.push({ group: 'arch', ok: !!mod, label: '模块归属明确', detail: mod ? `归属模块 ${mod.name}` : '实体未归属任何模块' });
  if (!mod) archGaps.push(`实体 ${entity} 未归属模块`);
  const agg = arch?.crossAggregate.filter(c => c.from === entity || c.to === entity) ?? [];
  items.push({
    group: 'arch', ok: propertyDeclared(spec, arch?.crossAggregate.map(c => `${c.from}->${c.to}`) ?? []) || agg.length > 0,
    label: '跨聚合交互已声明', detail: agg.length ? agg.map(c => `${c.from}->${c.to}`).join(', ') : '无跨聚合交互声明',
  });
  if (spec && spec.sideEffects.length && !spec.sideEffects.every(r => (arch?.crossAggregate ?? []).some(c => `${c.from}->${c.to}` === r))) {
    archGaps.push('存在未声明的跨聚合交互');
  }
  for (const c of agg) {
    const okTx = !!c.txBoundary;
    items.push({ group: 'arch', ok: okTx, label: `跨聚合 ${c.from}->${c.to} 事务边界`, detail: okTx ? `txBoundary: ${c.txBoundary}` : '缺事务边界声明（outbox/一致性/崩溃恢复）' });
    if (!okTx) archGaps.push(`跨聚合 ${c.from}->${c.to} 缺事务边界声明`);
  }
  const cyc = input.issues?.filter(i => i.ruleId === 'R-ARCH-01') ?? [];
  items.push({ group: 'arch', ok: cyc.length === 0, label: '模块依赖无环（R-ARCH-01）', detail: cyc.length ? cyc.map(c => c.message).join('; ') : undefined });
  if (cyc.length) archGaps.push(...cyc.map(c => c.message));

  const gaps = [...backendGaps, ...frontendGaps, ...archGaps];
  return {
    entity,
    backendGaps,
    frontendGaps,
    archGaps,
    items,
    tensions: tensionDetails.map(d => ({ rule: d.name, note: d.tension! })),
    pass: gaps.length === 0,
  };
}

function propertyDeclared(spec: ParsedSpec | undefined, declared: string[]): boolean {
  if (!spec || !spec.sideEffects.length) return true;
  return spec.sideEffects.every(r => declared.includes(r));
}
