import type {
  LintContext, LintIssue, ParsedDdlFile, ParsedDdlIndex, ParsedDdlTable, ParsedSchemaColumn,
  ParsedSchemaConventions, ParsedSchemaModel, SyncLintRule,
} from '../types.js';
import { PG_DDL_PREFIX, normalizePhysicalType as normalizePgType } from '../ddl.js';
import { computeSchemaModelHash } from '../schema.js';

const DEFAULT_PG_TYPES: Record<string, string> = {
  uuid: 'uuid',
  string: 'varchar',
  text: 'text',
  integer: 'integer',
  bigint: 'bigint',
  decimal: 'numeric',
  boolean: 'boolean',
  timestamp_utc: 'timestamptz',
  date: 'date',
  json: 'jsonb',
  bytes: 'bytea',
  enum: 'text',
};

function issue(ruleId: string, level: LintIssue['level'], target: string, message: string): LintIssue {
  return { ruleId, level, target, message };
}

function sortedModels(ctx: LintContext): ParsedSchemaModel[] {
  return [...(ctx.schemaModels ?? [])].sort((a, b) =>
    a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
}

function pgDdlFiles(ctx: LintContext): ParsedDdlFile[] {
  return (ctx.ddlFiles ?? [])
    .filter(f => f.path.replace(/\\/g, '/').startsWith(PG_DDL_PREFIX))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function defaultSchemaOf(conv?: ParsedSchemaConventions): string {
  return (conv?.dialects.postgresql?.defaultSchema ?? 'public').toLowerCase();
}

function tableKey(schema: string | undefined, table: string, defaultSchema: string): string {
  return `${(schema ?? defaultSchema).toLowerCase()}.${table.toLowerCase()}`;
}

function modelTableKey(model: ParsedSchemaModel, defaultSchema: string): string {
  return tableKey(model.schema, model.table, defaultSchema);
}

function ddlTableKey(t: ParsedDdlTable, defaultSchema: string): string {
  return tableKey(t.schema, t.name, defaultSchema);
}

/** 逻辑列按约定映射到期望的 PostgreSQL 物理类型（已归一化） */
export function expectedPhysicalType(col: ParsedSchemaColumn, conv?: ParsedSchemaConventions): string {
  const map = { ...DEFAULT_PG_TYPES, ...(conv?.dialects.postgresql?.types ?? {}) };
  const base = map[col.baseType] ?? col.baseType;
  if (col.baseType === 'string') return normalizePgType(`${base}(${col.typeArgs[0] ?? ''})`);
  if (col.baseType === 'decimal') {
    return normalizePgType(`${base}(${col.typeArgs[0] ?? '0'},${col.typeArgs[1] ?? '0'})`);
  }
  return normalizePgType(base);
}

function typeBase(normalized: string): string {
  return normalized.replace(/\(.*$/, '').replace(/\[\]$/, '');
}

function stripOuterParens(raw: string): string {
  let t = raw.trim();
  for (;;) {
    if (!t.startsWith('(') || !t.endsWith(')')) break;
    let depth = 0;
    let quote: string | null = null;
    let wraps = true;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (quote) {
        if (ch === quote) { if (t[i + 1] === quote) i++; else quote = null; }
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (ch === '(') depth++;
      if (ch === ')') {
        depth--;
        if (depth === 0 && i < t.length - 1) { wraps = false; break; }
      }
    }
    if (!wraps) break;
    t = t.slice(1, -1).trim();
  }
  return t;
}

/** SQL 片段归一化：小写、去外层括号、去 ::cast、去空白，用于 CHECK/WHERE 谓词比对 */
export function normalizeSqlExpr(raw: string): string {
  let t = stripOuterParens(raw.toLowerCase());
  t = t.replace(/::[a-z_][a-z0-9_]*(?:\([^)]*\))?/g, '');
  return t.replace(/\s+/g, '');
}

function normalizeOnDelete(raw: string | undefined): string {
  return (raw ?? 'no action').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function expectedColumnCheck(col: ParsedSchemaColumn): string | undefined {
  if (!col.check) return undefined;
  const expr = col.check.trim();
  const needsColumn = /^(>=|<=|<>|!=|=|>|<)/.test(expr) || /^(between|in|like|ilike)\b/i.test(expr);
  return normalizeSqlExpr(needsColumn ? `${col.name} ${expr}` : expr);
}

function indexMatchesWhere(modelWhere: string | undefined, ddlWhere: string | undefined): boolean {
  if (!modelWhere) return !ddlWhere;
  if (!ddlWhere) return false;
  const expected = normalizeSqlExpr(modelWhere);
  const actual = normalizeSqlExpr(ddlWhere);
  if (actual.includes(expected) || expected.includes(actual)) return true;
  return false;
}

function ddlIndexesFor(tables: ParsedDdlTable[], indexes: ParsedDdlIndex[]): ParsedDdlIndex[] {
  const out = [...indexes];
  for (const t of tables) {
    for (const u of t.uniqueConstraints) {
      out.push({
        name: u.name ?? '',
        schema: t.schema,
        table: t.name,
        columns: u.columns,
        unique: true,
        where: undefined,
      });
    }
  }
  return out;
}

export const R_DDL_01: SyncLintRule = {
  id: 'R-DDL-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    for (const f of [...(ctx.ddlFiles ?? [])].sort((a, b) => a.path.localeCompare(b.path))) {
      const path = f.path.replace(/\\/g, '/');
      if (!path.startsWith(PG_DDL_PREFIX)) {
        issues.push(issue('R-DDL-01', 'error', path, `仅支持 PostgreSQL DDL（${PG_DDL_PREFIX}），发现其他方言路径: ${path}`));
        continue;
      }
      if (!f.dialect) {
        issues.push(issue('R-DDL-01', 'error', path, 'DDL 缺少文件头 -- @dialect postgresql'));
      } else if (f.dialect !== 'postgresql') {
        issues.push(issue('R-DDL-01', 'error', path, `仅支持 postgresql 方言: ${f.dialect}`));
      }
      if (!f.path.toLowerCase().endsWith('.sql')) {
        issues.push(issue('R-DDL-01', 'error', path, 'DDL 文件扩展名应为 .sql'));
      }
    }
    return issues;
  },
};

export const R_DDL_02: SyncLintRule = {
  id: 'R-DDL-02',
  level: 'warn',
  run(ctx) {
    const issues: LintIssue[] = [];
    const files = pgDdlFiles(ctx);
    if (!files.length) return issues;
    const models = sortedModels(ctx);
    const expected = computeSchemaModelHash(models, ctx.schemaConventions);
    for (const f of files) {
      if (!f.modelHash) {
        issues.push(issue('R-DDL-02', 'warn', f.path, `DDL 缺少 -- @modelHash ${expected} 文件头（模型变更将无法检测过期）`));
        continue;
      }
      if (!models.length) continue;
      if (f.modelHash !== expected) {
        issues.push(issue(
          'R-DDL-02', 'warn', f.path,
          `DDL 基于的逻辑模型已变更: @modelHash=${f.modelHash} 当前=${expected}，请重新运行 gen-ddl`,
        ));
      }
    }
    return issues;
  },
};

export const R_DDL_03: SyncLintRule = {
  id: 'R-DDL-03',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const files = pgDdlFiles(ctx);
    if (!files.length) return issues;
    const models = sortedModels(ctx);
    if (!models.length) {
      issues.push(issue('R-DDL-03', 'error', PG_DDL_PREFIX, '存在 PostgreSQL DDL 但缺少逻辑模型 schema/*.model.md'));
      return issues;
    }
    const defSchema = defaultSchemaOf(ctx.schemaConventions);
    const modelKeys = new Map<string, ParsedSchemaModel>();
    for (const model of models) {
      if (!model.table) continue;
      modelKeys.set(modelTableKey(model, defSchema), model);
    }
    const ddlKeys = new Map<string, { table: ParsedDdlTable; file: string }>();
    for (const f of files) {
      for (const t of f.tables) {
        const key = ddlTableKey(t, defSchema);
        if (ddlKeys.has(key)) {
          issues.push(issue('R-DDL-03', 'error', key, `DDL 重复定义表: ${key}（${ddlKeys.get(key)!.file}, ${f.path}）`));
          continue;
        }
        ddlKeys.set(key, { table: t, file: f.path });
      }
    }
    for (const [key, model] of [...modelKeys.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (!ddlKeys.has(key)) {
        issues.push(issue('R-DDL-03', 'error', key, `逻辑模型 ${model.name} 缺少对应的 CREATE TABLE: ${key}`));
      }
    }
    for (const key of [...ddlKeys.keys()].sort()) {
      if (!modelKeys.has(key)) {
        issues.push(issue('R-DDL-03', 'error', key, `DDL 表 ${key} 未在逻辑模型 schema/*.model.md 中声明`));
      }
    }
    return issues;
  },
};

export const R_DDL_04: SyncLintRule = {
  id: 'R-DDL-04',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const files = pgDdlFiles(ctx);
    if (!files.length) return issues;
    const models = sortedModels(ctx);
    if (!models.length) return issues;
    const defSchema = defaultSchemaOf(ctx.schemaConventions);
    const conv = ctx.schemaConventions;
    const modelByKey = new Map<string, ParsedSchemaModel>();
    const modelByName = new Map<string, ParsedSchemaModel>();
    for (const m of models) {
      if (m.table) modelByKey.set(modelTableKey(m, defSchema), m);
      if (m.name && !modelByName.has(m.name)) modelByName.set(m.name, m);
    }
    const ddlByKey = new Map<string, ParsedDdlTable>();
    for (const f of files) {
      for (const t of f.tables) {
        const key = ddlTableKey(t, defSchema);
        if (!ddlByKey.has(key)) ddlByKey.set(key, t);
      }
    }

    for (const [key, model] of [...modelByKey.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const table = ddlByKey.get(key);
      if (!table) continue; // 覆盖率由 R-DDL-03 报告
      const target = `${key} (${model.name})`;
      const ddlCols = new Map(table.columns.map(c => [c.name, c]));
      const modelCols = new Map(model.columns.map(c => [c.name, c]));

      // 列覆盖
      for (const col of model.columns) {
        if (!ddlCols.has(col.name)) {
          issues.push(issue('R-DDL-04', 'error', `${target}.${col.name}`, `DDL 缺少列: ${col.name}`));
        }
      }
      for (const col of table.columns) {
        if (!modelCols.has(col.name)) {
          issues.push(issue('R-DDL-04', 'error', `${target}.${col.name}`, `DDL 存在逻辑模型未声明的列: ${col.name}`));
        }
      }

      // 主键
      const modelPk = model.columns.filter(c => c.primaryKey).map(c => c.name).sort();
      const ddlPk = [...new Set(table.primaryKey.map(c => c.toLowerCase()))].sort();
      if (modelPk.length && modelPk.join(',') !== ddlPk.join(',')) {
        issues.push(issue(
          'R-DDL-04', 'error', `${target}#pk`,
          `主键不一致: 期望 (${modelPk.join(', ')})，实际 (${ddlPk.join(', ') || '未声明'})`,
        ));
      }

      // 列类型/可空
      for (const col of model.columns) {
        const dc = ddlCols.get(col.name);
        if (!dc) continue;
        const expectedType = expectedPhysicalType(col, conv);
        const isEnum = col.baseType === 'enum';
        const enumTypeLike = isEnum && !['uuid', 'integer', 'bigint', 'numeric', 'boolean', 'timestamptz', 'timestamp', 'date', 'bytea', 'jsonb', 'json'].includes(typeBase(dc.type));
        const enumTextLike = isEnum && ['text', 'varchar'].includes(typeBase(dc.type));
        if (!isEnum && dc.type !== expectedType) {
          issues.push(issue(
            'R-DDL-04', 'error', `${target}.${col.name}`,
            `列物理类型不匹配: 期望 ${expectedType}（逻辑 ${col.type}），实际 ${dc.type}`,
          ));
        } else if (isEnum && !enumTypeLike && !enumTextLike && dc.type !== expectedType) {
          issues.push(issue(
            'R-DDL-04', 'error', `${target}.${col.name}`,
            `枚举列物理类型不匹配: 期望 ${expectedType} 或数据库枚举类型/文本类型，实际 ${dc.type}`,
          ));
        }
        if (!col.nullable && !col.primaryKey && !dc.notNull) {
          issues.push(issue(
            'R-DDL-04', 'error', `${target}.${col.name}`,
            `列应为 NOT NULL（逻辑模型 nullable=false）`,
          ));
        }
        if (col.nullable && dc.notNull) {
          issues.push(issue(
            'R-DDL-04', 'warn', `${target}.${col.name}`,
            `列在 DDL 中为 NOT NULL，但逻辑模型声明 nullable=true`,
          ));
        }
      }

      // 外键（物理/逻辑）
      const fksByCol = new Map<string, { columns: string[]; refSchema?: string; refTable: string; refColumns: string[]; onDelete?: string }>();
      for (const fk of table.foreignKeys) {
        for (const c of fk.columns) {
          if (!fksByCol.has(c)) fksByCol.set(c, fk);
        }
      }
      for (const col of model.columns) {
        if (col.ref && col.ref.model && col.ref.column) {
          const refKind = col.refKind ?? 'physical';
          const fk = fksByCol.get(col.name);
          const colTarget = `${target}.${col.name}`;
          const refModel = modelByName.get(col.ref.model);
          if (refKind === 'physical') {
            if (!fk) {
              issues.push(issue(
                'R-DDL-04', 'error', colTarget,
                `缺少物理外键: ${col.name} → ${col.ref.model}.${col.ref.column}`,
              ));
              continue;
            }
            if (refModel?.table) {
              const tableOk = fk.refTable === refModel.table.toLowerCase()
                && (!fk.refSchema || !refModel.schema || fk.refSchema === refModel.schema.toLowerCase());
              if (!tableOk) {
                issues.push(issue(
                  'R-DDL-04', 'error', colTarget,
                  `物理外键引用表不匹配: 期望 ${refModel.table}，实际 ${fk.refSchema ? `${fk.refSchema}.` : ''}${fk.refTable}`,
                ));
              }
            }
            if (!fk.refColumns.includes(col.ref.column.toLowerCase())) {
              issues.push(issue(
                'R-DDL-04', 'error', colTarget,
                `物理外键引用列不匹配: 期望 ${col.ref.column}，实际 (${fk.refColumns.join(', ')})`,
              ));
            }
            const expectedDel = normalizeOnDelete(col.onDelete);
            const actualDel = normalizeOnDelete(fk.onDelete);
            if (expectedDel !== actualDel) {
              issues.push(issue(
                'R-DDL-04', 'error', colTarget,
                `物理外键 ON DELETE 不匹配: 期望 ${expectedDel}，实际 ${actualDel}`,
              ));
            }
          } else if (refKind === 'logical' && fk) {
            issues.push(issue(
              'R-DDL-04', 'error', colTarget,
              `逻辑引用不得生成物理外键: ${col.name} → ${col.ref.model}.${col.ref.column}`,
            ));
          }
        } else if (fksByCol.has(col.name)) {
          issues.push(issue(
            'R-DDL-04', 'error', `${target}.${col.name}`,
            'DDL 外键列未在逻辑模型中声明为物理引用',
          ));
        }
      }

      // CHECK 约束（模型 check + 枚举值）
      const ddlChecks = table.checks.map(c => normalizeSqlExpr(c));
      for (const col of model.columns) {
        const dc = ddlCols.get(col.name);
        if (!dc) continue;
        if (col.baseType === 'enum' && col.enumValues?.length) {
          const isTextLike = ['text', 'varchar', 'char'].includes(typeBase(dc.type)) || dc.type === expectedPhysicalType(col, conv);
          if (isTextLike) {
            const matched = ddlChecks.some(chk =>
              col.enumValues!.every(v => chk.includes(`'${v.toLowerCase().replace(/'/g, "''")}'`)));
            if (!matched) {
              issues.push(issue(
                'R-DDL-04', 'warn', `${target}.${col.name}`,
                `枚举列缺少包含全部枚举值的 CHECK 约束: ${col.enumValues.join(', ')}`,
              ));
            }
          }
        }
        const expectedCheck = expectedColumnCheck(col);
        if (expectedCheck) {
          const matched = ddlChecks.some(chk => chk.includes(expectedCheck) || expectedCheck.includes(chk));
          if (!matched) {
            issues.push(issue(
              'R-DDL-04', 'warn', `${target}.${col.name}`,
              `缺少 CHECK 约束（逻辑模型: ${col.check}）`,
            ));
          }
        }
      }
    }
    return issues;
  },
};

export const R_DDL_05: SyncLintRule = {
  id: 'R-DDL-05',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const files = pgDdlFiles(ctx);
    if (!files.length) return issues;
    const models = sortedModels(ctx);
    if (!models.length) return issues;
    const defSchema = defaultSchemaOf(ctx.schemaConventions);
    const ddlTables: ParsedDdlTable[] = files.flatMap(f => f.tables);
    const ddlIndexes = ddlIndexesFor(ddlTables, files.flatMap(f => f.indexes));
    const indexTableKey = (idx: ParsedDdlIndex): string => tableKey(idx.schema, idx.table, defSchema);

    for (const model of models) {
      if (!model.table) continue;
      const key = modelTableKey(model, defSchema);
      if (!ddlTables.some(t => ddlTableKey(t, defSchema) === key)) continue;
      const onTable = ddlIndexes.filter(i => indexTableKey(i) === key);
      const modelIndexNames = new Set(model.indexes.map(i => i.name).filter(Boolean));
      for (const idx of model.indexes) {
        if (!idx.name) continue; // R-SCHEMA-03 报告
        const found = onTable.find(i => i.name === idx.name);
        if (!found) {
          issues.push(issue('R-DDL-05', 'error', `${key}.${idx.name}`, `缺少索引: ${idx.name}（表 ${key}）`));
          continue;
        }
        const expectedCols = idx.columns.map(c => c.toLowerCase());
        const actualCols = found.columns.map(c => c.toLowerCase());
        if (expectedCols.join(',') !== actualCols.join(',')) {
          issues.push(issue(
            'R-DDL-05', 'error', `${key}.${idx.name}`,
            `索引列不匹配: 期望 (${expectedCols.join(', ')})，实际 (${actualCols.join(', ')})`,
          ));
        }
        if (idx.unique !== found.unique) {
          issues.push(issue(
            'R-DDL-05', 'error', `${key}.${idx.name}`,
            `索引唯一性不匹配: 期望 unique=${idx.unique}，实际 unique=${found.unique}`,
          ));
        }
        if (idx.where) {
          if (!indexMatchesWhere(idx.where, found.where)) {
            issues.push(issue(
              'R-DDL-05', 'error', `${key}.${idx.name}`,
              `部分索引谓词不匹配: 期望 WHERE ${idx.where}${found.where ? `，实际 WHERE ${found.where}` : '（DDL 缺少 WHERE）'}`,
            ));
          }
        } else if (found.where) {
          issues.push(issue(
            'R-DDL-05', 'warn', `${key}.${idx.name}`,
            `DDL 索引带 WHERE ${found.where}，但逻辑模型未声明为部分索引`,
          ));
        }
      }
      for (const idx of onTable) {
        if (!idx.name) continue;
        if (!modelIndexNames.has(idx.name)) {
          issues.push(issue('R-DDL-05', 'warn', `${key}.${idx.name}`, `DDL 索引未在逻辑模型中声明: ${idx.name}`));
        }
      }
    }
    return issues;
  },
};

export const DDL_RULES: SyncLintRule[] = [
  R_DDL_01, R_DDL_02, R_DDL_03, R_DDL_04, R_DDL_05,
];
