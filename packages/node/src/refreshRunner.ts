import { mkdirSync } from 'node:fs';
import { rebuildIndexData, runLint, type LintIssue, type Manifest } from '@steamer/core';
import { scan } from './scan.js';
import { withRefreshLock } from './lock.js';
import { openDb, writeManifestToDb, exportShards, getIndexVersion, readManifestFromDb, writeLintIssues } from './sqlite.js';
import { buildLintContext } from './indexReader.js';
import { emitEvent } from './events.js';

export interface RefreshResult {
  refreshed: boolean;
  version: number;
  stale: number;
  lint: { red: number; yellow: number; suggest: number };
  manifest?: Manifest;
  issues?: LintIssue[];
}

export function lintCounts(issues: LintIssue[]): { red: number; yellow: number; suggest: number } {
  return {
    red: issues.filter(i => i.level === 'error').length,
    yellow: issues.filter(i => i.level === 'warn').length,
    suggest: issues.filter(i => i.level === 'suggestion').length,
  };
}

/**
 * 全量 refresh：单飞锁 + scan + core 纯重建 + SQLite 事务 + 分片原子导出 + SSE 广播。
 * 崩溃不留半成品；锁被占用则跳过（返回 refreshed:false）。
 */
export async function refresh(root: string, opts: { silent?: boolean } = {}): Promise<RefreshResult> {
  mkdirSync(`${root}/.steamer`, { recursive: true });
  let result: RefreshResult = { refreshed: false, version: 0, stale: 0, lint: { red: 0, yellow: 0, suggest: 0 } };
  const lockPath = `${root}/.steamer/.refresh.lock`;
  await withRefreshLock(lockPath, async () => {
    const facts = scan(root);
    const rebuilt = rebuildIndexData({
      specs: facts.specs,
      details: facts.details,
      pseudos: facts.pseudos,
      impls: facts.impls,
      archFiles: facts.archFiles,
      adrFiles: facts.adrFiles,
      now: () => new Date().toISOString(),
    });
    const manifest = rebuilt.manifest;
    const db = openDb(`${root}/.steamer/index.db`);
    try {
      const version = writeManifestToDb(db, manifest, rebuilt.parsedSpecs);
      exportShards(root, manifest);
      // 基于已落库 manifest 计算 lint（与 refresh 同一份解析结果），落 lint_issues 供 /api/lint 只读查询
      const dbBack = readManifestFromDb(db);
      const loaded = buildLintContext(root, dbBack, {
        specs: facts.specs, details: facts.details, pseudos: facts.pseudos,
        impls: facts.impls, archFiles: facts.archFiles, adrFiles: facts.adrFiles,
      });
      const issues = await runLint(loaded.ctx);
      const counts = lintCounts(issues);
      writeLintIssues(db, issues);
      const stale = Object.values(manifest.entities).filter(e => e.sync.state === 'stale').length;
      result = { refreshed: true, version, stale, lint: counts, manifest, issues };
      if (!opts.silent) {
        emitEvent('index.updated', { version, stale, lint: counts, updatedAt: manifest.updatedAt });
      }
      void getIndexVersion;
    } finally {
      db.close();
    }
  });
  return result;
}
