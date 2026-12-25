import type {
  ArchLane, DetailRecord, EntityProgress, FrontendLane, ImplRecord, ImplSource, LintLevel, Manifest,
  ParsedDetail, ParsedSpec, RelationEdge, SourceFile,
} from './types.js';
import { hashContent } from './hash.js';
import { entityNameOf, parseArchitecture, parseDetailFile, parseSpecFile, detailToRecord } from './parse.js';
import { decideSync, syncOfImpl } from './sync.js';
import { decideCompleteness } from './completeness.js';
import { parseRelations } from './relations.js';
import { findCycles } from './graph.js';

export interface RefreshInput {
  specs: SourceFile[];
  details: SourceFile[];
  pseudos: SourceFile[];
  impls: ImplSource[];
  archFiles: SourceFile[];
  adrFiles: SourceFile[];
  schemaModels?: SourceFile[];
  schemaConventions?: SourceFile;
  ddlFiles?: SourceFile[];
  now: () => string;
}

export interface IndexDiagnostic {
  ruleId: string;
  level: LintLevel;
  target: string;
  message: string;
}

export interface RebuildResult {
  manifest: Manifest;
  parsedSpecs: ParsedSpec[];
  parsedDetails: ParsedDetail[];
  diagnostics: IndexDiagnostic[];
}

const PIPELINE = ['spec', 'pseudo', 'impl', 'test', 'sync'] as const;

function maxMtime(files: { mtime?: string }[], fallback: string): string {
  const times = files.map(f => f.mtime).filter(Boolean).sort();
  return times.length ? times[times.length - 1]! : fallback;
}

export type MatchableFile = { path: string; content?: string; declaredEntity?: string };

export function parseDeclaredEntity(content: string | undefined): string | undefined {
  if (!content) return undefined;
  return content.match(/@entity\s+([A-Za-z_][\w-]*)/)?.[1];
}

function nameTokens(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9\u4e00-\u9fa5]+/)
    .filter(Boolean)
    .map(x => x.toLowerCase());
}

function fileStem(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? '';
  return file.replace(/\.[^.]+$/, '');
}

/**
 * 文件归属实体（scan 与写回共用）：
 * 1) 显式 @entity / declaredEntity 优先；
 * 2) 无显式声明时不做后缀 token 匹配：仅接受“归一化文件名 == 归一化实体名”
 *    或“文件名首 token == 实体名（大小写不敏感）”。
 */
export function matchEntity(file: MatchableFile, name: string): boolean {
  const declared = file.declaredEntity ?? parseDeclaredEntity(file.content);
  if (declared) return declared === name;
  const fileTokens = nameTokens(fileStem(file.path));
  const entityTokens = nameTokens(name);
  if (!fileTokens.length || !entityTokens.length) return false;
  const entityNorm = entityTokens.join('');
  if (fileTokens.join('') === entityNorm) return true;
  return fileTokens[0] === entityNorm || fileTokens[0] === name.trim().toLowerCase();
}

function duplicateGroups(items: { name: string; path: string }[]): { name: string; paths: string[] }[] {
  const byName = new Map<string, string[]>();
  for (const it of items) {
    const list = byName.get(it.name) ?? [];
    list.push(it.path || it.name);
    byName.set(it.name, list);
  }
  return [...byName.entries()]
    .filter(([, paths]) => paths.length > 1)
    .map(([name, paths]) => ({ name, paths: paths.slice().sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function firstByName<T extends { name: string; path: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    if (seen.has(it.name)) continue;
    seen.add(it.name);
    out.push(it);
  }
  return out;
}

export function rebuildIndexData(inp: RefreshInput): RebuildResult {
  const fallbackNow = inp.now();
  const parsedSpecs = inp.specs
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(parseSpecFile);
  const parsedDetails = inp.details
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(parseDetailFile);

  // 重名时不抛错、不互相覆盖：按路径排序后第一个生效；parsedSpecs/parsedDetails 仍保留全部供 lint 诊断
  const uniqueSpecs = firstByName(parsedSpecs);
  const uniqueDetails = firstByName(parsedDetails);
  const diagnostics: IndexDiagnostic[] = [];
  for (const g of duplicateGroups(parsedSpecs)) {
    diagnostics.push({
      ruleId: 'R-DUP-02', level: 'error', target: g.name,
      message: `重复的实体名: ${g.name}（${g.paths.join(', ')}）`,
    });
  }
  for (const g of duplicateGroups(parsedDetails)) {
    diagnostics.push({
      ruleId: 'R-DUP-02', level: 'error', target: `details/${g.name}`,
      message: `重复的 detail 名: ${g.name}（${g.paths.join(', ')}）`,
    });
  }

  const entities: Record<string, EntityProgress> = {};
  const details: Record<string, DetailRecord> = {};
  for (const d of uniqueDetails) details[d.name] = { ...detailToRecord(d), path: d.path };
  const entityNames = uniqueSpecs.map(s => s.name).sort();
  const architecture = parseArchitecture(inp.archFiles, inp.adrFiles, entityNames);
  // 实体归属兜底：architecture 缺失时用 spec frontmatter.context
  for (const s of uniqueSpecs) {
    if (!architecture.entityContext[s.name] && s.context) architecture.entityContext[s.name] = s.context;
  }

  // 架构泳道循环检测
  const depGraph = new Map(architecture.modules.map(m => [m.name, m.dependsOn]));
  const cycles = findCycles(depGraph);
  const hasCycle = cycles.length > 0;

  for (const spec of uniqueSpecs) {
    const mtime = inp.specs.find(f => f.path === spec.path)?.mtime;
    const curHash = hashContent(spec.raw);
    const ep: EntityProgress = {
      spec: {
        state: spec.version?.includes('draft') ? 'draft' : 'done',
        version: spec.version ?? 'v1',
        path: spec.path,
        updatedAt: mtime ?? fallbackNow,
      },
      pseudo: { state: 'absent' },
      impl: {},
      test: { state: 'absent' },
      sync: { state: 'absent' },
      fe: blankFe(),
      arch: blankArch(),
      owner: spec.owner,
      context: architecture.entityContext[spec.name] ?? spec.context,
      tags: spec.tags ?? [],
      ui: spec.ui !== false,
      summary: spec.summary,
    };

    // pseudo
    const pseudoFile = inp.pseudos.find(f => matchEntity(f, spec.name));
    if (pseudoFile) {
      ep.pseudo = { state: pseudoFile.content.trim() ? 'done' : 'draft', path: pseudoFile.path, updatedAt: pseudoFile.mtime };
    }

    // impl
    const specDeclared = {
      commands: spec.transitions.map(t => t.action),
      invariants: spec.invariants.map(i => i.id),
    };
    for (const impl of inp.impls.filter(f => matchEntity(f, spec.name))) {
      const key = `${impl.side}:${impl.stack}`;
      const rec: ImplRecord = {
        side: impl.side,
        stack: impl.stack,
        path: impl.path,
        codeHash: hashContent(impl.content),
        specHashAtGen: impl.specHashAtGen,
        updatedAt: impl.mtime,
        declaredCoverage: impl.declaredCoverage,
        testResult: impl.testResult,
        sync: syncOfImpl(impl, curHash),
        completeness: decideCompleteness({
          hasImplFile: true,
          testResult: impl.testResult,
          declaredCoverage: impl.declaredCoverage,
          specDeclared,
        }),
      };
      // 同一 key 多文件时保留主文件（路径最短/字典序首）
      if (!ep.impl[key] || (rec.path ?? '') < (ep.impl[key].path ?? '')) ep.impl[key] = rec;
      if (impl.side === 'frontend') {
        ep.fe!.impl = { state: 'done', path: impl.path, updatedAt: impl.mtime };
        if (impl.testResult) {
          const pass = impl.testResult.passed >= impl.testResult.total && impl.testResult.total > 0;
          ep.fe!.test = {
            state: pass ? 'done' : 'stale',
            path: impl.path,
            lastRun: impl.testResult.lastRunAt,
            passRate: impl.testResult.total ? impl.testResult.passed / impl.testResult.total : undefined,
          };
        }
      }
    }

    // 后端测试汇总
    const backendImpls = Object.values(ep.impl).filter(i => i.side === 'backend');
    const withTests = backendImpls.filter(i => i.testResult);
    if (withTests.length) {
      const total = withTests.reduce((a, i) => a + (i.testResult!.total ?? 0), 0);
      const passed = withTests.reduce((a, i) => a + (i.testResult!.passed ?? 0), 0);
      const lastRun = withTests.map(i => i.testResult!.lastRunAt).filter(Boolean).sort().pop();
      ep.test = {
        state: total > 0 && passed >= total ? 'done' : 'stale',
        contractPass: total > 0 && passed >= total,
        total, passed, lastRun,
      };
    }

    // sync 裁定
    ep.sync = decideSync(ep, curHash);
    if (ep.sync.state === 'stale') ep.staleReason = ep.sync.reason;

    // 前端泳道：ui detail 是否存在
    const uiDetails = Object.values(details).filter(d => d.kind === 'ui' && d.bindsTo.includes(spec.name));
    if (uiDetails.length) {
      const allFinal = uiDetails.every(d => d.status === 'final');
      ep.fe!.uiDetail = {
        state: allFinal ? 'done' : 'draft',
        path: uiDetails[0].path,
        updatedAt: maxMtime(inp.details, fallbackNow),
      };
    }

    // 架构泳道
    const owned = architecture.modules.some(m => m.owns.includes(spec.name));
    if (inp.archFiles.length && architecture.modules.length) {
      ep.arch!.design = { state: owned ? 'done' : 'draft', path: inp.archFiles[0].path, updatedAt: maxMtime(inp.archFiles, fallbackNow) };
      ep.arch!.impl = { state: backendImpls.length || ep.fe!.impl.state === 'done' ? 'done' : 'absent' };
      ep.arch!.check = { state: hasCycle ? 'blocked' : owned ? 'done' : 'absent', depCycle: hasCycle };
    }

    entities[spec.name] = ep;
  }

  const relations: RelationEdge[] = parseRelations(uniqueSpecs, details, entityNames);
  const allFiles = [
    ...inp.specs, ...inp.details, ...inp.pseudos, ...inp.impls, ...inp.archFiles, ...inp.adrFiles,
    ...(inp.schemaModels ?? []), ...(inp.schemaConventions ? [inp.schemaConventions] : []),
    ...(inp.ddlFiles ?? []),
  ];
  const manifest: Manifest = {
    version: 1,
    updatedAt: maxMtime(allFiles, fallbackNow),
    schemaVersion: 1,
    pipeline: [...PIPELINE],
    stacks: [...new Set(inp.impls.map(i => i.stack))].sort(),
    entities,
    details,
    relations,
    architecture,
  };
  return { manifest, parsedSpecs, parsedDetails, diagnostics };
}

export function rebuildIndex(inp: RefreshInput): Manifest {
  return rebuildIndexData(inp).manifest;
}

function blankFe(): FrontendLane {
  return { uiDetail: { state: 'absent' }, impl: { state: 'absent' }, test: { state: 'absent' } };
}

function blankArch(): ArchLane {
  return { design: { state: 'absent' }, impl: { state: 'absent' }, check: { state: 'absent' } };
}

export { entityNameOf };
