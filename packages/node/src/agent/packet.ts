import { existsSync, readFileSync } from 'node:fs';
import {
  computeSchemaModelHash, parseSpecFile, type DetailRecord, type Manifest, type ParsedSpec, type LintIssue,
} from '@steamer/core';
import { STABLE_SYSTEM_HEAD } from './cacheHead.js';
import {
  detailLevelFor, matchAnnTarget, selectArchSlice, selectDetails, summarizeSpec,
} from './contextSelect.js';
import type { ContextPacket, ContextTarget, DetailSlice, Intent } from './types.js';
import { loadManifest, buildLintContext, lintRoot, safeResolve } from '../indexReader.js';
import { loadAnnotations } from '../annotations.js';
import { readProjectConfig } from '../projectConfig.js';
import { scan } from '../scan.js';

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
    'gen-ddl': `仅生成/更新 ${t.dialect ?? 'postgresql'} 物理 DDL 到 db/ddl/postgresql/*.sql；不改 schema/ specs/ architecture/ src/；文件头必须写 -- @dialect postgresql 与 -- @modelHash <modelHash>；严格遵循 schema/conventions.md 的命名与类型映射；物理引用生成 FOREIGN KEY，跨模块 logical 引用不得生成外键；枚举按 CHECK 约束（或约定枚举类型）实现；不生成 SQLite/MySQL DDL`,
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
    'gen-ddl': ['db/ddl/postgresql/'],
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
  if (p.intent === 'gen-ddl') {
    if (!p.context.schema?.models.length) errors.push('gen-ddl 需要至少一个 schema/*.model.md');
    if (p.target.dialect && p.target.dialect !== 'postgresql') errors.push(`gen-ddl 仅支持 postgresql 方言: ${p.target.dialect}`);
    if (!p.context.schema?.modelHash) errors.push('gen-ddl 缺少 modelHash');
    if (!p.outputExpected.length) errors.push('gen-ddl outputExpected 非空');
  }
  if (!p.budget || !Array.isArray(p.budget.filesIncluded)) errors.push('budget 必填');
  if (['replay-entity', 'gen-impl'].includes(p.intent) && !p.target.entity) errors.push(`${p.intent} 需要 target.entity`);
  if (p.intent === 'revise-detail' && !p.target.detail && !p.target.entity) errors.push('revise-detail 需要 target.detail');
  return { ok: errors.length === 0, errors };
}

function resolveEntityName(m: Manifest, entity?: string): string | undefined {
  if (!entity) return undefined;
  const trimmed = entity.trim();
  if (!trimmed) return undefined;
  const keys = Object.keys(m.entities);
  if (keys.includes(trimmed)) return trimmed;
  return keys.find(k => k.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
}

function resolveDetailRecord(m: Manifest, detail?: string): DetailRecord | undefined {
  if (!detail) return undefined;
  const needle = detail.trim().toLowerCase();
  if (!needle) return undefined;
  const list = Object.values(m.details);
  return list.find(d => d.name.toLowerCase() === needle)
    ?? list.find(d => d.path.toLowerCase() === needle)
    ?? list.find(d => d.path.toLowerCase() === `details/${needle}.detail.md`)
    ?? list.find(d => d.path.toLowerCase().endsWith(`/${needle}.detail.md`))
    ?? list.find(d => d.path.toLowerCase().includes(needle));
}

function findPseudoPath(root: string, manifest: Manifest, entity: string | undefined): string | undefined {
  if (!entity) return undefined;
  const en = entity.toLowerCase();
  const entry = manifest.entities[entity];
  const manifestPath = entry?.pseudo?.path;
  if (manifestPath) {
    try { if (existsSync(safeResolve(root, manifestPath))) return manifestPath; } catch { /* ignore */ }
  }
  try {
    const found = scan(root).pseudos.find(f => {
      const base = f.path.split('/').pop()?.toLowerCase() ?? '';
      return base === `${en}.pdl.md` || base.startsWith(`${en}.`) || base.startsWith(`${en}-`) || base.startsWith(`${en}_`);
    });
    return found?.path;
  } catch {
    return undefined;
  }
}

export async function buildPacket(root: string, intent: Intent, target: ContextTarget): Promise<ContextPacket> {
  const m: Manifest | null = loadManifest(root);
  const manifest: Manifest = m ?? {
    version: 1, updatedAt: '', schemaVersion: 1,
    pipeline: ['spec', 'pseudo', 'impl', 'test', 'sync'],
    stacks: [], entities: {}, details: {}, relations: [],
  };
  const detailRecord = resolveDetailRecord(manifest, target.detail);
  const inferredEntity = target.entity ?? inferEntityFromDetail(manifest, target.detail);
  const rawEntity = resolveEntityName(manifest, inferredEntity) ?? (detailRecord ? resolveEntityName(manifest, detailRecord.bindsTo[0]) : undefined);
  const entity = rawEntity ? resolveEntityName(manifest, rawEntity) : undefined;
  const canonicalDetail = detailRecord?.name ?? target.detail;
  const effectiveTarget: ContextTarget = { ...target, entity };
  if (canonicalDetail !== undefined) effectiveTarget.detail = canonicalDetail;
  if (intent === 'gen-ddl') effectiveTarget.dialect = (target.dialect ?? 'postgresql').toLowerCase();

  const level = detailLevelFor(intent);
  const read = (p: string) => readFileSync(safeResolve(root, p), 'utf8');
  const fileExists = (p?: string): boolean => {
    if (!p) return false;
    try { return existsSync(safeResolve(root, p)); } catch { return false; }
  };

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

  // 伪代码（PDL）：gen-impl / replay-entity 必须带上（E5）
  let pseudoText = '';
  let pseudoPathIncluded: string | undefined;
  if (intent === 'gen-impl' || intent === 'replay-entity') {
    const p = findPseudoPath(root, manifest, entity);
    if (p && fileExists(p)) {
      try {
        pseudoText = read(p);
        pseudoPathIncluded = p;
      } catch { /* ignore */ }
    }
  }

  let details = intent === 'gen-ddl' ? [] : selectDetails(root, manifest, entity, { level, intent, read });
  if (detailRecord && intent !== 'gen-ddl') {
    const exists = details.some(x => x.name === detailRecord.name);
    let content = '';
    try { content = read(detailRecord.path); } catch { content = detailRecord.layers?.semantic ?? detailRecord.summary ?? ''; }
    const slice: DetailSlice = {
      name: detailRecord.name, kind: detailRecord.kind, level: 'full',
      content, path: detailRecord.path,
      layer: detailRecord.kind === 'ui' ? 'interaction' : undefined,
    };
    details = exists ? details.map(x => (x.name === detailRecord.name ? slice : x)) : [...details, slice];
  }

  // gen-ddl：注入逻辑数据模型 + 约定 + 既有 PostgreSQL DDL（模型指纹用于文件头 @modelHash）
  const schemaLoaded = intent === 'gen-ddl' ? buildLintContext(root, manifest) : null;
  const schemaModels = schemaLoaded?.ctx.schemaModels ?? [];
  const schemaConventions = schemaLoaded?.ctx.schemaConventions;
  const schemaModelHash = intent === 'gen-ddl' ? computeSchemaModelHash(schemaModels, schemaConventions) : undefined;
  const existingDdl = intent === 'gen-ddl'
    ? (schemaLoaded?.scanResult.ddlFiles ?? []).filter(f => f.path.replace(/\\/g, '/').startsWith('db/ddl/postgresql/'))
    : [];

  let issues: LintIssue[] = [];
  try {
    const lint = await lintRoot(root, manifest);
    issues = lint.issues;
  } catch { /* ignore */ }

  const backendGaps = issues.filter(i => i.ruleId === 'R-COV-01' && (!entity || i.entity === entity || i.target === entity)).map(i => i.message);
  const frontendGaps = issues.filter(i => i.ruleId === 'R-COV-02' && (!entity || i.entity === entity || i.target === entity)).map(i => i.message);
  const archGaps = issues.filter(i => i.ruleId.startsWith('R-ARCH-')).map(i => i.message);
  // 张力按目标实体 bindsTo 过滤（E5）
  const tensions = Object.values(manifest.details)
    .filter(d => d.tension && (!entity || d.bindsTo.includes(entity)))
    .map(d => ({ rule: d.path, note: d.tension! }));

  const architecture = intent === 'gen-preview'
    ? undefined
    : selectArchSlice(manifest.architecture, {
      scope: entity ? 'entity' : 'cross',
      entity,
      level,
      withTx: intent === 'gen-impl' || intent === 'replay-entity',
    });

  // 真实 ADR 全文（仅 full 且文件真实存在时加入，不使用伪造 adr/ADR-001 路径）
  const adrFiles: { id: string; title: string; path: string; content: string }[] = [];
  for (const a of architecture?.adr ?? []) {
    if (a.level !== 'full') continue;
    const rec = manifest.architecture?.adr.find(x => x.id === a.id);
    const p = rec?.path;
    if (!p || !fileExists(p)) continue;
    try {
      adrFiles.push({ id: a.id, title: a.title, path: p, content: read(p) });
    } catch { /* ignore */ }
  }

  const schemaContract = intent === 'gen-ddl' && schemaModelHash
    ? [
      'PostgreSQL DDL 产物契约：',
      '- 输出: db/ddl/postgresql/*.sql（仅 PostgreSQL，不生成 SQLite/MySQL DDL）',
      `- 文件头必须包含: -- @dialect postgresql 与 -- @modelHash ${schemaModelHash}`,
      '- 表/列/主键/物理外键/索引必须与 schema/*.model.md 完整对应；跨模块 logical 引用不得生成 FOREIGN KEY；枚举用 CHECK 约束或约定枚举类型',
    ].join('\n')
    : undefined;
  const contracts = schemaContract ?? ((intent === 'gen-impl' || intent === 'replay-entity') && specParsed
    ? `TransitionExecutor 契约摘要：\n` + specParsed.transitions.map(t => `${t.action}: ${t.from} -> ${t.to}${t.guard ? ` [guard: ${t.guard}]` : ''}${t.raises?.length ? ` [raises: ${t.raises.join(',')}]` : ''}`).join('\n')
    : undefined);

  const config = readProjectConfig(root);
  const stackProfile = JSON.stringify({
    backendStack: config.stack?.backend ?? 'python',
    frontendStack: config.stack?.frontend ?? 'vue3',
    componentLib: config.stack?.componentLib ?? 'naive-ui',
    targetStack: target.stack,
  });

  const annotations = intent === 'gen-preview' || intent === 'gen-ddl'
    ? []
    : loadAnnotations(root)
      .filter(a => matchAnnTarget(a, { entity, intent }))
      .map(a => ({ target: a.target.ref, tags: a.tags, text: a.body }));

  const filesIncluded: string[] = [];
  const pushExisting = (p?: string) => {
    if (!p) return;
    if (!fileExists(p)) return;
    filesIncluded.push(p.replace(/\\/g, '/'));
  };
  pushExisting(specEntry?.spec.path);
  for (const d of details) pushExisting(d.path);
  if (pseudoPathIncluded) pushExisting(pseudoPathIncluded);
  for (const a of adrFiles) pushExisting(a.path);
  for (const m of schemaModels) pushExisting(m.path);
  pushExisting(schemaConventions?.path);
  for (const f of existingDdl) pushExisting(f.path);
  for (const a of annotations) {
    if (/[\\/]/.test(a.target) || /\.(md|json|jsonl|txt|ya?ml)$/i.test(a.target)) pushExisting(a.target);
  }
  // 契约/测试产物路径（若 manifest 中指向真实文件）
  if (specEntry?.test?.path) pushExisting(specEntry.test.path);

  const contentParts = [
    STABLE_SYSTEM_HEAD,
    specText,
    ...(pseudoText ? [pseudoText] : []),
    ...details.map(d => d.content),
    ...adrFiles.map(a => a.content),
    ...(architecture ? [JSON.stringify(architecture)] : []),
    ...(annotations.map(a => a.text)),
    ...schemaModels.map(m => m.raw),
    ...(schemaConventions ? [schemaConventions.raw] : []),
    ...existingDdl.map(f => f.content),
  ];
  const estimatedTokens = estimateTokens(contentParts);

  const packet: ContextPacket = {
    intent,
    target: effectiveTarget,
    systemHead: STABLE_SYSTEM_HEAD,
    context: {
      spec: specText || undefined,
      specPath: specEntry?.spec.path,
      ...(pseudoText ? { pseudo: pseudoText, pseudoPath: pseudoPathIncluded } : {}),
      details,
      preflight: intent === 'gen-preview' || intent === 'gen-ddl' ? undefined : { backendGaps, frontendGaps, archGaps, tensions },
      contracts,
      stackProfile,
      architecture,
      ...(adrFiles.length ? { adr: adrFiles } : {}),
      annotations,
      ...(target.effectWish ? { effectWish: target.effectWish } : {}),
      ...(intent === 'gen-ddl' && schemaModelHash ? {
        schema: {
          dialect: effectiveTarget.dialect ?? 'postgresql',
          modelHash: schemaModelHash,
          ...(schemaConventions ? { conventionsPath: schemaConventions.path, conventions: schemaConventions.raw } : {}),
          models: schemaModels.map(m => ({
            name: m.name, table: m.table, schema: m.schema, path: m.path, content: m.raw,
          })),
        },
      } : {}),
      ...(existingDdl.length ? { existingDdl: existingDdl.map(f => ({ path: f.path, content: f.content })) } : {}),
    },
    constraints: constraintsFor(intent, effectiveTarget),
    outputExpected: outputFor(intent, effectiveTarget),
    budget: { filesIncluded: [...new Set(filesIncluded)], estimatedTokens, level },
  };
  return packet;
}

function inferEntityFromDetail(m: Manifest, detail?: string): string | undefined {
  return resolveDetailRecord(m, detail)?.bindsTo[0];
}

export function readSpecText(root: string, entity: string): string {
  const loaded = buildLintContext(root);
  const spec = loaded.specs.find(s => s.name === entity);
  if (spec) return spec.raw;
  const p = `${root}/specs/${entity}.spec.md`;
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
