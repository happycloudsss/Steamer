import { mkdirSync } from 'node:fs';
import { rebuildIndexData, runLint, type LintIssue, type Manifest } from '@steamer/core';
import { scan } from './scan.js';
import { withRefreshLock } from './lock.js';
import { openDb, writeManifestToDb, exportShards, readManifestFromDb, writeLintIssues } from './sqlite.js';
import { buildLintContext } from './indexReader.js';
import { emitEvent } from './events.js';

export interface RefreshDiagnostic {
  ruleId: string;
  level: string;
  target: string;
  message: string;
}

export interface RefreshResult {
  refreshed: boolean;
  skipped?: boolean;
  version: number;
  stale: number;
  lint: { red: number; yellow: number; suggest: number };
  manifest?: Manifest;
  issues?: LintIssue[];
  diagnostics: RefreshDiagnostic[];
}

function normalizeDiagnostic(raw: any): RefreshDiagnostic | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') return { ruleId: 'R-REFRESH', level: 'error', target: '', message: raw };
  const ruleId = String(raw.ruleId ?? raw.rule ?? raw.id ?? 'R-REFRESH');
  const level = String(raw.level ?? 'error');
  const target = String(raw.target ?? '');
  const message = String(raw.message ?? '');
  if (!ruleId && !message) return undefined;
  return { ruleId, level, target, message };
}

function dedupeDiagnostics(list: RefreshDiagnostic[]): RefreshDiagnostic[] {
  const seen = new Set<string>();
  const out: RefreshDiagnostic[] = [];
  for (const d of list) {
    const key = `${d.ruleId}\u0000${d.target}\u0000${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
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
 * 崩溃不留半成品；锁被占用返回 refreshed:false, skipped:true；
 * 刷新内部异常原样抛出（不再吞错），由调用方显式处理。
 */
export async function refresh(root: string, opts: { silent?: boolean } = {}): Promise<RefreshResult> {
  mkdirSync(`${root}/.steamer`, { recursive: true });
  let result: RefreshResult = { refreshed: false, version: 0, stale: 0, lint: { red: 0, yellow: 0, suggest: 0 }, diagnostics: [] };
  const lockPath = `${root}/.steamer/.refresh.lock`;
  const ran = await withRefreshLock(lockPath, async () => {
    const facts = scan(root);
    const rebuilt = rebuildIndexData({
      specs: facts.specs,
      details: facts.details,
      pseudos: facts.pseudos,
      impls: facts.impls,
      archFiles: facts.archFiles,
      adrFiles: facts.adrFiles,
      schemaModels: facts.schemaModels,
      schemaConventions: facts.schemaConventions,
      ddlFiles: facts.ddlFiles,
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
        schemaModels: facts.schemaModels, schemaConventions: facts.schemaConventions,
        ddlFiles: facts.ddlFiles,
      });
      const issues = await runLint(loaded.ctx);
      const counts = lintCounts(issues);
      writeLintIssues(db, issues);
      // N1：refresh 永不因单个文件失败；解析/重复等诊断随结果返回（rebuild 诊断 + lint error）
      const diagnostics: RefreshDiagnostic[] = [];
      for (const raw of ((rebuilt as any).diagnostics ?? []) as any[]) {
        const d = normalizeDiagnostic(raw);
        if (d) diagnostics.push(d);
      }
      for (const i of issues) {
        if (i.level === 'error') {
          diagnostics.push({ ruleId: i.ruleId, level: i.level, target: i.target, message: i.message });
        }
      }
      const dedupedDiagnostics = dedupeDiagnostics(diagnostics);
      const stale = Object.values(manifest.entities).filter(e => e.sync.state === 'stale').length;
      result = { refreshed: true, version, stale, lint: counts, manifest, issues, diagnostics: dedupedDiagnostics };
      if (!opts.silent) {
        emitEvent('index.updated', { version, stale, lint: counts, updatedAt: manifest.updatedAt });
      }
    } finally {
      db.close();
    }
  });
  if (!ran) return { ...result, skipped: true };
  return result;
}
