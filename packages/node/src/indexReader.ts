import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import {
  hashContent, parseDetailFile, parsePostgresDdl, parseSchemaConventions, parseSchemaModel, parseSpecFile, runLint,
  type LintContext, type LintIssue, type Manifest, type ParsedDetail, type ParsedSpec,
  type PreflightResult, computePreflight,
} from '@steamer/core';
import { openDb, openReadonlyDb, readManifestFromDb, getIndexVersion, getMeta } from './sqlite.js';
import { scan, type ScanResult } from './scan.js';

export function ensureSteamerDb(root: string) {
  const db = openDb(`${root}/.steamer/index.db`);
  return db;
}

export function manifestExists(root: string): boolean {
  return existsSync(`${root}/.steamer/index.db`);
}

export function loadManifest(root: string): Manifest | null {
  if (!manifestExists(root)) return null;
  const db = openReadonlyDb(`${root}/.steamer/index.db`);
  try {
    const m = readManifestFromDb(db);
    if (!Object.keys(m.entities).length && !m.updatedAt) return null;
    return m;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export function loadIndexMeta(root: string): { version: number; updatedAt: string } {
  if (!manifestExists(root)) return { version: 0, updatedAt: '' };
  const db = openReadonlyDb(`${root}/.steamer/index.db`);
  try {
    return { version: getIndexVersion(db), updatedAt: getMeta(db, 'updatedAt') ?? '' };
  } finally {
    db.close();
  }
}

export interface LoadedContext {
  manifest: Manifest;
  specs: ParsedSpec[];
  details: ParsedDetail[];
  scanResult: ScanResult;
  ctx: LintContext;
}

export function safeResolve(root: string, rel: string): string {
  const cleaned = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const full = resolve(root, cleaned);
  const relCheck = relative(resolve(root), full);
  if (relCheck.startsWith('..') || relCheck.includes(':')) throw new Error(`非法路径: ${rel}`);
  return full;
}

export function buildLintContext(root: string, manifestOverride?: Manifest, scanOverride?: ScanResult): LoadedContext {
  const scanResult = scanOverride ?? scan(root);
  const specs = scanResult.specs.map(parseSpecFile).sort((a, b) => a.name.localeCompare(b.name));
  const details = scanResult.details.map(parseDetailFile).sort((a, b) => a.name.localeCompare(b.name));
  const schemaModels = (scanResult.schemaModels ?? []).map(parseSchemaModel)
    .sort((a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
  const schemaConventions = scanResult.schemaConventions ? parseSchemaConventions(scanResult.schemaConventions) : undefined;
  const ddlFiles = (scanResult.ddlFiles ?? []).map(parsePostgresDdl)
    .sort((a, b) => a.path.localeCompare(b.path));
  const manifest = manifestOverride ?? loadManifest(root) ?? emptyManifest();
  const ctx: LintContext = {
    manifest,
    specs,
    details,
    schemaModels,
    schemaConventions,
    ddlFiles,
    repoRoot: root,
    readFile: (p: string) => readFileSync(safeResolve(root, p), 'utf8'),
    fileExists: (p: string) => {
      try { return existsSync(safeResolve(root, p)); } catch { return false; }
    },
    hash: (p: string) => {
      const full = safeResolve(root, p);
      if (!existsSync(full)) throw new Error(`not found: ${p}`);
      return hashContent(readFileSync(full, 'utf8'));
    },
  };
  return { manifest, specs, details, scanResult, ctx };
}

export function emptyManifest(): Manifest {
  return {
    version: 1, updatedAt: '', schemaVersion: 1,
    pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'],
    stacks: [], entities: {}, details: {}, relations: [],
  };
}

export async function lintRoot(root: string, manifestOverride?: Manifest): Promise<{ issues: LintIssue[]; loaded: LoadedContext }> {
  const loaded = buildLintContext(root, manifestOverride);
  const issues = await runLint(loaded.ctx);
  return { issues, loaded };
}

export function preflightFor(root: string, entity: string, manifest?: Manifest, issues?: LintIssue[]): PreflightResult {
  const loaded = buildLintContext(root, manifest);
  return computePreflight({
    manifest: loaded.manifest,
    entity,
    specs: loaded.specs,
    issues,
    detailMap: loaded.manifest.details,
  });
}

export function timestampOf(root: string, rel: string): string | undefined {
  try { return statSync(safeResolve(root, rel)).mtime.toISOString(); } catch { return undefined; }
}
