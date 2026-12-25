import type {
  LintContext, LintIssue, ParsedSchemaColumn, ParsedSchemaModel, SyncLintRule,
} from '../types.js';
import {
  SCHEMA_LOGICAL_TYPES, SCHEMA_MODEL_KINDS, SCHEMA_ON_DELETE, SCHEMA_REF_KINDS,
} from '../schema.js';

const SNAKE_CASE_RE = /^[a-z][a-z0-9_]*$/;
const MODEL_NAME_RE = /^[A-Z][A-Za-z0-9]*$/;

function sortedModels(ctx: LintContext): ParsedSchemaModel[] {
  return [...(ctx.schemaModels ?? [])].sort((a, b) =>
    a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
}

function modelTarget(model: ParsedSchemaModel): string {
  return model.name || model.path;
}

function qualifiedTable(model: ParsedSchemaModel): string {
  return model.schema ? `${model.schema}.${model.table || '(缺表名)'}` : (model.table || '(缺表名)');
}

function normalizeOnDelete(raw: string): string {
  return raw.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function issue(
  ruleId: string,
  level: LintIssue['level'],
  target: string,
  message: string,
): LintIssue {
  return { ruleId, level, target, message };
}

function entityModules(ctx: LintContext): Map<string, string> {
  const out = new Map<string, string>();
  const arch = ctx.manifest.architecture;
  for (const [entity, mod] of Object.entries(arch?.entityContext ?? {})) {
    if (mod) out.set(entity, mod);
  }
  for (const s of ctx.specs ?? []) {
    if (s.context && !out.has(s.name)) out.set(s.name, s.context);
  }
  return out;
}

function moduleOf(model: ParsedSchemaModel, map: Map<string, string>): string | undefined {
  if (model.context) return model.context;
  return model.mapsTo ? map.get(model.mapsTo) : undefined;
}

function validateType(column: ParsedSchemaColumn): string | undefined {
  if (!(SCHEMA_LOGICAL_TYPES as readonly string[]).includes(column.baseType)) {
    return `未知逻辑类型: ${column.type || '(空)'}`;
  }
  if (column.baseType === 'enum') {
    if (!column.enumValues || !column.enumValues.length) {
      return 'enum 类型必须声明枚举值: enum(A, B)';
    }
    const seen = new Set<string>();
    for (const v of column.enumValues) {
      if (seen.has(v)) return `enum 存在重复枚举值: ${v}`;
      seen.add(v);
    }
    return undefined;
  }
  const args = column.typeArgs;
  if (column.baseType === 'string') {
    if (args.length !== 1 || !/^\d+$/.test(args[0]) || Number(args[0]) <= 0) {
      return `string 类型需要一个正整数长度: string(n)`;
    }
    return undefined;
  }
  if (column.baseType === 'decimal') {
    if (args.length !== 2 || !/^\d+$/.test(args[0]) || !/^\d+$/.test(args[1])) {
      return `decimal 类型需要两个整数参数: decimal(p,s)`;
    }
    const precision = Number(args[0]);
    const scale = Number(args[1]);
    if (precision <= 0 || scale > precision) {
      return `decimal 参数非法: decimal(p,s) 需 p>0 且 0<=s<=p`;
    }
    return undefined;
  }
  if (args.length) {
    return `${column.baseType} 类型不接受参数: ${column.type}`;
  }
  return undefined;
}

export const R_SCHEMA_01: SyncLintRule = {
  id: 'R-SCHEMA-01',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const models = sortedModels(ctx);
    const byName = new Map<string, ParsedSchemaModel[]>();
    const byTable = new Map<string, ParsedSchemaModel[]>();
    for (const model of models) {
      const target = modelTarget(model);
      if (!model.name) {
        issues.push(issue('R-SCHEMA-01', 'error', model.path, '模型缺少名称（model）'));
      } else {
        const list = byName.get(model.name) ?? [];
        list.push(model);
        byName.set(model.name, list);
      }
      if (!model.table) {
        issues.push(issue('R-SCHEMA-01', 'error', target, '模型缺少表名（table）'));
      } else {
        const key = `${model.schema ?? ''}.${model.table}`;
        const list = byTable.get(key) ?? [];
        list.push(model);
        byTable.set(key, list);
      }
      if (!(SCHEMA_MODEL_KINDS as readonly string[]).includes(model.kind)) {
        issues.push(issue('R-SCHEMA-01', 'error', target, `未知模型类型 kind: ${model.kind}（可用: ${SCHEMA_MODEL_KINDS.join(' / ')}）`));
      }
      if (!model.columns.length) {
        issues.push(issue('R-SCHEMA-01', 'error', target, `模型 ${qualifiedTable(model)} 没有任何列`));
      }
      const colSeen = new Set<string>();
      for (const col of model.columns) {
        if (colSeen.has(col.name)) {
          issues.push(issue('R-SCHEMA-01', 'error', `${target}.${col.name}`, `重复的列名: ${col.name}`));
        }
        colSeen.add(col.name);
        const typeError = validateType(col);
        if (typeError) {
          issues.push(issue('R-SCHEMA-01', 'error', `${target}.${col.name}`, `${typeError} (${col.type || '空'})`));
        }
        for (const token of col.keyTokens) {
          if (token !== 'pk' && token !== 'fk') {
            issues.push(issue('R-SCHEMA-01', 'error', `${target}.${col.name}`, `未知 key 标记: ${token}（可用: pk / fk）`));
          }
        }
      }
    }
    for (const [name, list] of [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (list.length > 1) {
        issues.push(issue('R-SCHEMA-01', 'error', name, `重复的模型名: ${name}（${list.map(m => m.path).join(', ')}）`));
      }
    }
    for (const [key, list] of [...byTable.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (list.length > 1) {
        issues.push(issue('R-SCHEMA-01', 'error', key, `重复的表定义: ${key}（${list.map(m => m.path).join(', ')}）`));
      }
    }
    return issues;
  },
};

export const R_SCHEMA_02: SyncLintRule = {
  id: 'R-SCHEMA-02',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const models = sortedModels(ctx);
    const byName = new Map<string, ParsedSchemaModel>();
    for (const model of models) {
      if (model.name && !byName.has(model.name)) byName.set(model.name, model);
    }
    for (const model of models) {
      const target = modelTarget(model);
      if (!model.columns.some(c => c.primaryKey)) {
        issues.push(issue('R-SCHEMA-02', 'error', target, `表 ${qualifiedTable(model)} 缺少主键列（key=pk）`));
      }
      for (const col of model.columns) {
        const colTarget = `${target}.${col.name}`;
        if (col.primaryKey && col.nullable) {
          issues.push(issue('R-SCHEMA-02', 'error', colTarget, '主键列不能为 nullable: true'));
        }
        if (!col.ref) {
          if (col.keyTokens.includes('fk')) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, 'key=fk 但缺少 ref'));
          }
          if (col.refKind) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, `refKind 需要配合 ref: ${col.refKind}`));
          }
          if (col.onDelete) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, `onDelete 需要配合 ref: ${col.onDelete}`));
          }
          continue;
        }
        if (!col.keyTokens.includes('fk')) {
          issues.push(issue('R-SCHEMA-02', 'error', colTarget, '声明了 ref 但 key 未标 fk'));
        }
        const ref = col.ref;
        if (!ref.model || !ref.column) {
          issues.push(issue('R-SCHEMA-02', 'error', colTarget, `ref 格式应为 Model.column: ${ref.raw || '(空)'}`));
        } else {
          const targetModel = byName.get(ref.model);
          if (!targetModel) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, `ref 指向不存在的模型: ${ref.model}`));
          } else if (!targetModel.columns.some(c => c.name === ref.column)) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, `ref 指向不存在的列: ${ref.model}.${ref.column}`));
          }
        }
        const refKind = col.refKind ?? 'physical';
        if (!(SCHEMA_REF_KINDS as readonly string[]).includes(refKind)) {
          issues.push(issue('R-SCHEMA-02', 'error', colTarget, `refKind 必须为 physical 或 logical: ${col.refKind}`));
        }
        if (col.onDelete) {
          const normalized = normalizeOnDelete(col.onDelete);
          if (!(SCHEMA_ON_DELETE as readonly string[]).includes(normalized)) {
            issues.push(issue('R-SCHEMA-02', 'error', colTarget, `非法 onDelete: ${col.onDelete}（可用: ${SCHEMA_ON_DELETE.join(' / ')}）`));
          }
        }
      }
    }
    return issues;
  },
};

export const R_SCHEMA_03: SyncLintRule = {
  id: 'R-SCHEMA-03',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const models = sortedModels(ctx);
    const indexNames = new Map<string, string[]>();
    for (const model of models) {
      const target = modelTarget(model);
      const colSet = new Set(model.columns.map(c => c.name));
      for (const idx of model.indexes) {
        const idxTarget = `${target}.${idx.name || '(未命名索引)'}`;
        if (!idx.name) {
          issues.push(issue('R-SCHEMA-03', 'error', idxTarget, '索引缺少 name'));
        } else {
          const key = `${model.schema ?? ''}.${idx.name}`;
          const list = indexNames.get(key) ?? [];
          list.push(`${model.name}.${idx.name}`);
          indexNames.set(key, list);
        }
        if (!idx.columns.length) {
          issues.push(issue('R-SCHEMA-03', 'error', idxTarget, '索引缺少 columns'));
        }
        const seen = new Set<string>();
        for (const col of idx.columns) {
          if (!colSet.has(col)) {
            issues.push(issue('R-SCHEMA-03', 'error', idxTarget, `索引引用不存在的列: ${col}`));
          }
          if (seen.has(col)) {
            issues.push(issue('R-SCHEMA-03', 'error', idxTarget, `索引列重复: ${col}`));
          }
          seen.add(col);
        }
      }
    }
    for (const [key, list] of [...indexNames.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (list.length > 1) {
        issues.push(issue('R-SCHEMA-03', 'error', key, `同一 schema 下索引名重复: ${key}（${list.join(', ')}）`));
      }
    }
    return issues;
  },
};

export const R_SCHEMA_04: SyncLintRule = {
  id: 'R-SCHEMA-04',
  level: 'warn',
  run(ctx) {
    const naming = ctx.schemaConventions?.naming ?? 'snake_case';
    if (naming !== 'snake_case') return [];
    const issues: LintIssue[] = [];
    for (const model of sortedModels(ctx)) {
      const target = modelTarget(model);
      if (model.name && !MODEL_NAME_RE.test(model.name)) {
        issues.push(issue('R-SCHEMA-04', 'warn', target, `模型名建议使用 PascalCase: ${model.name}`));
      }
      if (model.schema && !SNAKE_CASE_RE.test(model.schema)) {
        issues.push(issue('R-SCHEMA-04', 'warn', target, `schema 名应为 snake_case: ${model.schema}`));
      }
      if (model.table && !SNAKE_CASE_RE.test(model.table)) {
        issues.push(issue('R-SCHEMA-04', 'warn', target, `表名应为 snake_case: ${model.table}`));
      }
      for (const col of model.columns) {
        if (!SNAKE_CASE_RE.test(col.name)) {
          issues.push(issue('R-SCHEMA-04', 'warn', `${target}.${col.name}`, `列名应为 snake_case: ${col.name}`));
        }
      }
      for (const idx of model.indexes) {
        if (idx.name && !SNAKE_CASE_RE.test(idx.name)) {
          issues.push(issue('R-SCHEMA-04', 'warn', `${target}.${idx.name}`, `索引名应为 snake_case: ${idx.name}`));
        }
      }
    }
    return issues;
  },
};

export const R_SCHEMA_05: SyncLintRule = {
  id: 'R-SCHEMA-05',
  level: 'error',
  run(ctx) {
    const issues: LintIssue[] = [];
    const models = sortedModels(ctx);
    const knownEntities = new Set<string>([
      ...Object.keys(ctx.manifest.entities ?? {}),
      ...(ctx.specs ?? []).map(s => s.name),
    ]);
    const modules = entityModules(ctx);
    const byName = new Map<string, ParsedSchemaModel>();
    for (const model of models) {
      if (model.name && !byName.has(model.name)) byName.set(model.name, model);
    }
    const entityByLower = new Map<string, string>();
    for (const name of [...knownEntities].sort((a, b) => a.localeCompare(b))) {
      const k = name.toLowerCase();
      if (!entityByLower.has(k)) entityByLower.set(k, name);
    }
    for (const model of models) {
      const target = modelTarget(model);
      if (model.mapsTo && !knownEntities.has(model.mapsTo)) {
        const suggestion = entityByLower.get(model.mapsTo.toLowerCase());
        const hint = suggestion && suggestion !== model.mapsTo ? `（大小写不匹配，建议: ${suggestion}）` : '';
        issues.push(issue('R-SCHEMA-05', 'error', target, `mapsTo 指向不存在的实体: ${model.mapsTo}${hint}`));
      }
      const srcModule = moduleOf(model, modules);
      for (const col of model.columns) {
        if (!col.ref || (col.refKind ?? 'physical') !== 'physical') continue;
        const refModel = byName.get(col.ref.model);
        if (!refModel) continue;
        const tgtModule = moduleOf(refModel, modules);
        if (srcModule && tgtModule && srcModule !== tgtModule) {
          issues.push(issue(
            'R-SCHEMA-05', 'error', `${target}.${col.name}`,
            `跨模块物理外键不允许: ${model.name}.${col.name} → ${col.ref.model}.${col.ref.column}（${srcModule} → ${tgtModule}）；请改为 refKind: logical`,
          ));
        }
      }
    }
    return issues;
  },
};

export const R_SCHEMA_06: SyncLintRule = {
  id: 'R-SCHEMA-06',
  level: 'warn',
  run(ctx) {
    const models = sortedModels(ctx);
    if (!models.length) return [];
    const conv = ctx.schemaConventions;
    const issues: LintIssue[] = [];
    if (!conv) {
      issues.push(issue('R-SCHEMA-06', 'warn', 'schema/conventions.md', '存在逻辑数据模型但缺少 schema/conventions.md（命名与方言约定）'));
      return issues;
    }
    if (conv.kind && conv.kind !== 'schema-conventions') {
      issues.push(issue('R-SCHEMA-06', 'warn', conv.path, `conventions kind 应为 schema-conventions: ${conv.kind}`));
    }
    if (conv.naming && conv.naming !== 'snake_case') {
      issues.push(issue('R-SCHEMA-06', 'warn', conv.path, `未识别的 naming 约定: ${conv.naming}（当前仅校验 snake_case）`));
    }
    const dialectNames = Object.keys(conv.dialects);
    if (!dialectNames.length) {
      issues.push(issue('R-SCHEMA-06', 'warn', conv.path, 'conventions 未声明任何 dialect profile'));
    }
    const pg = conv.dialects.postgresql;
    if (pg) {
      const used = new Set<string>();
      for (const model of models) {
        for (const col of model.columns) {
          if (col.baseType && col.baseType !== 'enum') used.add(col.baseType);
        }
      }
      for (const base of [...used].sort()) {
        if (!pg.types[base]) {
          issues.push(issue('R-SCHEMA-06', 'warn', conv.path, `postgresql 方言缺少逻辑类型映射: ${base}`));
        }
      }
    }
    return issues;
  },
};

export const SCHEMA_RULES: SyncLintRule[] = [
  R_SCHEMA_01, R_SCHEMA_02, R_SCHEMA_03, R_SCHEMA_04, R_SCHEMA_05, R_SCHEMA_06,
];
