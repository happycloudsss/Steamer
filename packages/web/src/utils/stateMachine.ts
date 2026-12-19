export interface SmTransitionLike {
  action: string;
  from: string;
  to: string;
}

export function baseTransitionKey(t: { from: string; action: string }): string {
  return `${t.from}|${t.action}`;
}

/**
 * 连线 id：以 from+action 为唯一键；同一 from+action 出现多条（冲突转移）时追加 to，
 * 仍重复时追加序号，保证每条转移都可独立选中/编辑。
 */
export function transitionKeys(transitions: SmTransitionLike[]): string[] {
  const counts = new Map<string, number>();
  for (const t of transitions) {
    const base = baseTransitionKey(t);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return transitions.map(t => {
    const base = baseTransitionKey(t);
    let key = (counts.get(base) ?? 0) > 1 ? `${base}|${t.to}` : base;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) key = `${key}|${n}`;
    return key;
  });
}
