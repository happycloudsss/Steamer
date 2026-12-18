import type { EntityProgress, SyncRecord } from './types.js';

/** 有代码 ≠ 同步的唯一判据：实现文件内嵌 @specHash 与当前 spec 哈希比对 */
export function decideSync(e: EntityProgress, curSpecHash: string): SyncRecord {
  const impls = Object.values(e.impl).filter(i => i.path);
  if (!impls.length) return { state: 'absent' };
  const withHash = impls.filter(i => i.specHashAtGen);
  if (!withHash.length) return { state: 'unknown', currentSpecHash: curSpecHash };
  const stale = withHash.find(i => i.specHashAtGen !== curSpecHash);
  if (stale) {
    return {
      state: 'stale',
      reason: 'spec 改于 impl 之后',
      currentSpecHash: curSpecHash,
      specHashAtGen: stale.specHashAtGen,
    };
  }
  return {
    state: 'done',
    currentSpecHash: curSpecHash,
    specHashAtGen: withHash[0].specHashAtGen,
  };
}

export function syncOfImpl(rec: { specHashAtGen?: string }, curSpecHash: string): 'synced' | 'stale' | 'unknown' {
  if (!rec.specHashAtGen) return 'unknown';
  return rec.specHashAtGen === curSpecHash ? 'synced' : 'stale';
}
