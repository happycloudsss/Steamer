import type { DetailRecord, ParsedSpec, RelationEdge } from './types.js';

/**
 * 实体关联边（refresh 派生、只读）：
 * 1) 只读 spec 的关联声明（逻辑外键 / 聚合引用）与 detail.bindsTo；
 * 2) 输出只进 SQLite 索引，绝不反向写 specs/；
 * 3) 目标按大小写不敏感解析到规范实体名，未知名丢弃（由 R-LINK-02 报告）；
 * 4) 三类边排序去重，保证确定性。
 */
export function parseRelations(
  specs: ParsedSpec[],
  details: Record<string, DetailRecord>,
  knownEntities: string[],
): RelationEdge[] {
  const out: RelationEdge[] = [];
  const exact = new Set(knownEntities);
  const byLower = new Map<string, string>();
  for (const n of [...knownEntities].sort((a, b) => a.localeCompare(b))) {
    const k = n.toLowerCase();
    if (!byLower.has(k)) byLower.set(k, n);
  }
  const resolve = (name: string | undefined): string | undefined => {
    if (!name) return undefined;
    if (exact.has(name)) return name;
    return byLower.get(name.toLowerCase());
  };
  for (const s of specs) {
    const from = resolve(s.name) ?? s.name;
    for (const r of s.relations) {
      if (!r.to) continue;
      const to = resolve(r.to);
      if (!to || to === from) continue;
      out.push({ from, to, kind: r.kind, field: r.field });
    }
  }
  // bindsTo：同一 detail 绑定到多个实体 → 共绑定边（节点仍只含实体）
  for (const d of Object.values(details)) {
    if (d.bindsTo.length < 2) continue;
    const es: string[] = [];
    for (const b of d.bindsTo) {
      const c = resolve(b);
      if (c && !es.includes(c)) es.push(c);
    }
    for (let i = 0; i < es.length; i++) {
      for (let j = i + 1; j < es.length; j++) {
        out.push({ from: es[i], to: es[j], kind: 'bindsTo', field: d.path });
      }
    }
  }
  return out
    .filter(e => e.from && e.to && e.from !== e.to)
    .filter((e, i, a) => a.findIndex(x => x.from === e.from && x.to === e.to && x.kind === e.kind && (x.field ?? '') === (e.field ?? '')) === i)
    .sort((a, b) => (a.from + a.kind + a.to + (a.field ?? '')).localeCompare(b.from + b.kind + b.to + (b.field ?? '')));
}
