import type {
  ParsedSchemaColumn, ParsedSchemaConventions, ParsedSchemaIndex, ParsedSchemaModel, SchemaColumnRef,
  SchemaDialectProfile, SourceFile,
} from './types.js';
import { parseTables, sectionTitleMatches } from './parse.js';
import { splitFrontmatter } from './yaml.js';
import { hashContent, normalize } from './hash.js';

/** 逻辑层只使用与数据库无关的标准类型词；物理类型映射归 dialect profile。 */
export const SCHEMA_LOGICAL_TYPES = [
  'uuid', 'string', 'text', 'integer', 'bigint', 'decimal', 'boolean',
  'timestamp_utc', 'date', 'json', 'bytes', 'enum',
] as const;

export const SCHEMA_MODEL_KINDS = ['entity', 'join', 'infra'] as const;
export const SCHEMA_REF_KINDS = ['physical', 'logical'] as const;
export const SCHEMA_ON_DELETE = ['no action', 'restrict', 'cascade', 'set null', 'set default'] as const;

const COLUMN_SECTION_ALIASES = ['columns', 'column', '列', '字段'] as const;
const INDEX_SECTION_ALIASES = ['indexes', 'index', '索引'] as const;

function capitalize(s: string): string {
  if (!s) return s;
  return s[0].toUpperCase() + s.slice(1);
}

function modelNameFromPath(path: string): string {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? path;
  const stem = base.replace(/\.model\.md$/i, '').replace(/\.(md|json)$/i, '');
  if (/[-_]/.test(stem)) {
    return stem.split(/[-_]+/).filter(Boolean).map(capitalize).join('');
  }
  return capitalize(stem);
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
      }
      if (active && h[1].length <= level) break;
    }
    if (active) out.push(line);
  }
  return out.join('\n');
}

function parseBoolCell(raw: string | undefined, fallback = false): boolean {
  if (raw == null || raw.trim() === '') return fallback;
  return /^(true|yes|1|是)$/i.test(raw.trim());
}

export interface LogicalTypeInfo {
  type: string;
  baseType: string;
  typeArgs: string[];
  enumValues?: string[];
}

/** 解析逻辑类型：uuid / string(64) / decimal(18,4) / enum(Created, Paused) */
export function parseLogicalType(raw: string): LogicalTypeInfo {
  const type = (raw ?? '').trim();
  const enumMatch = type.match(/^enum\s*[\[(](.*)[\])]$/i);
  if (enumMatch) {
    const enumValues = enumMatch[1].split(/[,|]/).map(s => s.trim()).filter(Boolean);
    return { type, baseType: 'enum', typeArgs: [], enumValues };
  }
  const argsMatch = type.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)$/);
  if (argsMatch) {
    return {
      type,
      baseType: argsMatch[1].toLowerCase(),
      typeArgs: argsMatch[2].split(',').map(s => s.trim()).filter(Boolean),
    };
  }
  return { type, baseType: type.toLowerCase(), typeArgs: [] };
}

function parseRef(raw: string): SchemaColumnRef {
  const parts = raw.split('.').map(s => s.trim()).filter(Boolean);
  if (parts.length === 2) {
    return { model: parts[0], column: parts[1], raw };
  }
  return { model: '', column: '', raw };
}

export function parseSchemaModel(file: SourceFile): ParsedSchemaModel {
  const { data: fm, body } = splitFrontmatter(file.content);
  const name = String(fm.model ?? fm.name ?? modelNameFromPath(file.path)).trim();
  const table = String(fm.table ?? '').trim();
  const schemaRaw = fm.schema ?? fm.dbSchema ?? fm.db_schema;
  const schema = schemaRaw === undefined || schemaRaw === null ? undefined : String(schemaRaw).trim() || undefined;
  const mapsToRaw = fm.mapsTo ?? fm.maps_to;
  const mapsTo = mapsToRaw === undefined || mapsToRaw === null ? undefined : String(mapsToRaw).trim() || undefined;
  const contextRaw = fm.context;
  const context = contextRaw === undefined || contextRaw === null ? undefined : String(contextRaw).trim() || undefined;
  const kind = String(fm.kind ?? (mapsTo ? 'entity' : 'infra')).trim().toLowerCase();

  const columns: ParsedSchemaColumn[] = [];
  const columnSection = sectionOf(body, COLUMN_SECTION_ALIASES);
  for (const row of parseTables(columnSection).flat()) {
    const colName = (row.name || row.column || '').trim();
    if (!colName) continue;
    const typeRaw = (row.type ?? '').trim();
    const typeInfo = parseLogicalType(typeRaw);
    const keyTokens = (row.key || row.keys || '').toLowerCase().split(/[,\s|]+/).map(s => s.trim()).filter(Boolean);
    const refRaw = (row.ref || '').trim();
    const ref = refRaw ? parseRef(refRaw) : undefined;
    const refKindRaw = (row.refkind || row['ref-kind'] || '').trim().toLowerCase();
    const refKind = refKindRaw || (ref ? 'physical' : undefined);
    const onDeleteRaw = (row.ondelete || row['on-delete'] || '').trim();
    const defaultValue = row.default != null && row.default.trim() !== '' ? row.default.trim() : undefined;
    const check = row.check?.trim() || undefined;
    const comment = row.comment?.trim() || undefined;
    columns.push({
      name: colName,
      type: typeInfo.type,
      baseType: typeInfo.baseType,
      typeArgs: typeInfo.typeArgs,
      enumValues: typeInfo.enumValues,
      nullable: parseBoolCell(row.nullable, false),
      keyTokens,
      primaryKey: keyTokens.includes('pk'),
      foreignKey: keyTokens.includes('fk') || !!ref,
      defaultValue,
      ref,
      refKind,
      onDelete: onDeleteRaw || undefined,
      check,
      comment,
    });
  }

  const indexes: ParsedSchemaIndex[] = [];
  const indexSection = sectionOf(body, INDEX_SECTION_ALIASES);
  for (const row of parseTables(indexSection).flat()) {
    const idxName = (row.name || '').trim();
    const colsRaw = (row.columns || row.column || '').trim();
    const columnsList = colsRaw
      .replace(/^[\[(]|[)\]]$/g, '')
      .split(',')
      .map(s => s.trim().replace(/\s+(?:asc|desc)$/i, '').trim())
      .filter(Boolean);
    if (!idxName && !columnsList.length) continue;
    indexes.push({
      name: idxName,
      columns: columnsList,
      unique: parseBoolCell(row.unique, false),
      where: row.where?.trim() || undefined,
    });
  }

  return { name, table, schema, mapsTo, context, kind, columns, indexes, path: file.path, raw: file.content };
}

/** 逻辑模型指纹：用于物理 DDL 文件头 @modelHash 的过期检测（与顺序无关，路径+内容） */
export function computeSchemaModelHash(
  models: { path: string; raw: string }[],
  conventions?: { path: string; raw: string },
): string {
  const parts = [...models]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(m => `--- ${m.path.replace(/\\/g, '/')}\n${normalize(m.raw)}`);
  if (conventions) parts.push(`--- ${conventions.path.replace(/\\/g, '/')}\n${normalize(conventions.raw)}`);
  return hashContent(parts.join('\n'));
}

export function parseSchemaConventions(file: SourceFile): ParsedSchemaConventions {
  const { data: fm } = splitFrontmatter(file.content);
  const dialects: Record<string, SchemaDialectProfile> = {};
  const rawDialects = fm.dialects && typeof fm.dialects === 'object' && !Array.isArray(fm.dialects)
    ? fm.dialects as Record<string, any>
    : {};
  for (const [name, raw] of Object.entries(rawDialects)) {
    const types: Record<string, string> = {};
    const rawTypes = raw && typeof raw === 'object' && raw.types && typeof raw.types === 'object' ? raw.types : {};
    for (const [key, value] of Object.entries(rawTypes)) {
      if (value === undefined || value === null) continue;
      types[String(key).toLowerCase()] = String(value);
    }
    const versionRaw = raw?.version;
    const defaultSchemaRaw = raw?.defaultSchema ?? raw?.default_schema;
    dialects[name.toLowerCase()] = {
      version: versionRaw === undefined || versionRaw === null ? undefined : String(versionRaw),
      defaultSchema: defaultSchemaRaw === undefined || defaultSchemaRaw === null ? undefined : String(defaultSchemaRaw),
      types,
    };
  }
  const str = (v: any): string | undefined => (v === undefined || v === null ? undefined : String(v));
  return {
    kind: str(fm.kind),
    naming: str(fm.naming),
    primaryKey: str(fm.primaryKey ?? fm.primary_key),
    physicalFkAcrossModules: str(fm.physicalFkAcrossModules ?? fm.physical_fk_across_modules),
    enumStrategy: str(fm.enumStrategy ?? fm.enum_strategy),
    dialects,
    path: file.path,
    raw: file.content,
  };
}
