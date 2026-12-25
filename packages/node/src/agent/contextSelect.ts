import type { ArchRecord, DetailRecord, Manifest, ParsedSpec } from '@steamer/core';
import type { DetailSlice, Intent } from './types.js';

export function detailLevelFor(intent: Intent): 'full' | 'summary' {
  if (intent === 'replay-entity' || intent === 'gen-impl' || intent === 'revise-detail' || intent === 'gen-pseudo' || intent === 'resolve-tension' || intent === 'gen-ddl') return 'full';
  return 'summary';
}

function detailBody(root: string, path: string, read: (p: string) => string): string {
  try { return read(path); } catch { return ''; }
}

/** bindsTo 直达选片（1~2 跳）；默认摘要级；UI 只带交互语义层 */
export function selectDetails(
  root: string,
  m: Manifest,
  entity: string | undefined,
  opts: { level: 'full' | 'summary'; intent: Intent; read: (p: string) => string },
): DetailSlice[] {
  const out: DetailSlice[] = [];
  const details = Object.values(m.details);
  const intent = opts.intent;
  if (intent === 'gen-preview') {
    for (const d of details.filter(x => x.kind === 'ui' && (!entity || x.bindsTo.includes(entity)))) {
      out.push({
        name: d.name, kind: d.kind, level: 'full', layer: 'interaction',
        content: d.layers?.semantic ?? d.summary ?? '', path: d.path,
      });
    }
    return out;
  }
  const related = details.filter(d => entity ? d.bindsTo.includes(entity) || d.path === entity : true);
  // 1~2 跳：同 bindsTo 的共绑 detail 已在 related；不递归更多
  for (const d of related) {
    const wantsUiPresentation = intent === 'gen-impl' && d.kind === 'ui';
    if (d.kind === 'ui') {
      if (opts.level === 'full' && (intent === 'revise-detail' || intent === 'replay-entity')) {
        // 后端重放不带呈现层；仅 revise-detail 可全文
        if (intent === 'revise-detail') {
          out.push({ name: d.name, kind: d.kind, level: 'full', content: detailBody(root, d.path, opts.read), path: d.path });
        } else {
          out.push({
            name: d.name, kind: d.kind, level: 'full', layer: 'interaction',
            content: d.layers?.semantic ?? d.summary ?? '', path: d.path,
          });
        }
      } else if (intent === 'revise-detail' && entity && d.path === entity) {
        out.push({ name: d.name, kind: d.kind, level: 'full', content: detailBody(root, d.path, opts.read), path: d.path });
      } else {
        out.push({
          name: d.name, kind: d.kind, level: 'summary',
          content: d.summary ?? d.layers?.semantic?.slice(0, 200) ?? '', path: d.path,
          layer: wantsUiPresentation ? 'interaction' : undefined,
        });
      }
      continue;
    }
    if (intent === 'revise-detail' && entity && d.path === entity) {
      out.push({ name: d.name, kind: d.kind, level: 'full', content: detailBody(root, d.path, opts.read), path: d.path });
    } else if (opts.level === 'full') {
      out.push({ name: d.name, kind: d.kind, level: 'full', content: detailBody(root, d.path, opts.read), path: d.path });
    } else {
      out.push({ name: d.name, kind: d.kind, level: 'summary', content: d.summary ?? '', path: d.path });
    }
  }
  return out;
}

export function summarizeSpec(spec: ParsedSpec | undefined): string {
  if (!spec) return '';
  return [
    `# ${spec.name}`,
    spec.summary ?? '',
    `状态: ${spec.states.map(s => s.name).join(', ')} (initial: ${spec.initial})`,
    `属性: ${spec.attributes.map(a => a.name).join(', ')}`,
    `不变式: ${spec.invariants.map(i => `${i.id}: ${i.expr}`).join('; ')}`,
    `转移: ${spec.transitions.map(t => `${t.action}: ${t.from}->${t.to}`).join('; ')}`,
  ].filter(Boolean).join('\n');
}

/** 架构切片：单实体只带所属模块+相关跨聚合；跨实体才带全图；txBoundary 仅在写类重放时注入 */
export function selectArchSlice(
  arch: ArchRecord | undefined,
  o: { scope: 'entity' | 'cross'; entity?: string; level: 'full' | 'summary'; withTx: boolean },
): ContextPacketArch | undefined {
  if (!arch) return undefined;
  const ent = o.entity;
  if (o.scope === 'entity' && ent) {
    const mods = arch.modules.filter(x => x.owns.includes(ent));
    const names = new Set(mods.flatMap(x => x.dependsOn));
    return {
      modules: arch.modules
        .filter(x => names.has(x.name) || x.owns.includes(ent))
        .map(x => ({ name: x.name, owns: x.owns, dependsOn: x.dependsOn })),
      crossAggregate: arch.crossAggregate
        .filter(c => c.from === ent || c.to === ent)
        .map(c => ({ from: c.from, to: c.to, txBoundary: o.withTx ? c.txBoundary : undefined, adr: c.adr })),
      adr: (arch.adr ?? []).map(a => ({ id: a.id, title: a.title, level: o.level === 'full' && (arch.adr ?? []).length <= 5 ? 'full' : 'summary' as const })),
    };
  }
  return {
    modules: arch.modules.map(x => ({ name: x.name, owns: x.owns, dependsOn: x.dependsOn })),
    crossAggregate: arch.crossAggregate,
    adr: (arch.adr ?? []).map(a => ({ id: a.id, title: a.title, level: 'summary' as const })),
  };
}

export interface ContextPacketArch {
  modules?: { name: string; owns: string[]; dependsOn: string[] }[];
  crossAggregate?: { from: string; to: string; txBoundary?: string; adr?: string }[];
  adr?: { id: string; title: string; level: 'full' | 'summary' }[];
}

export function matchAnnTarget(a: any, o: { entity?: string; intent: string }): boolean {
  if (a.pinned) return true;
  if (o.entity && (a.target?.ref === o.entity || String(a.target?.ref ?? '').startsWith(o.entity + '.'))) return true;
  return a.tags?.includes('blocked') || a.tags?.includes('decision-pending');
}

export function detailToSummary(d: DetailRecord): string {
  return d.summary ?? d.tension ?? d.name;
}
