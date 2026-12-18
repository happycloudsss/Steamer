import type { ParsedSpec } from './types.js';
import { splitFrontmatter } from './yaml.js';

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

function findSection(raw: string, names: string[]): { start: number; end: number } | null {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    if (start < 0) {
      if (names.some(n => m[2].trim().toLowerCase().includes(n.toLowerCase()))) {
        start = i;
        level = m[1].length;
      }
    } else if (m[1].length <= level) {
      return { start, end: i };
    }
  }
  if (start >= 0) return { start, end: lines.length };
  return null;
}

function replaceSection(raw: string, names: string[], title: string, content: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const sec = findSection(normalized, names);
  if (sec) {
    const lines = normalized.split('\n');
    const before = lines.slice(0, sec.start);
    const heading = lines[sec.start];
    const after = lines.slice(sec.end);
    return [...before, heading, '', content, '', ...after].join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }
  return `${normalized.trimEnd()}\n\n## ${title}\n\n${content}\n`;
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

/** 结构化编辑 → 新 md 内容（保留原有未知段落，仅重写受影响段落与发生变化的 frontmatter 字段） */
export function applySpecPatch(raw: string, patch: SpecPatch): string {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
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
    const initial = patch.initial ?? String(nextFm.initial ?? '');
    bodyOut = replaceSection(bodyOut, ['states', '状态'], 'States', renderStatesList(patch.states, initial));
  } else if (patch.initial) {
    const sec = findSection(bodyOut, ['states', '状态']);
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
    bodyOut = replaceSection(bodyOut, ['transitions', '转移'], 'Transitions', renderTransitionsTable(patch.transitions));
  }
  if (patch.attributes) {
    bodyOut = replaceSection(bodyOut, ['attributes', '属性', '字段'], 'Attributes', renderAttributesTable(patch.attributes));
  }
  if (patch.invariants) {
    bodyOut = replaceSection(bodyOut, ['invariants', '不变式'], 'Invariants', renderInvariantsList(patch.invariants));
  }
  if (patch.relations) {
    bodyOut = replaceSection(bodyOut, ['relations', '关联', '关系'], 'Relations', renderRelationsTable(patch.relations));
  }
  if (patch.sideEffects) {
    bodyOut = replaceSection(bodyOut, ['side effects', 'sideeffects', '副作用', '跨聚合'], 'Side Effects', patch.sideEffects.map(s => `- ${s}`).join('\n'));
  }
  const fmText = fmMatch
    ? (Object.keys(fmChanges).length ? patchFrontmatterText(fmMatch[1], fmChanges) : fmMatch[1])
    : stringifySimpleYaml(nextFm);
  return `---\n${fmText}\n---\n${bodyOut.startsWith('\n') ? bodyOut : '\n' + bodyOut}`.replace(/\r\n/g, '\n');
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
