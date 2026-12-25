import { buildPostgresMigrationDraft, type SchemaMigrationDraft } from '@steamer/core';
import { buildLintContext } from './indexReader.js';

/** 基于当前真相源（schema/*.model.md）与既有 db/ddl/postgresql/*.sql 生成增量迁移草稿 */
export function buildSchemaMigrationDraft(root: string): SchemaMigrationDraft {
  const loaded = buildLintContext(root);
  return buildPostgresMigrationDraft(
    loaded.ctx.schemaModels ?? [],
    loaded.ctx.schemaConventions,
    loaded.ctx.ddlFiles ?? [],
  );
}
