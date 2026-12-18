import { existsSync, readFileSync } from 'node:fs';
import {
  parseSpecFile, type Manifest, type ParsedSpec, type LintIssue,
} from '@steamer/core';
import { STABLE_SYSTEM_HEAD } from './cacheHead.js';
import {
  detailLevelFor, matchAnnTarget, selectArchSlice, selectDetails, summarizeSpec,
} from './contextSelect.js';
import type { ContextPacket, ContextTarget, Intent } from './types.js';
import { loadManifest, buildLintContext, lintRoot, safeResolve } from '../indexReader.js';
import { loadAnnotations } from '../annotations.js';
import { readProjectConfig } from '../projectConfig.js';
import { runLint } from '@steamer/core';

export function constraintsFor(intent: Intent, t: ContextTarget): string {
  const table: Record<string, string> = {
    'replay-entity': `只改 src/${t.stack ?? 'python'}/，不动 specs/；完成后在各实现文件头写 // @specHash <当前spec哈希>`,
    'gen-impl': `基于伪代码生成 ${t.stack ?? 'python'} 实现，不改 spec；产物放 src/${t.stack ?? 'python'}/，写 @specHash 标记`,
    'gen-pseudo': `仅生成/更新 assets/pdl/${t.entity ?? ''}.pdl.md，不改 spec`,
    'revise-detail': `修订 detail ${t.detail ?? ''}，保留「为什么」论证，标 status`,
    'resolve-tension': `对矛盾给出定稿建议，不改 spec（交人拍板）`,
    'chat': `只回答，不落盘`,
    'lint-semantic': `只输出 suggestion（含 confidence），不落盘`,
    'lint-fix': `只修复 lint 报错片段，不动其余语义`,
    'gen-preview': `仅生成一次性前端预览草稿到 .steamer/sandbox/${t.path ?? 'preview'}/；只画效果、不做业务判定；不改 specs/ details/ architecture/ adr/ src/；不写 index.db`,
  };
  return table[intent] ?? '只按约束执行';
}

export function outputFor(intent: Intent, t: ContextTarget): string[] {
  const table: Record<string, string[]> = {
    'replay-entity': [`src/${t.stack ?? 'python'}/${(t.entity ?? '').toLowerCase()}.${t.stack === 'ts' ? 'ts' : t.stack === 'python' ? 'py' : 'ts'}`],
    'gen-impl': [`src/${t.stack ?? 'python'}/`],
    'gen-pseudo': [`assets/pdl/${t.entity ?? ''}.pdl.md`],
    'revise-detail': [`details/${t.detail ?? ''}.detail.md`],
    'resolve-tension': [],
    'chat': [],
    'lint-semantic': [],
    'lint-fix': [],
    'gen-preview': [`.steamer/sandbox/${t.path ?? 'preview'}/`],
  };
  return table[intent] ?? [];
}

export function estimateTokens(parts: string[]): number {
  const chars = parts.join('\n').length;
  return Math.max(1, Math.round(chars / 2.2));
}

export function validatePacket(p: ContextPacket): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!p.intent) errors.push('intent 必填');
  if (!p.systemHead) errors.push('systemHead 必填');
  if (!p.constraints) errors.push('constraints 必填');
  if (!Array.isArray(p.outputExpected)) errors.push('outputExpected 必须是数组');
  if (p.intent === 'gen-preview' && !p.outputExpected.length) errors.push('gen-preview outputExpected 非空');
  if (!p.budget || !Array.isArray(p.budget.filesIncluded)) errors.push('budget 必填');
  if (['replay-entity', 'gen-impl'].includes(p.intent) && !p.target.entity) errors.push(`${p.intent} 需要 target.entity`);
  if (p.intent === 'revise-detail' && !p.target.detail && !p.target.entity) errors.push('revise-detail 需要 target.detail');
  return { ok: errors.length === 0, errors };
}

export async function buildPacket(root: string, intent: Intent, target: ContextTarget): Promise<ContextPacket> {
  const m: Manifest | null = loadManifest(root);
  const manifest: Manifest = m ?? {
    version: 1, updatedAt: '', schemaVersion: 1,
    pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'],
    stacks: [], entities: {}, details: {}, relations: [],
  };
  const entity = target.entity ?? inferEntityFromDetail(manifest, target.detail);
  const level = detailLevelFor(intent);
  const read = (p: string) => readFileSync(safeResolve(root, p), 'utf8');
  const specFile = entity ? Object.values(manifest.entities).find(e => (e as any).__name === entity) : undefined;
  void specFile;
  const specEntry = entity ? manifest.entities[entity] : undefined;
  let specParsed: ParsedSpec | undefined;
  let specText = '';
  if (specEntry?.spec.path) {
    try {
      const raw = read(specEntry.spec.path);
      specParsed = parseSpecFile({ path: specEntry.spec.path, content: raw });
      specText = level === 'full' ? raw : summarizeSpec(specParsed);
    } catch { /* missing spec */ }
  }
  const details = selectDetails(root, manifest, entity, { level, intent, read });

  let issues: LintIssue[] = [];
  try {
    const lint = await lintRoot(root, manifest);
    issues = lint.issues;
  } catch { /* ignore */ }

  const backendGaps = issues.filter(i => i.ruleId === 'R-COV-01' && (!entity || i.entity === entity || i.target === entity)).map(i => i.message);
  const frontendGaps = issues.filter(i => i.ruleId === 'R-COV-02' && (!entity || i.entity === entity || i.target === entity)).map(i => i.message);
  const archGaps = issues.filter(i => i.ruleId.startsWith('R-ARCH-')).map(i => i.message);
  const tensions = Object.values(manifest.details).filter(d => d.tension).map(d => ({ rule: d.path, note: d.tension! }));

  const architecture = intent === 'gen-preview'
    ? undefined
    : selectArchSlice(manifest.architecture, {
      scope: entity ? 'entity' : 'cross',
      entity,
      level,
      withTx: intent === 'gen-impl' || intent === 'replay-entity',
    });

  const contracts = (intent === 'gen-impl' || intent === 'replay-entity') && specParsed
    ? `TransitionExecutor 契约摘要：\n` + specParsed.transitions.map(t => `${t.action}: ${t.from} -> ${t.to}${t.guard ? ` [guard: ${t.guard}]` : ''}${t.raises?.length ? ` [raises: ${t.raises.join(',')}]` : ''}`).join('\n')
    : undefined;

  const config = readProjectConfig(root);
  const stackProfile = JSON.stringify({
    backendStack: config.stack?.backend ?? 'python',
    frontendStack: config.stack?.frontend ?? 'vue3',
    componentLib: config.stack?.componentLib ?? 'naive-ui',
    targetStack: target.stack,
  });

  const annotations = intent === 'gen-preview'
    ? []
    : loadAnnotations(root)
      .filter(a => matchAnnTarget(a, { entity, intent }))
      .map(a => ({ target: a.target.ref, tags: a.tags, text: a.body }));

  const filesIncluded = [
    specEntry?.spec.path ?? '',
    ...details.map(d => d.path ?? d.name),
    ...(architecture?.adr ?? []).filter(a => a.level === 'full').map(a => `adr/${a.id}`),
    ...annotations.map(a => a.target),
  ].filter(Boolean);

  const contentParts = [
    STABLE_SYSTEM_HEAD,
    specText,
    ...details.map(d => d.content),
    ...(architecture ? [JSON.stringify(architecture)] : []),
    ...(annotations.map(a => a.text)),
  ];
  const estimatedTokens = estimateTokens(contentParts);

  let detailsForContext = details;
  if (target.detail) {
    // revise-detail 目标 detail 全文
    const d = Object.values(manifest.details).find(x => x.name === target.detail || x.path === target.detail || x.path.includes(target.detail!));
    if (d) {
      const exists = detailsForContext.some(x => x.name === d.name);
      const slice = { name: d.name, kind: d.kind, level: 'full' as const, content: read(d.path), path: d.path, layer: d.kind === 'ui' ? 'interaction' as const : undefined };
      detailsForContext = exists ? detailsForContext.map(x => (x.name === d.name ? slice : x)) : [...detailsForContext, slice];
      if (!filesIncluded.includes(d.path)) filesIncluded.push(d.path);
    }
  }

  const packet: ContextPacket = {
    intent,
    target: { ...target, entity },
    systemHead: STABLE_SYSTEM_HEAD,
    context: {
      spec: specText || undefined,
      specPath: specEntry?.spec.path,
      details: detailsForContext,
      preflight: intent === 'gen-preview' ? undefined : { backendGaps, frontendGaps, archGaps, tensions },
      contracts,
      stackProfile,
      architecture,
      annotations,
      ...(target.effectWish ? { effectWish: target.effectWish } : {}),
    },
    constraints: constraintsFor(intent, { ...target, entity }),
    outputExpected: outputFor(intent, { ...target, entity }),
    budget: { filesIncluded: [...new Set(filesIncluded)], estimatedTokens, level },
  };
  return packet;
}

function inferEntityFromDetail(m: Manifest, detail?: string): string | undefined {
  if (!detail) return undefined;
  const d = Object.values(m.details).find(x => x.name === detail || x.path === detail || x.path.includes(detail));
  return d?.bindsTo[0];
}

export function readSpecText(root: string, entity: string): string {
  const loaded = buildLintContext(root);
  const spec = loaded.specs.find(s => s.name === entity);
  if (spec) return spec.raw;
  const p = `${root}/specs/${entity}.spec.md`;
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
