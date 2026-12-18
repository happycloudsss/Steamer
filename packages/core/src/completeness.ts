import type { ImplRecord } from './types.js';

export interface Coverage {
  commands?: string[];
  invariants?: string[];
}

/** 双维度之 completeness：none / partial / complete / unknown（确定性） */
export function decideCompleteness(rec: {
  hasImplFile: boolean;
  testResult?: { total: number; passed: number };
  declaredCoverage?: Coverage;
  specDeclared?: Coverage;
}): ImplRecord['completeness'] {
  if (!rec.hasImplFile) return 'none';
  const testAllPass = !!rec.testResult && rec.testResult.total > 0 && rec.testResult.passed >= rec.testResult.total;
  const covComplete = coverageEquals(rec.declaredCoverage, rec.specDeclared);
  if (testAllPass && covComplete) return 'complete';
  if (!rec.testResult && !rec.declaredCoverage) return 'unknown';
  return 'partial';
}

export function coverageEquals(declared?: Coverage, spec?: Coverage): boolean {
  if (!spec) return false;
  const dCmd = new Set(declared?.commands ?? []);
  const dInv = new Set(declared?.invariants ?? []);
  return (spec.commands ?? []).every(c => dCmd.has(c)) && (spec.invariants ?? []).every(i => dInv.has(i));
}

export function rollupCompleteness(list: ImplRecord['completeness'][]): ImplRecord['completeness'] {
  const rank = { none: 0, unknown: 1, partial: 2, complete: 3 } as const;
  if (list.length === 0) return 'none';
  return list.reduce((a, b) => (rank[a] <= rank[b] ? a : b));
}
