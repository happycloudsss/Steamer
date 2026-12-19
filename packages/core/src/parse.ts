import type {
  ArchRecord, DetailRecord, ParsedDetail, ParsedSpec, RelationKind, SourceFile,
} from './types.js';
import { splitFrontmatter, parseYaml, extractYamlBlocks } from './yaml.js';

export function baseName(p: string): string {
  const f = p.replace(/\\/g, '/').split('/').pop() ?? p;
  return f.replace(/\.(spec|detail)\.md$/i, '').replace(/\.(md|json)$/i, '');
}

export function entityNameOf(path: string): string {
  const base = baseName(path);
  const name = base.replace(/-state$/i, '').replace(/[-_](spec|state)$/i, '');
  // snake_case / kebab-case → PascalCase；已大写驼峰保持原样
  if (/[-_]/.test(name)) {
    return name.split(/[-_]+/).filter(Boolean)
      .map(part => capitalize(part))
      .join('');
  }
  return capitalize(name);
}

function capitalize(s: string): string {
  if (!s) return s;
  return s[0].toUpperCase() + s.slice(1);
}

export const SECTION_ALIASES = {
  attributes: ['attributes', '属性', '字段'],
  states: ['states', '状态', '状态机'],
  transitions: ['transitions', '转移', '状态转移'],
  invariants: ['invariants', '不变式'],
  relations: ['relations', '关联', '关系'],
  sideEffects: ['side effects', 'sideeffects', 'side-effects', '副作用', '跨聚合'],
} as const;

export type SectionKey = keyof typeof SECTION_ALIASES;

/** 归一化章节标题：去编号/强调/大小写/首尾空白 */
export function normalizeSectionTitle(title: string): string {
  let s = title.trim().replace(/^#{1,6}\s+/, '');
  s = s.replace(/[*_`~]/g, '');
  s = s.replace(/^[（(]\s*\d+\s*[）)]\s*/, '');
  s = s.replace(/^\d+(?:\.\d+)*(?:[.、:：)）]|\s)+/, '');
  return s.replace(/[:：]\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 章节标题允许的修饰后缀（表/表格/说明/列表/清单/table/tables/list） */
const SECTION_SUFFIX_RE = /(?:\s*(?:表格|表|说明|列表|清单)|\s+(?:tables?|lists?))\s*$/;

function stripSectionSuffix(title: string): string {
  let out = title.trim();
  for (;;) {
    const next = out.replace(SECTION_SUFFIX_RE, '').trim();
    if (!next || next === out) break;
    out = next;
  }
  return out;
}

function splitTitleScripts(s: string): string[] {
  return s
    .replace(/([A-Za-z0-9])\s*([\u4e00-\u9fa5])/g, '$1\u0000$2')
    .replace(/([\u4e00-\u9fa5])\s*([A-Za-z0-9])/g, '$1\u0000$2')
    .split('\u0000')
    .map(x => x.trim())
    .filter(Boolean);
}

/** 生成标题候选片段：整体、去后缀、括号内/外、斜杠并列、中英文分段 */
function sectionTitleVariants(title: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    if (!seen.has(t)) { seen.add(t); out.push(t); }
    const stripped = stripSectionSuffix(t);
    if (stripped && stripped !== t && !seen.has(stripped)) { seen.add(stripped); out.push(stripped); }
  };
  const visit = (raw: string) => {
    const s = raw.trim();
    if (!s) return;
    push(s);
    const slashParts = s.split(/\s*[\/／|｜]\s*/).map(x => x.trim()).filter(Boolean);
    if (slashParts.length > 1) {
      slashParts.forEach(visit);
      return;
    }
    const parenRe = /[（(]([^（）()]*)[）)]/g;
    const inners: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = parenRe.exec(s))) {
      if (m[1].trim()) inners.push(m[1]);
    }
    if (inners.length) {
      const outer = s.replace(/[（(][^（）()]*[）)]/g, ' ').trim();
      if (outer) visit(outer);
      inners.forEach(visit);
      return;
    }
    const parts = splitTitleScripts(s);
    if (parts.length > 1) parts.forEach(visit);
  };
  visit(normalizeSectionTitle(title));
  return out;
}

export function sectionTitleMatches(title: string, names: readonly string[]): boolean {
  const variants = sectionTitleVariants(title);
  if (!variants.length) return false;
  const aliases = new Set<string>();
  for (const n of names) {
    const norm = normalizeSectionTitle(n);
    if (norm) {
      aliases.add(norm);
      const stripped = stripSectionSuffix(norm);
      if (stripped) aliases.add(stripped);
    }
  }
  return variants.some(v => aliases.has(v));
}

/** 标题属于哪个已知章节（用于 lint/写回的未识别标题判断） */
export function sectionTitleKind(title: string): SectionKey | undefined {
  for (const key of Object.keys(SECTION_ALIASES) as SectionKey[]) {
    if (sectionTitleMatches(title, SECTION_ALIASES[key])) return key;
  }
  return undefined;
}

const SECTION_DOMAIN_KEYWORDS: Record<SectionKey, RegExp> = {
  attributes: /属性|字段|attributes?/i,
  states: /状态(?!转移)|states?/i,
  transitions: /转移|transitions?/i,
  invariants: /不变式|invariants?/i,
  relations: /关系|关联|relations?/i,
  sideEffects: /副作用|跨聚合|side[-\s]?effects?/i,
};

/** 标题是否含有某类章节的领域关键词（不判断是否已识别） */
export function sectionTitleHasDomainKeyword(title: string, section: SectionKey): boolean {
  const t = normalizeSectionTitle(title);
  return !!t && SECTION_DOMAIN_KEYWORDS[section].test(t);
}

/** 枚举单元格：去方括号，按逗号/中文逗号/竖线切分，trim、去空、去重 */
export function parseEnumCell(raw: string | undefined): string[] | undefined {
  if (raw == null) return undefined;
  const out: string[] = [];
  for (const part of raw.replace(/[\[\]]/g, '').split(/[,\uFF0C|]/)) {
    const v = part.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out.length ? out : undefined;
}

function transitionKey(from: string, action: string, to: string): string {
  return `${from}\u0000${action}\u0000${to}`;
}

function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

function asArray(v: any): string[] {
  if (v == null) return [];
  if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') {
    return v.split(/[,\uFF0C]/).map(x => x.trim()).filter(Boolean);
  }
  return [String(v)];
}

function asBool(v: any, fallback = true): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return !/^(false|no|0|否)$/i.test(v.trim());
  return fallback;
}

/** 解析 markdown 表格为对象数组（首行为表头） */
export function parseTables(md: string): Record<string, string>[][] {
  const tables: Record<string, string>[][] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(lines[i]);
      const rows: Record<string, string>[][] = [];
      const cur: Record<string, string>[] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = splitRow(lines[i]);
        const row: Record<string, string> = {};
        header.forEach((h, idx) => { row[normKey(h)] = (cells[idx] ?? '').trim(); });
        cur.push(row);
        i++;
      }
      rows.push(cur);
      tables.push(cur);
    } else {
      i++;
    }
  }
  return tables;
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    if (ch === '|' && depth === 0) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function sectionOf(body: string, names: readonly string[]): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let active = false;
  let level = 0;
  for (const line of lines) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      if (sectionTitleMatches(h[2], names)) {
        active = true;
        level = h[1].length;
        continue;
      } else if (active && h[1].length <= level) {
        break;
      }
    }
    if (active) out.push(line);
  }
  if (!out.length) {
    // 兼容无子标题：整篇里找首尾标记（不强行）
    return '';
  }
  return out.join('\n');
}

function normalizeRelationKind(k: string): RelationKind {
  const s = k.trim().toLowerCase();
  if (s.includes('bindsto') || s.includes('绑定')) return 'bindsTo';
  if (s.includes('aggregate') || s.includes('聚合')) return 'aggregate-ref';
  return 'logical-fk';
}

export function parseSpecFile(file: SourceFile): ParsedSpec {
  const { data: fm, body } = splitFrontmatter(file.content);
  const name = String(fm.name ?? entityNameOf(file.path));
  const owner = fm.owner ? String(fm.owner) : undefined;
  const context = fm.context ? String(fm.context) : fm.boundedContext ? String(fm.boundedContext) : undefined;
  const ui = fm.ui === undefined ? undefined : asBool(fm.ui);
  const version = fm.version ? String(fm.version) : undefined;
  const summary = fm.summary ? String(fm.summary) : extractFirstParagraph(body);
  const tags = asArray(fm.tags);

  // Attributes
  const attributes: ParsedSpec['attributes'] = [];
  const attrSec = sectionOf(body, SECTION_ALIASES.attributes);
  for (const row of parseTables(attrSec).flat()) {
    const n = row.name || row.field;
    if (!n || n === 'name') continue;
    attributes.push({
      name: n,
      type: row.type || undefined,
      required: row.required ? /^(true|yes|是|1)$/i.test(row.required) : undefined,
      enum: parseEnumCell(row.enum),
      default: parseDefault(row.default),
      ref: row.ref || row['ref-entity'] || row.entity || undefined,
      refKind: row['ref-kind'] || row['relation'] || undefined,
    });
  }

  // States
  const states: { name: string; kind?: string }[] = [];
  const stateSec = sectionOf(body, SECTION_ALIASES.states);
  for (const row of parseTables(stateSec).flat()) {
    const n = row.name || row.state;
    if (n && n !== 'name') states.push({ name: n, kind: row.kind || row.type || undefined });
  }
  for (const line of stateSec.split('\n')) {
    const m = line.match(/^\s*[-*]\s+([A-Za-z_][\w-]*)\s*(?:[（(]([^）)]*)[）)])?\s*(?:--|—|#|\s{2,})?\s*(.*)$/);
    if (m && !states.some(s => s.name === m[1])) {
      const meta = `${m[2] ?? ''} ${m[3] ?? ''}`;
      const kind = /initial|初始/.test(meta) ? 'initial' : /final|终态/.test(meta) ? 'final' : /suspend|挂起/.test(meta) ? 'suspended' : undefined;
      states.push({ name: m[1], kind });
    }
  }
  for (const st of asArray(fm.states)) {
    if (!states.some(s => s.name === st)) states.push({ name: st });
  }
  let initial = fm.initial ? String(fm.initial) : '';
  const initialMarker = states.find(s => s.kind === 'initial');
  if (!initial && initialMarker) initial = initialMarker.name;
  if (initial) {
    const found = states.find(s => s.name === initial);
    if (found && !found.kind) found.kind = 'initial';
    else if (!found) states.unshift({ name: initial, kind: 'initial' });
  } else if (states.length) initial = states[0].name;

  // Transitions
  const transitions: ParsedSpec['transitions'] = [];
  const transSec = sectionOf(body, SECTION_ALIASES.transitions);
  for (const row of parseTables(transSec).flat()) {
    const action = row.action || row.name || row.command || row.event;
    const from = row.from;
    const to = row.to;
    if (!action || action === 'action' || !from || !to) continue;
    if (transitions.some(t => transitionKey(t.from, t.action, t.to) === transitionKey(from, action, to))) continue;
    transitions.push({
      action,
      from,
      to,
      guard: row.guard || undefined,
      raises: row.raises ? asArray(row.raises.replace(/^\[|\]$/g, '')) : undefined,
      sideEffects: row['side-effects'] || row.sideeffects || undefined,
    });
  }
  for (const line of transSec.split('\n')) {
    const m = line.match(/^\s*[-*]\s+`?([A-Za-z_][\w-]*)`?\s*[：:]\s*`?([A-Za-z_][\w-]*)`?\s*(?:->|→)\s*`?([A-Za-z_][\w-]*)`?\s*(.*)$/);
    if (m && !transitions.some(t => transitionKey(t.from, t.action, t.to) === transitionKey(m[2], m[1], m[3]))) {
      const rest = m[4] ?? '';
      const raisesM = rest.match(/raises?\s*[:=]\s*([\w,|]+)/i);
      transitions.push({
        action: m[1], from: m[2], to: m[3],
        guard: (/guard\s*[:=]\s*([^;]+)/i.exec(rest)?.[1] || '').trim() || undefined,
        raises: raisesM ? raisesM[1].split(/[|,]/).filter(Boolean) : undefined,
      });
    }
  }
  for (const tr of Array.isArray(fm.transitions) ? fm.transitions : []) {
    if (tr && tr.action && tr.from && tr.to && !transitions.some(t => transitionKey(t.from, t.action, t.to) === transitionKey(String(tr.from), String(tr.action), String(tr.to)))) {
      transitions.push({
        action: String(tr.action), from: String(tr.from), to: String(tr.to),
        guard: tr.guard ? String(tr.guard) : undefined,
        raises: tr.raises ? asArray(tr.raises) : undefined,
      });
    }
  }

  // Invariants
  const invariants: ParsedSpec['invariants'] = [];
  const invSec = sectionOf(body, SECTION_ALIASES.invariants);
  for (const row of parseTables(invSec).flat()) {
    if (row.id || row.expr) invariants.push({ id: row.id || `INV-${name.toUpperCase()}-${invariants.length + 1}`, expr: row.expr || row.rule || '' });
  }
  for (const line of invSec.split('\n')) {
    const m = line.match(/^\s*[-*]\s+`?([A-Z][A-Z0-9-_]*)`?\s*[:：]\s*(.+)$/);
    if (m && !invariants.some(i => i.id === m[1])) invariants.push({ id: m[1], expr: m[2].trim() });
  }
  for (const inv of Array.isArray(fm.invariants) ? fm.invariants : []) {
    if (typeof inv === 'string') {
      const m = inv.match(/^([A-Z][A-Z0-9-_]*)\s*[:：]\s*(.+)$/);
      if (m) invariants.push({ id: m[1], expr: m[2] });
    } else if (inv?.id) invariants.push({ id: String(inv.id), expr: String(inv.expr ?? inv.rule ?? '') });
  }

  // Relations
  const relations: ParsedSpec['relations'] = [];
  const relSec = sectionOf(body, SECTION_ALIASES.relations);
  for (const row of parseTables(relSec).flat()) {
    const to = row.to || row.target || row.entity || row.ref;
    if (!to || to === 'to' || to === 'target') continue;
    relations.push({ to, kind: normalizeRelationKind(row.kind || row.type || ''), field: row.field || row.via || undefined });
  }
  for (const line of relSec.split('\n')) {
    const m = line.match(/^\s*[-*]\s+`?([A-Za-z_]\w*)`?\s*(?:->|→)\s*`?([A-Za-z_]\w*)`?\s*(?:[（(]([^）)]*)[）)])?/);
    if (m) relations.push({ to: m[2], kind: normalizeRelationKind(m[3] ?? ''), field: undefined });
  }
  for (const a of attributes) {
    if (a.ref) {
      if (!relations.some(r => r.to === a.ref)) relations.push({ to: a.ref, kind: normalizeRelationKind(a.refKind ?? ''), field: a.name });
    } else if (/^[A-Z][A-Za-z0-9]*Id$/.test(a.name) && a.name.length > 2) {
      const target = a.name.replace(/Id$/, '');
      // 兜底：xxxId 视为逻辑外键（仅当未显式声明指向该实体的关系时）
      if (target !== name && !relations.some(r => r.to === target)) {
        relations.push({ to: target, kind: 'logical-fk', field: a.name });
      }
    }
  }

  // SideEffects
  const sideEffects: string[] = [];
  const seSec = sectionOf(body, SECTION_ALIASES.sideEffects);
  for (const line of seSec.split('\n')) {
    const m = line.match(/^\s*[-*]\s+`?([A-Za-z_]\w*)`?\s*(?:->|→)\s*`?([A-Za-z_]\w*)`?/);
    if (m) sideEffects.push(`${m[1]}->${m[2]}`);
  }
  for (const s of asArray(fm.sideEffects)) sideEffects.push(s);

  return {
    name, path: file.path, owner, context, ui, version, summary, tags,
    states, initial, transitions, attributes, invariants, relations, sideEffects,
    raw: file.content,
  };
}

function extractFirstParagraph(body: string): string | undefined {
  for (const block of body.split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t || t.startsWith('#') || t.startsWith('|') || t.startsWith('```')) continue;
    return t.replace(/\s+/g, ' ').slice(0, 160);
  }
  return undefined;
}

function parseDefault(v: string | undefined): any {
  if (v === undefined || v === '') return undefined;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) return asArray(v.slice(1, -1));
  return v.replace(/^["']|["']$/g, '');
}

export function parseDetailFile(file: SourceFile): ParsedDetail {
  const { data: fm, body } = splitFrontmatter(file.content);
  const firstHeading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const title = fm.title ? String(fm.title).trim() : firstHeading;
  const name = String(fm.name ?? baseName(file.path));
  const kindRaw = String(fm.kind ?? 'behavior').toLowerCase();
  const kind: ParsedDetail['kind'] = kindRaw === 'ui' ? 'ui' : kindRaw === 'integration' ? 'integration' : 'behavior';
  const statusRaw = String(fm.status ?? 'draft').toLowerCase();
  const status: ParsedDetail['status'] = statusRaw === 'final' ? 'final' : statusRaw === 'deprecated' ? 'deprecated' : 'draft';
  const bindsTo = asArray(fm.bindsTo ?? fm.bindsto ?? fm.bind_to).map(s => s.replace(/^\[|\]$/g, '').trim()).filter(Boolean);

  let semantic: string | undefined;
  let presentation: string | undefined;
  if (kind === 'ui') {
    const yamlBlocks = extractYamlBlocks(body);
    const yamlBlock = yamlBlocks.find(b => b.lang === 'yaml' || b.lang === 'yml') ?? yamlBlocks[0];
    semantic = yamlBlock ? yamlBlock.content : undefined;
    const presIdx = body.search(/^##\s+(呈现层|呈现|presentation)/im);
    if (presIdx >= 0) {
      const after = body.slice(presIdx);
      const nextHeading = after.slice(1).search(/^##\s+/m);
      presentation = (nextHeading >= 0 ? after.slice(0, nextHeading + 1) : after).trim();
    }
    const semIdx = body.search(/^##\s+(语义层|交互语义层|interaction|semantic)/im);
    if (semIdx >= 0) {
      const after = body.slice(semIdx);
      const nextHeading = after.slice(1).search(/^##\s+/m);
      const chunk = nextHeading >= 0 ? after.slice(0, nextHeading + 1) : after;
      const yb = extractYamlBlocks(chunk)[0];
      if (yb) semantic = yb.content;
      else if (!semantic) semantic = chunk.trim();
    }
    if (!semantic) semantic = extractYamlBlocks(body)[0]?.content ?? body.split(/^##\s+/m)[0].trim();
    if (!presentation) presentation = '';
  } else {
    semantic = body.trim();
  }

  return {
    name,
    path: file.path,
    title,
    kind,
    status,
    bindsTo,
    tension: fm.tension ? String(fm.tension) : undefined,
    summary: fm.summary ? String(fm.summary) : extractFirstParagraph(body),
    category: fm.category ? String(fm.category) : undefined,
    discoveredDuring: fm.discoveredDuring ? String(fm.discoveredDuring) : fm['discovered-during'] ? String(fm['discovered-during']) : undefined,
    layers: kind === 'ui' ? { semantic, presentation } : undefined,
    body,
    raw: file.content,
  };
}

export function parseArchitecture(files: SourceFile[], adrFiles: SourceFile[], entityNames: string[]): ArchRecord {
  const arch: ArchRecord = {
    entityContext: {},
    modules: [],
    crossAggregate: [],
    integration: [],
    deployment: undefined,
    adr: [],
  };
  for (const f of files) {
    let data: any = {};
    if (f.path.endsWith('.json')) {
      try { data = JSON.parse(f.content); } catch { data = {}; }
    } else {
      const { data: fm, body } = splitFrontmatter(f.content);
      if (Object.keys(fm).length) data = fm;
      else {
        const yb = extractYamlBlocks(body)[0];
        if (yb) {
          try { data = parseYaml(yb.content) ?? {}; } catch { data = {}; }
        }
      }
      // 非 frontmatter 的纯 YAML 文件
      if (!Object.keys(data).length) {
        try { data = parseYaml(f.content) ?? {}; } catch { data = {}; }
      }
    }
    if (Array.isArray(data.modules)) {
      for (const m of data.modules) {
        if (!m?.name) continue;
        arch.modules.push({
          name: String(m.name),
          owns: asArray(m.owns),
          dependsOn: asArray(m.dependsOn ?? m.depends_on ?? m.depends),
          description: m.description ? String(m.description) : undefined,
        });
      }
    }
    if (data.modules && !Array.isArray(data.modules) && typeof data.modules === 'object') {
      for (const [name, m] of Object.entries<any>(data.modules)) {
        arch.modules.push({
          name,
          owns: asArray(m?.owns),
          dependsOn: asArray(m?.dependsOn ?? m?.depends ?? m?.depends_on),
          description: m?.description ? String(m.description) : undefined,
        });
      }
    }
    const ca = data.crossAggregate ?? data.cross_aggregate ?? data['cross-aggregate'];
    if (Array.isArray(ca)) {
      for (const c of ca) {
        if (!c?.from || !c?.to) continue;
        arch.crossAggregate.push({
          from: String(c.from), to: String(c.to),
          txBoundary: c.txBoundary ?? c.tx_boundary ?? c.tx ? String(c.txBoundary ?? c.tx_boundary ?? c.tx) : undefined,
          async: c.async === undefined ? undefined : asBool(c.async, false),
          adr: c.adr ? String(c.adr) : undefined,
          description: c.description ? String(c.description) : undefined,
        });
      }
    }
    if (Array.isArray(data.integration)) {
      for (const it of data.integration) {
        if (it?.name) arch.integration!.push({ name: String(it.name), kind: String(it.kind ?? '') });
      }
    }
    if (data.deployment && typeof data.deployment === 'object') {
      const t = data.deployment.topology ?? data.deployment.topo;
      arch.deployment = { topology: String(t ?? '') };
    }
    const ec = data.entityContext ?? data.entity_context;
    if (ec && typeof ec === 'object' && !Array.isArray(ec)) {
      for (const [k, v] of Object.entries<any>(ec)) arch.entityContext[k] = String(v);
    }
  }
  // 从 modules.owns 反推 entityContext
  for (const m of arch.modules) {
    for (const e of m.owns) {
      if (!arch.entityContext[e]) arch.entityContext[e] = m.name;
    }
  }
  for (const e of entityNames) {
    if (!arch.entityContext[e] && arch.modules.length) {
      // 未归属时留空，由 R-ARCH-02 报出
    }
  }
  // ADR
  for (const f of adrFiles.sort((a, b) => a.path.localeCompare(b.path))) {
    const { data: fm, body } = splitFrontmatter(f.content);
    const id = String(fm.id ?? (baseName(f.path).match(/ADR-\d+/i)?.[0]?.toUpperCase() ?? baseName(f.path)));
    const title = String(fm.title ?? body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? id);
    const statusRaw = String(fm.status ?? 'proposed').toLowerCase();
    const status: 'proposed' | 'accepted' | 'deprecated' = statusRaw === 'accepted' ? 'accepted' : statusRaw === 'deprecated' ? 'deprecated' : 'proposed';
    arch.adr.push({ id, title, status, path: f.path });
  }
  arch.modules.sort((a, b) => a.name.localeCompare(b.name));
  arch.crossAggregate.sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to));
  arch.adr.sort((a, b) => a.id.localeCompare(b.id));
  return arch;
}

export function detailToRecord(d: ParsedDetail): DetailRecord {
  return {
    name: d.name,
    title: d.title,
    status: d.status,
    kind: d.kind,
    bindsTo: d.bindsTo,
    path: d.name,
    tension: d.tension,
    summary: d.summary,
    category: d.category ?? inferCategory(d),
    layers: d.layers,
    discoveredDuring: d.discoveredDuring,
  };
}

function inferCategory(d: ParsedDetail): string | undefined {
  if (d.kind !== 'behavior') return undefined;
  const hay = `${d.name} ${d.title ?? ''} ${d.body.slice(0, 400)}`.toLowerCase();
  if (/transaction[-_ ]?boundary|事务边界|outbox|崩溃恢复/.test(hay)) return 'transaction-boundary';
  if (/concurrency|retry|并发|重试|乐观锁/.test(hay)) return 'concurrency-retry';
  if (/query[-_ ]?semantics|查询语义|分页/.test(hay)) return 'query-semantics';
  if (/algorithm|算法|route-walker/.test(hay)) return 'algorithm';
  if (/event|事件载荷|payload/.test(hay)) return 'event-payload';
  return undefined;
}
