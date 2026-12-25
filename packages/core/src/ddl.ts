import type {
  ParsedDdlColumn, ParsedDdlFile, ParsedDdlForeignKey, ParsedDdlIndex, ParsedDdlTable,
} from './types.js';

/** P1 仅支持 PostgreSQL DDL；其他方言目录由 R-DDL-01 拒绝 */
export const DDL_DIALECTS = ['postgresql'] as const;
export const PG_DDL_PREFIX = 'db/ddl/postgresql/';

/** 解析 DDL 文件头：-- @dialect postgresql / -- @modelHash <hash> */
export function parseDdlHeader(content: string): { dialect?: string; modelHash?: string } {
  const head = content.replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 30).join('\n');
  const dialect = head.match(/^\s*--\s*@dialect\s+([A-Za-z0-9_-]+)\s*$/m)?.[1]?.toLowerCase();
  const modelHash = head.match(/^\s*--\s*@modelHash\s+([A-Za-z0-9]+)\s*$/m)?.[1];
  return { dialect, modelHash };
}

const IDENT = '"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*';

function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < sql.length) {
        const c = sql[i];
        out += c;
        if (c === quote) {
          if (sql[i + 1] === quote) {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function splitTopLevel(s: string, sep = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === quote) {
        if (s[i + 1] === quote) { cur += s[i + 1]; i++; } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      cur += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) { cur += sql[i + 1]; i++; } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ';' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function readParen(s: string, start: number): { content: string; end: number } | null {
  if (s[start] !== '(') return null;
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) {
        if (s[i + 1] === quote) i++; else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return { content: s.slice(start + 1, i), end: i };
    }
  }
  return null;
}

function unquoteIdent(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/""/g, '"').toLowerCase();
  }
  return t.toLowerCase();
}

export function parseQualifiedName(raw: string): { schema?: string; name: string } {
  const parts = splitTopLevel(raw.trim(), '.')
    .map(p => unquoteIdent(p))
    .filter(p => p !== '');
  if (parts.length >= 2) return { schema: parts[parts.length - 2], name: parts[parts.length - 1] };
  return { name: parts[0] ?? '' };
}

function genericTokens(s: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(') {
      const p = readParen(s, i);
      if (p) { tokens.push(s.slice(i, p.end + 1)); i = p.end + 1; continue; }
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === ch) {
          if (s[j + 1] === ch) { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      tokens.push(s.slice(i, j));
      i = j;
      continue;
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(ch)) {
      let j = i + 1;
      while (j < s.length && /[A-Za-z0-9_$\u0080-\uffff]/.test(s[j])) j++;
      tokens.push(s.slice(i, j));
      i = j;
      continue;
    }
    tokens.push(ch);
    i++;
  }
  return tokens;
}

/** 合并被 tokenizer 拆开的限定名（a . b） */
function joinQualified(tokens: string[], start: number): { raw: string; next: number } {
  let raw = '';
  let i = start;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === '.') { raw += '.'; i++; continue; }
    if (/^["A-Za-z_\u0080-\uffff]/.test(t)) {
      raw += t;
      i++;
      if (tokens[i] === '.') continue;
      break;
    }
    break;
  }
  return { raw, next: i };
}

function parseColumnList(raw: string): string[] {
  return splitTopLevel(raw, ',')
    .map(x => unquoteIdent(x.trim().replace(/\s+(?:asc|desc)\b/i, '').trim()))
    .filter(x => x && !/^(asc|desc)$/i.test(x));
}

const COLUMN_CONSTRAINT_KEYWORDS = new Set([
  'not', 'null', 'default', 'primary', 'references', 'check', 'unique', 'constraint', 'generated', 'collate',
]);

function normalizeTypeText(raw: string): string {
  return raw
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*\)\s*/g, ')')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 物理类型归一化：别名（int4/int8/bool/decimal/character varying/timestamp with time zone）与原类型对齐 */
export function normalizePhysicalType(raw: string): string {
  let t = normalizeTypeText(raw.toLowerCase());
  t = t
    .replace(/^timestamp(\([^)]*\))?\s+with\s+time\s+zone$/, (_m, a) => `timestamptz${a ?? ''}`)
    .replace(/^timestamp(\([^)]*\))?\s+without\s+time\s+zone$/, (_m, a) => `timestamp${a ?? ''}`)
    .replace(/^time(\([^)]*\))?\s+with\s+time\s+zone$/, (_m, a) => `timetz${a ?? ''}`)
    .replace(/^character\s+varying/, 'varchar')
    .replace(/^character\b/, 'char');
  t = t.replace(/\s+/g, '');
  const m = t.match(/^([a-z_][a-z0-9_]*)(\([^)]*\))?(.*)$/);
  if (!m) return t;
  const alias: Record<string, string> = {
    int: 'integer', int4: 'integer', int8: 'bigint', bool: 'boolean', decimal: 'numeric',
  };
  return `${alias[m[1]] ?? m[1]}${m[2] ?? ''}${m[3] ?? ''}`;
}

function parseDefault(tokens: string[]): string | undefined {
  const idx = tokens.findIndex(t => t.toLowerCase() === 'default');
  if (idx < 0) return undefined;
  const parts: string[] = [];
  for (let i = idx + 1; i < tokens.length; i++) {
    const low = tokens[i].toLowerCase();
    if (parts.length === 0 && low === 'null') { parts.push(tokens[i]); continue; }
    if (COLUMN_CONSTRAINT_KEYWORDS.has(low)) break;
    parts.push(tokens[i]);
  }
  const text = normalizeTypeText(parts.join(' '));
  return text || undefined;
}

function parseColumnDef(tokens: string[]): {
  column: ParsedDdlColumn;
  foreignKey?: ParsedDdlForeignKey;
  checks: string[];
} | null {
  if (tokens.length < 2) return null;
  const name = unquoteIdent(tokens[0]);
  if (!name || /^constraint$/i.test(tokens[0])) return null;
  let typeEnd = 1;
  while (typeEnd < tokens.length && !COLUMN_CONSTRAINT_KEYWORDS.has(tokens[typeEnd].toLowerCase())) typeEnd++;
  const typeRaw = normalizeTypeText(tokens.slice(1, typeEnd).join(' '));
  if (!typeRaw) return null;
  const restTokens = tokens.slice(typeEnd);
  const restJoined = restTokens.join(' ').replace(/\s*\.\s*/g, '.');

  const notNull = /\bnot\s+null\b/i.test(restJoined);
  const primaryKey = /\bprimary\s+key\b/i.test(restJoined);
  const defaultValue = parseDefault(restTokens);

  const checks: string[] = [];
  for (let i = 0; i < restTokens.length; i++) {
    if (restTokens[i].toLowerCase() === 'check' && restTokens[i + 1]?.startsWith('(')) {
      const p = readParen(restTokens[i + 1], 0);
      if (p) checks.push(p.content);
    }
  }

  let foreignKey: ParsedDdlForeignKey | undefined;
  const refMatch = restJoined.match(
    new RegExp(`\\breferences\\s+((?:${IDENT})(?:\\s*\\.\\s*(?:${IDENT}))?)\\s*\\(([^)]*)\\)(?:\\s+on\\s+delete\\s+(no\\s+action|restrict|cascade|set\\s+null|set\\s+default))?`, 'i'),
  );
  if (refMatch) {
    const target = parseQualifiedName(refMatch[1]);
    foreignKey = {
      columns: [name],
      refSchema: target.schema,
      refTable: target.name,
      refColumns: parseColumnList(refMatch[2]),
      onDelete: refMatch[3] ? refMatch[3].toLowerCase().replace(/\s+/g, ' ') : undefined,
    };
  }
  return {
    column: {
      name,
      type: normalizePhysicalType(typeRaw),
      notNull,
      defaultValue,
      primaryKey,
    },
    foreignKey,
    checks,
  };
}

function parseTableConstraint(entry: string, table: ParsedDdlTable): boolean {
  let rest = entry.trim();
  let cname: string | undefined;
  const cm = rest.match(new RegExp(`^constraint\\s+(${IDENT})\\s+([\\s\\S]+)$`, 'i'));
  if (cm) {
    cname = unquoteIdent(cm[1]);
    rest = cm[2].trim();
  }
  if (/^primary\s+key\s*\(/i.test(rest)) {
    const p = rest.indexOf('(');
    const paren = p >= 0 ? readParen(rest, p) : null;
    if (paren) table.primaryKey.push(...parseColumnList(paren.content));
    return true;
  }
  if (/^foreign\s+key\s*\(/i.test(rest)) {
    const fm = rest.match(
      new RegExp(`^foreign\\s+key\\s*\\(([^)]*)\\)\\s*references\\s+((?:${IDENT})(?:\\s*\\.\\s*(?:${IDENT}))?)\\s*\\(([^)]*)\\)(?:\\s+on\\s+delete\\s+(no\\s+action|restrict|cascade|set\\s+null|set\\s+default))?`, 'i'),
    );
    if (fm) {
      const target = parseQualifiedName(fm[2]);
      table.foreignKeys.push({
        columns: parseColumnList(fm[1]),
        refSchema: target.schema,
        refTable: target.name,
        refColumns: parseColumnList(fm[3]),
        onDelete: fm[4] ? fm[4].toLowerCase().replace(/\s+/g, ' ') : undefined,
      });
    }
    return true;
  }
  if (/^check\s*\(/i.test(rest)) {
    const p = rest.indexOf('(');
    const paren = p >= 0 ? readParen(rest, p) : null;
    if (paren) table.checks.push(paren.content);
    return true;
  }
  if (/^unique\s*\(/i.test(rest)) {
    const p = rest.indexOf('(');
    const paren = p >= 0 ? readParen(rest, p) : null;
    if (paren) table.uniqueConstraints.push({ name: cname, columns: parseColumnList(paren.content) });
    return true;
  }
  if (/^exclude\b/i.test(rest)) return true;
  return false;
}

function parseCreateTable(stmt: string): ParsedDdlTable | null {
  const m = stmt.match(/^create\s+(?:unlogged\s+|temporary\s+|temp\s+)?table\s+(?:if\s+not\s+exists\s+)?([\s\S]+?)\s*\(/i);
  if (!m) return null;
  const openIdx = m[0].length - 1;
  const paren = readParen(stmt, openIdx);
  if (!paren) return null;
  const qualified = parseQualifiedName(m[1]);
  if (!qualified.name) return null;
  const table: ParsedDdlTable = {
    schema: qualified.schema,
    name: qualified.name,
    columns: [],
    primaryKey: [],
    foreignKeys: [],
    checks: [],
    uniqueConstraints: [],
  };
  for (const rawEntry of splitTopLevel(paren.content, ',')) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (parseTableConstraint(entry, table)) continue;
    const tokens = genericTokens(entry);
    const parsed = parseColumnDef(tokens);
    if (!parsed) continue;
    table.columns.push(parsed.column);
    if (parsed.column.primaryKey && !table.primaryKey.includes(parsed.column.name)) {
      table.primaryKey.push(parsed.column.name);
    }
    if (parsed.foreignKey) table.foreignKeys.push(parsed.foreignKey);
    table.checks.push(...parsed.checks);
  }
  return table;
}

function parseCreateIndex(stmt: string): ParsedDdlIndex | null {
  const m = stmt.match(
    new RegExp(`^create\\s+(unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?((?:${IDENT})(?:\\s*\\.\\s*(?:${IDENT}))?)\\s+on\\s+(?:only\\s+)?((?:${IDENT})(?:\\s*\\.\\s*(?:${IDENT}))?)\\s*(?:using\\s+[A-Za-z0-9_]+\\s*)?\\(`, 'i'),
  );
  if (!m) return null;
  const openIdx = m[0].length - 1;
  const paren = readParen(stmt, openIdx);
  if (!paren) return null;
  const idxName = parseQualifiedName(m[2]);
  const tableName = parseQualifiedName(m[3]);
  const tail = stmt.slice(paren.end + 1).trim();
  const whereMatch = tail.match(/^where\s+([\s\S]+)$/i);
  return {
    name: idxName.name,
    schema: tableName.schema,
    table: tableName.name,
    columns: parseColumnList(paren.content),
    unique: !!m[1],
    where: whereMatch ? whereMatch[1].trim() : undefined,
  };
}

export function parsePostgresDdl(file: { path: string; content: string }): ParsedDdlFile {
  const header = parseDdlHeader(file.content);
  const body = stripSqlComments(file.content);
  const tables: ParsedDdlTable[] = [];
  const indexes: ParsedDdlIndex[] = [];
  for (const stmt of splitStatements(body)) {
    if (/^create\s+(?:unique\s+)?index\b/i.test(stmt)) {
      const idx = parseCreateIndex(stmt);
      if (idx) indexes.push(idx);
      continue;
    }
    if (/^create\s+(?:unlogged\s+|temporary\s+|temp\s+)?table\b/i.test(stmt)) {
      const table = parseCreateTable(stmt);
      if (table) tables.push(table);
    }
  }
  return {
    path: file.path.replace(/\\/g, '/'),
    dialect: header.dialect,
    modelHash: header.modelHash,
    tables,
    indexes,
    raw: file.content,
  };
}
