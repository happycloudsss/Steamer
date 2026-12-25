import type { ParsedSchemaConventions, ParsedSchemaModel } from './types.js';

export interface SchemaRelationEdge {
  id: string;
  from: string;       // 引用方模型名
  to: string;         // 被引用模型名
  fromTable: string;  // schema.table
  toTable: string;
  column: string;
  refColumn: string;
  refKind: string;    // physical | logical
  onDelete?: string;
}

function tableKey(model: ParsedSchemaModel): string {
  return model.schema ? `${model.schema}.${model.table}` : model.table;
}

function mermaidId(model: ParsedSchemaModel): string {
  return `${model.schema ? `${model.schema}_` : ''}${model.table}`.replace(/[^A-Za-z0-9_]/g, '_');
}

/** 逻辑模型间的引用关系（供 ER 图与导出使用） */
export function schemaRelations(models: ParsedSchemaModel[]): SchemaRelationEdge[] {
  const byName = new Map(models.map(m => [m.name, m]));
  const out: SchemaRelationEdge[] = [];
  const sorted = [...models].sort((a, b) => a.name.localeCompare(b.name));
  for (const model of sorted) {
    for (const col of model.columns) {
      if (!col.ref?.model || !col.ref.column) continue;
      const target = byName.get(col.ref.model);
      if (!target) continue;
      out.push({
        id: `${model.name}.${col.name}->${target.name}.${col.ref.column}`,
        from: model.name,
        to: target.name,
        fromTable: tableKey(model),
        toTable: tableKey(target),
        column: col.name,
        refColumn: col.ref.column,
        refKind: col.refKind ?? 'physical',
        onDelete: col.onDelete,
      });
    }
  }
  return out;
}

/** Mermaid erDiagram 导出（逻辑模型层） */
export function toMermaidEr(models: ParsedSchemaModel[]): string {
  const sorted = [...models].sort((a, b) => a.name.localeCompare(b.name));
  const lines: string[] = ['erDiagram'];
  for (const model of sorted) {
    lines.push(`  ${mermaidId(model)} {`);
    for (const col of model.columns) {
      const type = col.type.replace(/[^A-Za-z0-9_(,)]/g, '_') || 'text';
      const keys: string[] = [];
      if (col.primaryKey) keys.push('PK');
      if (col.foreignKey) keys.push('FK');
      const keyPart = keys.length ? ` ${keys.join(',')}` : '';
      const comment = col.comment ? ` "${col.comment.replace(/"/g, "'")}"` : '';
      lines.push(`    ${type} ${col.name}${keyPart}${comment}`);
    }
    lines.push('  }');
  }
  for (const rel of schemaRelations(models)) {
    const src = mermaidId(models.find(m => m.name === rel.from)!);
    const dst = mermaidId(models.find(m => m.name === rel.to)!);
    const line = rel.refKind === 'physical' ? '}o--||' : '}o..||';
    const label = `${rel.column}${rel.refKind === 'logical' ? ' (logical)' : ''}`;
    lines.push(`  ${src} ${line} ${dst} : "${label}"`);
  }
  return lines.join('\n') + '\n';
}

function dbmlDefault(col: ParsedSchemaModel['columns'][number]): string | undefined {
  if (col.defaultValue === undefined) return undefined;
  const v = col.defaultValue;
  if (col.baseType === 'enum') return `'${v.replace(/'/g, "''")}'`;
  if (col.baseType === 'boolean') return /^(true|false)$/i.test(v) ? v.toLowerCase() : `'${v}'`;
  if (['integer', 'bigint', 'decimal'].includes(col.baseType) && /^-?\d+(\.\d+)?$/.test(v)) return v;
  if (/^'.*'$/.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

function dbmlColumnLine(col: ParsedSchemaModel['columns'][number]): string {
  const type = col.baseType === 'enum' ? 'text' : col.type;
  const attrs: string[] = [];
  if (col.primaryKey) attrs.push('pk');
  if (!col.nullable && !col.primaryKey) attrs.push('not null');
  const def = dbmlDefault(col);
  if (def !== undefined) attrs.push(`default: ${def}`);
  const note = [
    col.baseType === 'enum' && col.enumValues?.length ? `enum: ${col.enumValues.join(', ')}` : '',
    col.comment ?? '',
  ].filter(Boolean).join(' | ');
  if (note) attrs.push(`note: '${note.replace(/'/g, "\\'")}'`);
  return `    ${col.name} ${type}${attrs.length ? ` [${attrs.join(', ')}]` : ''}`;
}

/** DBML 导出（逻辑模型层；跨模块逻辑引用以 Ref 备注标记） */
export function toDbml(models: ParsedSchemaModel[]): string {
  const sorted = [...models].sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(models.map(m => [m.name, m]));
  const blocks: string[] = [];
  for (const model of sorted) {
    const lines: string[] = [`Table ${tableKey(model)} {`];
    for (const col of model.columns) lines.push(dbmlColumnLine(col));
    if (model.indexes.length) {
      lines.push('');
      lines.push('  indexes {');
      for (const idx of model.indexes) {
        const cols = idx.columns.length > 1 ? `(${idx.columns.join(', ')})` : (idx.columns[0] ?? '');
        const attrs: string[] = [`name: '${idx.name}'`];
        if (idx.unique) attrs.push('unique');
        if (idx.where) attrs.push(`note: 'where ${idx.where.replace(/'/g, "\\'")}'`);
        lines.push(`    ${cols} [${attrs.join(', ')}]`);
      }
      lines.push('  }');
    }
    lines.push('}');
    blocks.push(lines.join('\n'));
  }
  const refs: string[] = [];
  for (const rel of schemaRelations(models)) {
    const target = byName.get(rel.to);
    const srcTable = rel.fromTable;
    const dstTable = target ? tableKey(target) : rel.toTable;
    const op = '>';
    const attrs: string[] = [];
    if (rel.refKind === 'physical' && rel.onDelete) attrs.push(`delete: ${rel.onDelete}`);
    if (rel.refKind === 'logical') attrs.push("note: 'logical reference'");
    refs.push(`Ref: ${srcTable}.${rel.column} ${op} ${dstTable}.${rel.refColumn}${attrs.length ? ` [${attrs.join(', ')}]` : ''}`);
  }
  return [...blocks, ...(refs.length ? ['', ...refs] : [])].join('\n\n').replace(/\n\n\n+/g, '\n\n') + '\n';
}

export function schemaExportContent(
  format: 'mermaid' | 'dbml',
  models: ParsedSchemaModel[],
  _conv?: ParsedSchemaConventions,
): { filename: string; content: string; format: 'mermaid' | 'dbml' } {
  if (format === 'dbml') return { format, filename: 'schema.dbml', content: toDbml(models) };
  return { format: 'mermaid', filename: 'schema-er.mmd', content: toMermaidEr(models) };
}
