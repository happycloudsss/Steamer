import type {
  ParsedDdlFile, ParsedDdlIndex, ParsedDdlTable, ParsedSchemaColumn, ParsedSchemaConventions, ParsedSchemaModel,
} from './types.js';
import { normalizePhysicalType } from './ddl.js';
import { computeSchemaModelHash } from './schema.js';
import { expectedPhysicalType } from './lint/ddl-rules.js';

export type SchemaDiffAction =
  | 'create_table' | 'add_column' | 'alter_column' | 'create_index' | 'add_fk' | 'manual';

export interface SchemaDiffChange {
  action: SchemaDiffAction;
  table: string;
  target?: string;
  additive: boolean;
  sql?: string;
  note: string;
}

export interface SchemaMigrationDraft {
  dialect: 'postgresql';
  modelHash: string;
  changes: SchemaDiffChange[];
  additive: SchemaDiffChange[];
  manual: SchemaDiffChange[];
  manualNotes: string[];
  hasChanges: boolean;
  sql: string;
}

function defaultSchemaOf(conv?: ParsedSchemaConventions): string {
  return (conv?.dialects.postgresql?.defaultSchema ?? 'public').toLowerCase();
}

function modelRef(model: ParsedSchemaModel, defaultSchema: string): string {
  return `${(model.schema ?? defaultSchema).toLowerCase()}.${model.table.toLowerCase()}`;
}

function tableKey(schema: string | undefined, table: string, defaultSchema: string): string {
  return `${(schema ?? defaultSchema).toLowerCase()}.${table.toLowerCase()}`;
}

function sqlDefault(col: ParsedSchemaColumn): string | undefined {
  if (col.defaultValue === undefined) return undefined;
  const v = col.defaultValue;
  if (col.baseType === 'enum') return `'${v.replace(/'/g, "''")}'`;
  if (col.baseType === 'boolean') return /^(true|false)$/i.test(v) ? v.toLowerCase() : `'${v}'`;
  if (['integer', 'bigint', 'decimal'].includes(col.baseType) && /^-?\d+(\.\d+)?$/.test(v)) return v;
  if (/^'.*'$/.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

function columnDef(col: ParsedSchemaColumn, conv?: ParsedSchemaConventions, opts: { forceNullable?: boolean } = {}): string {
  const type = expectedPhysicalType(col, conv);
  const parts = [`${col.name} ${type}`];
  const def = sqlDefault(col);
  if (def !== undefined) parts.push(`DEFAULT ${def}`);
  if (!col.nullable && !col.primaryKey && !opts.forceNullable) parts.push('NOT NULL');
  return parts.join(' ');
}

function expectedCheckSql(col: ParsedSchemaColumn): { name: string; sql: string } | undefined {
  if (col.baseType === 'enum' && col.enumValues?.length) {
    const values = col.enumValues.map(v => `'${v.replace(/'/g, "''")}'`).join(', ');
    return { name: `chk_${col.name}_enum`, sql: `${col.name} IN (${values})` };
  }
  if (col.check) {
    const expr = col.check.trim();
    const needsCol = /^(>=|<=|<>|!=|=|>|<)/.test(expr) || /^(between|in|like|ilike)\b/i.test(expr);
    return { name: `chk_${col.name}`, sql: needsCol ? `${col.name} ${expr}` : expr };
  }
  return undefined;
}

function createTableSql(
  model: ParsedSchemaModel,
  modelsByName: Map<string, ParsedSchemaModel>,
  conv: ParsedSchemaConventions | undefined,
  defaultSchema: string,
): string[] {
  const ref = modelRef(model, defaultSchema);
  const lines: string[] = [];
  lines.push(`CREATE SCHEMA IF NOT EXISTS ${relSchema(model, defaultSchema)};`);
  const body: string[] = [];
  for (const col of model.columns) body.push(`  ${columnDef(col, conv)}`);
  const pk = model.columns.filter(c => c.primaryKey).map(c => c.name);
  if (pk.length) body.push(`  CONSTRAINT pk_${model.table} PRIMARY KEY (${pk.join(', ')})`);
  for (const col of model.columns) {
    const chk = expectedCheckSql(col);
    if (chk) body.push(`  CONSTRAINT ${chk.name} CHECK (${chk.sql})`);
    if (col.ref?.model && col.ref.column && (col.refKind ?? 'physical') === 'physical') {
      const target = modelsByName.get(col.ref.model);
      if (target) {
        const onDelete = col.onDelete ? ` ON DELETE ${col.onDelete.toUpperCase()}` : '';
        body.push(`  CONSTRAINT fk_${model.table}_${col.name} FOREIGN KEY (${col.name}) REFERENCES ${modelRef(target, defaultSchema)} (${col.ref.column})${onDelete}`);
      }
    }
  }
  lines.push(`CREATE TABLE ${ref} (\n${body.join(',\n')}\n);`);
  for (const idx of model.indexes) {
    lines.push(createIndexSql(idx, ref));
  }
  return lines;
}

function relSchema(model: ParsedSchemaModel, defaultSchema: string): string {
  return (model.schema ?? defaultSchema).toLowerCase();
}

function createIndexSql(idx: ParsedSchemaModel['indexes'][number], tableRef: string): string {
  const unique = idx.unique ? 'UNIQUE ' : '';
  const cols = idx.columns.join(', ');
  const where = idx.where ? ` WHERE ${idx.where}` : '';
  return `CREATE ${unique}INDEX ${idx.name} ON ${tableRef} (${cols})${where};`;
}

function findDdlTable(
  ddlTables: { key: string; table: ParsedDdlTable }[],
  model: ParsedSchemaModel,
  defaultSchema: string,
): ParsedDdlTable | undefined {
  const key = modelRef(model, defaultSchema);
  return ddlTables.find(t => t.key === key)?.table;
}

function physicalTypeExpected(col: ParsedSchemaColumn, conv?: ParsedSchemaConventions): string {
  return expectedPhysicalType(col, conv);
}

function typeConforms(col: ParsedSchemaColumn, ddlType: string, conv?: ParsedSchemaConventions): boolean {
  const actual = normalizePhysicalType(ddlType);
  const expected = physicalTypeExpected(col, conv);
  if (actual === expected) return true;
  if (col.baseType === 'enum') {
    const base = actual.replace(/\(.*$/, '');
    return ['text', 'varchar', 'char'].includes(base);
  }
  return false;
}

/**
 * PostgreSQL 增量迁移草稿（P3）：
 * 只生成 additive 变更（新表 / 新列 / 放宽或收紧 NOT NULL / 新索引 / 新物理外键）；
 * 破坏性变更（DROP、类型变更）以及模型未声明的 DDL 对象一律进入 manualNotes，由人工确认。 */
export function buildPostgresMigrationDraft(
  models: ParsedSchemaModel[],
  conventions: ParsedSchemaConventions | undefined,
  ddlFiles: ParsedDdlFile[],
): SchemaMigrationDraft {
  const defSchema = defaultSchemaOf(conventions);
  const sorted = [...models].sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(models.map(m => [m.name, m]));
  const pgDdlFiles = ddlFiles.filter(f => f.path.replace(/\\/g, '/').startsWith('db/ddl/postgresql/'));
  const ddlTables = pgDdlFiles
    .flatMap(f => f.tables.map(t => ({ key: tableKey(t.schema, t.name, defSchema), table: t, file: f.path })));
  const ddlIndexes: ParsedDdlIndex[] = [
    ...pgDdlFiles.flatMap(f => f.indexes),
    ...ddlTables.flatMap(({ table }) => table.uniqueConstraints
      .filter(u => !!u.name)
      .map(u => ({
        name: u.name as string,
        schema: table.schema,
        table: table.name,
        columns: u.columns,
        unique: true,
        where: undefined,
      }))),
  ];
  const modelRefs = new Set(sorted.filter(m => m.table).map(m => modelRef(m, defSchema)));
  const changes: SchemaDiffChange[] = [];

  for (const model of sorted) {
    if (!model.table) continue;
    const ref = modelRef(model, defSchema);
    const table = findDdlTable(ddlTables, model, defSchema);
    if (!table) {
      const sqls = createTableSql(model, byName, conventions, defSchema);
      changes.push({
        action: 'create_table', table: ref, additive: true,
        sql: sqls.join('\n'), note: `新建表 ${ref}（含主键 / CHECK / 物理外键 / 索引）`,
      });
      continue;
    }
    const ddlCols = new Map(table.columns.map(c => [c.name, c]));
    const modelCols = new Map(model.columns.map(c => [c.name, c]));

    for (const col of model.columns) {
      const ddlCol = ddlCols.get(col.name);
      if (!ddlCol) {
        const def = sqlDefault(col);
        const riskyNotNull = !col.nullable && !col.primaryKey && def === undefined;
        const sql = `ALTER TABLE ${ref} ADD COLUMN ${columnDef(col, conventions, { forceNullable: riskyNotNull })};`;
        changes.push({
          action: 'add_column', table: ref, target: col.name, additive: true, sql,
          note: `新增列 ${col.name}${riskyNotNull ? '（NOT NULL 且无默认值，已有数据需回填后再 SET NOT NULL）' : ''}`,
        });
        if (riskyNotNull) {
          changes.push({
            action: 'manual', table: ref, target: col.name, additive: false,
            note: `列 ${ref}.${col.name} 为 NOT NULL 且无默认值：回填后执行 ALTER TABLE ${ref} ALTER COLUMN ${col.name} SET NOT NULL;`,
          });
        }
        continue;
      }
      if (!typeConforms(col, ddlCol.type, conventions)) {
        changes.push({
          action: 'manual', table: ref, target: col.name, additive: false,
          note: `列类型需人工迁移：${ref}.${col.name} 期望 ${physicalTypeExpected(col, conventions)}，实际 ${ddlCol.type}（不自动生成破坏性 ALTER TYPE）`,
        });
      }
      if (col.nullable && ddlCol.notNull && !col.primaryKey) {
        const sql = `ALTER TABLE ${ref} ALTER COLUMN ${col.name} DROP NOT NULL;`;
        changes.push({ action: 'alter_column', table: ref, target: col.name, additive: true, sql, note: `放宽 NOT NULL：${ref}.${col.name}` });
      } else if (!col.nullable && !ddlCol.notNull && !col.primaryKey) {
        const sql = `ALTER TABLE ${ref} ALTER COLUMN ${col.name} SET NOT NULL;`;
        changes.push({ action: 'alter_column', table: ref, target: col.name, additive: true, sql, note: `收紧 NOT NULL：${ref}.${col.name}（已有 NULL 数据需先清理）` });
      }
      // 缺失的 CHECK / 枚举约束不自动加（可能卡历史数据），仅提示
      const chk = expectedCheckSql(col);
      if (chk) {
        const actualChecks = table.checks.map(c => c.toLowerCase().replace(/\s+/g, ''));
        const expected = chk.sql.toLowerCase().replace(/\s+/g, '');
        if (!actualChecks.some(c => c.includes(expected) || expected.includes(c))) {
          changes.push({
            action: 'manual', table: ref, target: col.name, additive: false,
            note: `列 ${ref}.${col.name} 缺少 CHECK 约束（${chk.sql}），请评估已有数据后手动 ALTER TABLE ${ref} ADD CONSTRAINT ${chk.name} CHECK (${chk.sql});`,
          });
        }
      }
    }

    for (const ddlCol of table.columns) {
      if (!modelCols.has(ddlCol.name)) {
        changes.push({
          action: 'manual', table: ref, target: ddlCol.name, additive: false,
          note: `DDL 列 ${ref}.${ddlCol.name} 未在逻辑模型中声明（删除属破坏性变更，需人工迁移）`,
        });
      }
    }

    // 索引
    const tableIndexes = ddlIndexes.filter(i => tableKey(i.schema, i.table, defSchema) === ref);
    const existingIndexNames = new Set(tableIndexes.map(i => i.name));
    for (const idx of model.indexes) {
      if (!idx.name || existingIndexNames.has(idx.name)) continue;
      const sql = createIndexSql(idx, ref);
      changes.push({ action: 'create_index', table: ref, target: idx.name, additive: true, sql, note: `新增索引 ${idx.name}` });
    }
    const modelIdxNames = new Set(model.indexes.map(i => i.name).filter(Boolean));
    for (const idx of tableIndexes) {
      if (!modelIdxNames.has(idx.name)) {
        changes.push({
          action: 'manual', table: ref, target: idx.name, additive: false,
          note: `DDL 索引 ${ref}.${idx.name} 未在逻辑模型中声明（删除属破坏性变更，需人工迁移）`,
        });
      }
    }

    // 物理外键 / 逻辑引用误建外键
    for (const col of model.columns) {
      const fk = table.foreignKeys.find(f => f.columns.includes(col.name));
      if (col.ref?.model && col.ref.column) {
        const refKind = col.refKind ?? 'physical';
        if (refKind === 'logical') {
          if (fk) {
            changes.push({
              action: 'manual', table: ref, target: col.name, additive: false,
              note: `逻辑引用 ${ref}.${col.name} 在 DDL 中存在物理外键（应移除，需人工迁移）`,
            });
          }
          continue;
        }
        if (!fk) {
          const target = byName.get(col.ref.model);
          if (target?.table) {
            const onDelete = col.onDelete ? ` ON DELETE ${col.onDelete.toUpperCase()}` : '';
            const sql = `ALTER TABLE ${ref} ADD CONSTRAINT fk_${model.table}_${col.name} FOREIGN KEY (${col.name}) REFERENCES ${modelRef(target, defSchema)} (${col.ref.column})${onDelete};`;
            changes.push({ action: 'add_fk', table: ref, target: col.name, additive: true, sql, note: `新增物理外键 ${col.name} → ${col.ref.model}.${col.ref.column}` });
          }
        }
      } else if (fk) {
        changes.push({
          action: 'manual', table: ref, target: col.name, additive: false,
          note: `DDL 外键列 ${ref}.${col.name} 未在逻辑模型中声明为物理引用（需人工确认）`,
        });
      }
    }
  }

  for (const dt of ddlTables) {
    if (!modelRefs.has(dt.key)) {
      changes.push({
        action: 'manual', table: dt.key, additive: false,
        note: `DDL 表 ${dt.key} 未在逻辑模型中声明（删除属破坏性变更，需人工迁移）`,
      });
    }
  }

  const additive = changes.filter(c => c.additive);
  const manual = changes.filter(c => !c.additive);
  const modelHash = computeSchemaModelHash(models, conventions);
  const manualNotes = manual.map(c => c.note);
  const header = [
    '-- @dialect postgresql',
    `-- @modelHash ${modelHash}`,
    '-- @generated-by steamer schema-diff (additive only)',
    '-- 仅生成增量变更（CREATE / ADD COLUMN / 约束放宽或收紧 / ADD INDEX / ADD FOREIGN KEY）；不生成 DROP 与 ALTER TYPE。',
  ];
  if (manualNotes.length) {
    header.push('-- 人工确认项:');
    for (const note of manualNotes) header.push(`-- - ${note.replace(/\r?\n/g, ' ')}`);
  }
  const bodySql = additive.map(c => c.sql).filter((s): s is string => !!s && s.trim() !== '');
  const sql = [
    ...header,
    ...(bodySql.length ? ['', ...bodySql] : ['', '-- 无增量 DDL 变更']),
  ].join('\n') + '\n';

  return {
    dialect: 'postgresql',
    modelHash,
    changes,
    additive,
    manual,
    manualNotes,
    hasChanges: additive.length > 0,
    sql,
  };
}

export { createIndexSql as renderCreateIndexSql };
