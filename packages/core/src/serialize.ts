import type { ParsedSpec } from './types.js';
import { splitFrontmatter } from './yaml.js';
import {
  entityNameOf, SECTION_ALIASES, sectionTitleMatches, sectionTitleKind, sectionTitleHasDomainKeyword,
} from './parse.js';

export function stringifySimpleYaml(obj: Record<string, any>): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map(x => formatScalar(x)).join(', ')}]`);
    } else if (typeof v === 'object') {
      lines.push(`${k}:`);
      for (const [k2, v2] of Object.entries(v)) lines.push(`  ${k2}: ${formatScalar(v2)}`);
    } else {
      lines.push(`${k}: ${formatScalar(v)}`);
    }
  }
  return lines.join('\n');
}

function formatScalar(v: any): string {
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (s === '' || /[:#,\[\]{}]/.test(s) || /^\s|\s$/.test(s)) return JSON.stringify(s);
  return s;
}

export function renderAttributesTable(attrs: ParsedSpec['attributes']): string {
  const head = '| name | type | required | enum | default | ref |\n|---|---|---|---|---|---|';
  const rows = attrs.map(a => `| ${a.name} | ${a.type ?? 'string'} | ${a.required ? 'true' : 'false'} | ${a.enum ? `[${a.enum.join(', ')}]` : ''} | ${a.default ?? ''} | ${a.ref ?? ''} |`);
  return [head, ...rows].join('\n');
}

export function renderStatesList(states: ParsedSpec['states'], initial: string): string {
  return states.map(s => {
    const marks: string[] = [];
    if (s.name === initial) marks.push('initial');
    if (s.kind === 'final') marks.push('final');
    if (s.kind === 'suspended') marks.push('suspended');
    return `- ${s.name}${marks.length ? ` (${marks.join(', ')})` : ''}`;
  }).join('\n');
}

export function renderTransitionsTable(trans: ParsedSpec['transitions']): string {
  const head = '| action | from | to | guard | raises |\n|---|---|---|---|---|';
  const rows = trans.map(t => `| ${t.action} | ${t.from} | ${t.to} | ${t.guard ?? ''} | ${t.raises?.length ? `[${t.raises.join(', ')}]` : ''} |`);
  return [head, ...rows].join('\n');
}

export function renderInvariantsList(invs: ParsedSpec['invariants']): string {
  return invs.map(i => `- ${i.id}: ${i.expr}`).join('\n');
}

export function renderRelationsTable(rel: ParsedSpec['relations']): string {
  const head = '| to | kind | field |\n|---|---|---|';
  const rows = rel.map(r => `| ${r.to} | ${r.kind} | ${r.field ?? ''} |`);
  return [head, ...rows].join('\n');
}

function findSection(raw: string, names: readonly string[]): { start: number; end: number; level: number } | null {
  const lines = raw.split('\n');
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    if (start < 0) {
      if (sectionTitleMatches(m[2], names)) {
        start = i;
        level = m[1].length;
      }
    } else if (m[1].length <= level) {
      return { start, end: i, level };
    }
  }
  if (start >= 0) return { start, end: lines.length, level };
  return null;
}

function trimBlankEdges(s: string): string {
  const lines = s.split('\n');
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && lines[b - 1].trim() === '') b--;
  return lines.slice(a, b).join('\n');
}

function replaceSection(
  raw: string,
  names: readonly string[],
  title: string,
  build: (existingCore: string | null) => string,
): string {
  const lines = raw.split('\n');
  const sec = findSection(raw, names);
  if (!sec) {
    const base = raw.replace(/\n+$/, '');
    return `${base}${base ? '\n\n' : ''}## ${title}\n\n${trimBlankEdges(build(null))}\n`;
  }
  const heading = lines[sec.start];
  const inner = lines.slice(sec.start + 1, sec.end);
  let lead = 0;
  while (lead < inner.length && inner[lead].trim() === '') lead++;
  let trail = 0;
  while (trail < inner.length - lead && inner[inner.length - 1 - trail].trim() === '') trail++;
  const leadBlanks = inner.slice(0, lead);
  const trailBlanks = inner.slice(inner.length - trail);
  const coreRaw = inner.slice(lead, inner.length - trail).join('\n');
  const core = trimBlankEdges(build(coreRaw));
  const newInner = [...leadBlanks, ...(core ? core.split('\n') : []), ...trailBlanks];
  return [...lines.slice(0, sec.start + 1), ...newInner, ...lines.slice(sec.end)].join('\n');
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(x => x.trim());
}

function tableKey(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

type GuardedSection = 'attributes' | 'states' | 'transitions' | 'relations';

const GUARDED_SECTION_LABEL: Record<GuardedSection, string> = {
  attributes: 'Attributes', states: 'States', transitions: 'Transitions', relations: 'Relations',
};

function tableHeadersIn(text: string): string[][] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[][] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].trim().startsWith('|') && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      out.push(splitTableRow(lines[i]).map(tableKey));
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) j++;
      i = j - 1;
    }
  }
  return out;
}

function tableSignature(header: string[]): GuardedSection | null {
  const has = (...names: string[]) => names.some(n => header.includes(n));
  if (has('from') && has('to') && has('action', 'command', 'event', 'name', '动作')) return 'transitions';
  if (has('to', 'target', '目标') || (has('entity', '关联实体') && !has('name'))) return 'relations';
  if (has('name', 'field', '字段', '属性') && has('type', 'required', 'enum', 'default', 'ref', 'ref-kind', 'description', '类型', '必填', '枚举', '默认值')) return 'attributes';
  if (has('state') || (has('name') && has('kind', 'initial', 'final', '状态'))) return 'states';
  return null;
}

function looksLikeStatesList(text: string): boolean {
  return text.split(/\r?\n/).some(line =>
    /^\s*[-*]\s+[A-Za-z_][\w-]*\s*[（(][^）)]*(?:initial|final|suspended|初始|终态|挂起)[^）)]*[）)]/i.test(line));
}

/** 目标章节未找到时，探测正文里是否存在疑似该章节的未识别标题或表格/列表，避免追加重复章节 */
function findSuspectSection(body: string, key: GuardedSection): string | undefined {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const m = line.match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    const heading = m[2].trim();
    if (!heading || sectionTitleKind(heading)) continue;
    if (sectionTitleHasDomainKeyword(heading, key)) return `未识别的章节标题「${heading}」`;
  }
  for (const header of tableHeadersIn(body)) {
    if (tableSignature(header) === key) return `疑似 ${GUARDED_SECTION_LABEL[key]} 表格（列: ${header.join(' | ')}）`;
  }
  if (key === 'states' && looksLikeStatesList(body)) return '疑似 States 列表';
  return undefined;
}

function guardSectionAppend(body: string, key: GuardedSection): void {
  const names = SECTION_ALIASES[key];
  if (findSection(body, names)) return;
  const suspect = findSuspectSection(body, key);
  if (!suspect) return;
  throw new Error(
    `未找到可识别的 ${GUARDED_SECTION_LABEL[key]} 章节，但正文中${suspect}，已拒绝写入以避免追加重复章节；请先修正该标题或手动编辑。`,
  );
}

function findTable(lines: string[]): { start: number; end: number; header: string[]; rows: string[][] } | null {
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].trim().startsWith('|') && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitTableRow(lines[i]);
      let j = i + 2;
      const rows: string[][] = [];
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[j]));
        j++;
      }
      return { start: i, end: j, header, rows };
    }
  }
  return null;
}

function renderTable(header: string[], rows: string[][]): string {
  const cell = (cells: string[]) => `| ${header.map((_, i) => (cells[i] ?? '').trim()).join(' | ')} |`;
  return [cell(header), `|${header.map(() => '---').join('|')}|`, ...rows.map(cell)].join('\n');
}

function colValue(header: string[], row: string[], col: string): string {
  const idx = header.findIndex(h => tableKey(h) === col);
  return idx >= 0 ? (row[idx] ?? '').trim() : '';
}

function ensureColumns(header: string[], canonical: string[]): string[] {
  const out = header.slice();
  const keys = new Set(out.map(tableKey));
  for (const c of canonical) {
    if (!keys.has(c)) {
      out.push(c);
      keys.add(c);
    }
  }
  return out;
}

interface MergeTableOpts<T> {
  existingCore: string | null;
  fallback: () => string;
  canonicalHeader: string[];
  keyCols: string[];
  keyOf: (item: T) => string;
  items: T[];
  buildRow: (
    item: T,
    existing: string[] | undefined,
    cells: string[],
    headerKeys: string[],
  ) => void;
}

function mergeTableSection<T>(opts: MergeTableOpts<T>): string {
  const { existingCore, fallback, canonicalHeader, keyCols, keyOf, items, buildRow } = opts;
  if (existingCore == null) return fallback();
  const lines = existingCore.split('\n');
  const tbl = findTable(lines);
  let header: string[];
  let baseRows: string[][];
  let preservedLines: string[] = [];
  let replaceStart: number;
  let replaceEnd: number;
  if (tbl) {
    header = ensureColumns(tbl.header, canonicalHeader);
    baseRows = tbl.rows;
    replaceStart = tbl.start;
    replaceEnd = tbl.end;
  } else {
    header = canonicalHeader.slice();
    baseRows = [];
    replaceStart = 0;
    replaceEnd = 0;
  }
  const headerKeys = header.map(tableKey);
  const queues = new Map<string, string[][]>();
  for (const r of baseRows) {
    const k = keyCols.map(c => colValue(tbl ? tbl.header : header, r, c)).join('\u0000');
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k)!.push(r);
  }
  const rows: string[][] = [];
  for (const item of items) {
    const q = queues.get(keyOf(item));
    const existing = q && q.length ? q.shift() : undefined;
    const cells = header.map((_, i) => (existing?.[i] ?? '').trim());
    buildRow(item, existing, cells, headerKeys);
    rows.push(cells);
  }
  const rendered = renderTable(header, rows).split('\n');
  if (tbl) {
    preservedLines = [...lines.slice(0, replaceStart), ...rendered, ...lines.slice(replaceEnd)];
  } else {
    const trimmed = existingCore.trim();
    preservedLines = trimmed ? [...trimmed.split('\n'), '', ...rendered] : rendered;
  }
  return preservedLines.join('\n');
}

function makeSetter(headerKeys: string[], cells: string[], existing: string[] | undefined) {
  return (col: string, value: string, eq?: (old: string, desired: string) => boolean) => {
    const idx = headerKeys.indexOf(col);
    if (idx < 0) return;
    const old = cells[idx] ?? '';
    if (existing !== undefined && eq && eq(old, value)) return;
    cells[idx] = value;
  };
}

function sameListCell(oldCell: string, desiredCell: string): boolean {
  if (oldCell.trim() === desiredCell.trim()) return true;
  const split = (s: string) => s.replace(/[\[\]]/g, '').split(/[,\uFF0C|]/).map(x => x.trim()).filter(Boolean);
  const a = split(oldCell);
  const b = split(desiredCell);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameDefaultCell(oldCell: string, desiredCell: string): boolean {
  const o = oldCell.trim();
  const d = desiredCell.trim();
  if (o === d) return true;
  if (d === '') return o === '';
  return o.replace(/^["']|["']$/g, '') === d;
}

function renderAttributesMerged(existingCore: string | null, attrs: ParsedSpec['attributes']): string {
  return mergeTableSection({
    existingCore,
    fallback: () => renderAttributesTable(attrs),
    canonicalHeader: ['name', 'type', 'required', 'enum', 'default', 'ref'],
    keyCols: ['name'],
    keyOf: a => a.name,
    items: attrs,
    buildRow: (a, existing, cells, headerKeys) => {
      const set = makeSetter(headerKeys, cells, existing);
      set('name', a.name);
      // N11：未改动的旧行中，空单元格不要被默认值 string / false 填满
      set('type', a.type ?? 'string', old => a.type === undefined && old === '');
      set('required', a.required ? 'true' : 'false', old => a.required === undefined && old === '');
      set('enum', a.enum?.length ? `[${a.enum.join(', ')}]` : '', sameListCell);
      set('default', a.default === undefined || a.default === null ? '' : String(a.default), sameDefaultCell);
      set('ref', a.ref ?? '', old => a.ref === undefined && old === '');
      if (a.refKind !== undefined) {
        set('ref-kind', a.refKind);
        set('relation', a.refKind);
      }
    },
  });
}

function renderTransitionsMerged(existingCore: string | null, trans: ParsedSpec['transitions']): string {
  return mergeTableSection({
    existingCore,
    fallback: () => renderTransitionsTable(trans),
    canonicalHeader: ['action', 'from', 'to', 'guard', 'raises'],
    keyCols: ['action', 'from', 'to'],
    keyOf: t => [t.action, t.from, t.to].join('\u0000'),
    items: trans,
    buildRow: (t, existing, cells, headerKeys) => {
      const set = makeSetter(headerKeys, cells, existing);
      set('action', t.action);
      set('from', t.from);
      set('to', t.to);
      set('guard', t.guard ?? '');
      set('raises', t.raises?.length ? `[${t.raises.join(', ')}]` : '', sameListCell);
      if (t.sideEffects !== undefined) {
        set('side-effects', t.sideEffects);
        set('sideeffects', t.sideEffects);
      }
    },
  });
}

function normalizeRelationTarget(to: string | undefined): string {
  if (!to) return '';
  return entityNameOf(to);
}

function renderRelationsMerged(existingCore: string | null, rels: ParsedSpec['relations']): string {
  // N25：写回时归一 snake_case/kebab-case 实体引用（work_order → WorkOrder），已为 PascalCase 的原样保留
  const items = rels.map(r => ({ ...r, to: normalizeRelationTarget(r.to) }));
  return mergeTableSection({
    existingCore,
    fallback: () => renderRelationsTable(items),
    canonicalHeader: ['to', 'kind', 'field'],
    keyCols: ['to', 'field'],
    keyOf: r => [r.to, r.field ?? ''].join('\u0000'),
    items,
    buildRow: (r, existing, cells, headerKeys) => {
      const set = makeSetter(headerKeys, cells, existing);
      set('to', r.to);
      set('kind', r.kind);
      set('field', r.field ?? '');
    },
  });
}

function extractStateTail(rest: string): string {
  const t = rest.trim();
  if (!t) return '';
  if (/^(--|—|#)/.test(t)) return t;
  return `-- ${t}`;
}

function renderStatesMerged(existingCore: string | null, states: ParsedSpec['states'], initial: string): string {
  const renderLine = (s: { name: string; kind?: string }, tails: Map<string, string>) => {
    const marks: string[] = [];
    if (s.name === initial) marks.push('initial');
    if (s.kind === 'final') marks.push('final');
    if (s.kind === 'suspended') marks.push('suspended');
    const tail = tails.get(s.name);
    return `- ${s.name}${marks.length ? ` (${marks.join(', ')})` : ''}${tail ? ` ${tail}` : ''}`;
  };
  if (existingCore == null) return renderStatesList(states, initial);
  const lines = existingCore.split('\n');
  const tails = new Map<string, string>();
  const markerWords = new Set(['initial', 'final', 'suspended', '初始', '终态', '挂起']);
  for (const line of lines) {
    const m = line.match(/^\s*[-*]\s+([A-Za-z_][\w-]*)(.*)$/);
    if (!m) continue;
    // N11：保留括号里的业务说明（如 `(审核中：由主管确认)` / `(已作废 -- 需归档)`），只丢弃 initial/final/suspended 标记
    let rest = (m[2] ?? '').trim();
    const descParts: string[] = [];
    let pm: RegExpMatchArray | null;
    while ((pm = rest.match(/^[（(]([^）)]*)[）)]\s*/))) {
      const inner = (pm[1] ?? '').trim();
      if (!markerWords.has(inner.toLowerCase())) descParts.push(pm[0].trim());
      rest = rest.slice(pm[0].length);
    }
    const tail = rest.trim() ? extractStateTail(rest) : '';
    const preserved = [descParts.join(' '), tail].filter(Boolean).join(' ');
    if (preserved && !tails.has(m[1])) tails.set(m[1], preserved);
  }
  const stateLines = states.map(s => renderLine(s, tails));
  const bulletIdx: number[] = [];
  lines.forEach((l, i) => {
    if (/^\s*[-*]\s+[A-Za-z_][\w-]*/.test(l)) bulletIdx.push(i);
  });
  if (!bulletIdx.length) {
    const preserved = existingCore.trim();
    const body = stateLines.join('\n');
    return preserved ? `${preserved}\n\n${body}` : body;
  }
  const first = bulletIdx[0];
  const last = bulletIdx[bulletIdx.length - 1];
  const before = lines.slice(0, first);
  const after = lines.slice(last + 1);
  const others = lines.slice(first, last + 1).filter(l => l.trim() && !/^\s*[-*]\s+/.test(l));
  return [...before, ...stateLines, ...others, ...after].join('\n');
}

function renderListMerged(existingCore: string | null, items: string[]): string {
  const newLines = items.filter(Boolean);
  if (existingCore == null) return newLines.join('\n');
  const lines = existingCore.split('\n');
  const bulletIdx: number[] = [];
  lines.forEach((l, i) => {
    if (/^\s*[-*]\s+/.test(l)) bulletIdx.push(i);
  });
  if (!bulletIdx.length) {
    const preserved = existingCore.trim();
    const body = newLines.join('\n');
    return preserved ? `${preserved}\n\n${body}` : body;
  }
  const first = bulletIdx[0];
  const last = bulletIdx[bulletIdx.length - 1];
  const others = lines.slice(first, last + 1).filter(l => l.trim() && !/^\s*[-*]\s+/.test(l));
  return [...lines.slice(0, first), ...newLines, ...others, ...lines.slice(last + 1)].join('\n');
}

export interface SpecPatch {
  owner?: string;
  context?: string;
  ui?: boolean;
  version?: string;
  summary?: string;
  initial?: string;
  states?: ParsedSpec['states'];
  transitions?: ParsedSpec['transitions'];
  attributes?: ParsedSpec['attributes'];
  invariants?: ParsedSpec['invariants'];
  relations?: ParsedSpec['relations'];
  sideEffects?: string[];
}

/** 仅改写发生变化的前置字段行，保留其余行（含引号风格、tags）原样 */
function patchFrontmatterText(text: string, changes: Record<string, any>): string {
  const lines = text.split('\n');
  for (const [k, v] of Object.entries(changes)) {
    const idx = lines.findIndex(l => new RegExp(`^${k}\\s*:`).test(l));
    const line = `${k}: ${formatScalar(v)}`;
    if (idx >= 0) lines[idx] = line;
    else lines.push(line);
  }
  return lines.join('\n');
}

/** 结构化编辑 → 新 md 内容（保留原有未知段落/额外列/状态说明，仅重写受影响段落与发生变化的 frontmatter 字段） */
export function applySpecPatch(raw: string, patch: SpecPatch): string {
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = /\r\n/.test(raw) ? '\r\n' : '\n';
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const fmMatch = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  const { data: fm, body } = splitFrontmatter(normalized);
  const nextFm = { ...fm };
  const fmChanges: Record<string, any> = {};
  for (const k of ['owner', 'context', 'ui', 'version', 'summary', 'initial'] as const) {
    if (patch[k] !== undefined) {
      nextFm[k] = patch[k];
      if (patch[k] !== fm[k]) fmChanges[k] = patch[k];
    }
  }
  let bodyOut = body;
  if (patch.states) {
    guardSectionAppend(bodyOut, 'states');
    const states = patch.states;
    const initial = patch.initial ?? String(nextFm.initial ?? '');
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.states, 'States', existing => renderStatesMerged(existing, states, initial));
  } else if (patch.initial) {
    const sec = findSection(bodyOut, SECTION_ALIASES.states);
    if (sec) {
      const lines = bodyOut.split('\n');
      for (let i = sec.start + 1; i < sec.end; i++) {
        if (/^\s*[-*]\s+/.test(lines[i])) {
          lines[i] = lines[i].replace(/[（(]([^）)]*(initial|初始)[^）)]*)[）)]/gi, '').replace(/\s+$/, '');
        }
      }
      bodyOut = lines.join('\n');
    }
  }
  if (patch.transitions) {
    guardSectionAppend(bodyOut, 'transitions');
    const transitions = patch.transitions;
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.transitions, 'Transitions', existing => renderTransitionsMerged(existing, transitions));
  }
  if (patch.attributes) {
    guardSectionAppend(bodyOut, 'attributes');
    const attributes = patch.attributes;
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.attributes, 'Attributes', existing => renderAttributesMerged(existing, attributes));
  }
  if (patch.invariants) {
    const invs = patch.invariants;
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.invariants, 'Invariants', existing => renderListMerged(existing, invs.map(i => `- ${i.id}: ${i.expr}`)));
  }
  if (patch.relations) {
    guardSectionAppend(bodyOut, 'relations');
    const relations = patch.relations;
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.relations, 'Relations', existing => renderRelationsMerged(existing, relations));
  }
  if (patch.sideEffects) {
    const sideEffects = patch.sideEffects;
    bodyOut = replaceSection(bodyOut, SECTION_ALIASES.sideEffects, 'Side Effects', existing => renderListMerged(existing, sideEffects.map(s => `- ${s}`)));
  }
  const fmText = fmMatch
    ? (Object.keys(fmChanges).length ? patchFrontmatterText(fmMatch[1], fmChanges) : fmMatch[1])
    : stringifySimpleYaml(nextFm);
  const out = `---\n${fmText}\n---\n${bodyOut.startsWith('\n') ? bodyOut : '\n' + bodyOut}`;
  return bom + (eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out);
}

export function serializeSpec(spec: ParsedSpec): string {
  const fm: Record<string, any> = {
    name: spec.name,
    ...(spec.owner ? { owner: spec.owner } : {}),
    ...(spec.context ? { context: spec.context } : {}),
    ...(spec.ui !== undefined ? { ui: spec.ui } : {}),
    ...(spec.version ? { version: spec.version } : {}),
    ...(spec.summary ? { summary: spec.summary } : {}),
    initial: spec.initial,
  };
  const parts = [
    '---', stringifySimpleYaml(fm), '---', '',
    `# ${spec.name} 规格`, '',
    '## Attributes', '', renderAttributesTable(spec.attributes), '',
    '## States', '', renderStatesList(spec.states, spec.initial), '',
    '## Transitions', '', renderTransitionsTable(spec.transitions), '',
    '## Invariants', '', renderInvariantsList(spec.invariants), '',
    '## Relations', '', renderRelationsTable(spec.relations), '',
    '## Side Effects', '', spec.sideEffects.map(s => `- ${s}`).join('\n'), '',
  ];
  return parts.join('\n');
}
