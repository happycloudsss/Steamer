import type { LintContext, LintIssue } from '../types.js';
import { DETERMINISTIC_RULES, RUNTIME_KINDS } from './rules.js';
import { runSemanticLint } from './semantic.js';

export { DETERMINISTIC_RULES, RUNTIME_KINDS, extractCrossAggregateRefs, R_DUP_02, R_LINK_02, R_PARSE_01 } from './rules.js';
export {
  SCHEMA_RULES, R_SCHEMA_01, R_SCHEMA_02, R_SCHEMA_03, R_SCHEMA_04, R_SCHEMA_05, R_SCHEMA_06,
} from './schema-rules.js';
export {
  DDL_RULES, R_DDL_01, R_DDL_02, R_DDL_03, R_DDL_04, R_DDL_05,
  expectedPhysicalType, normalizeSqlExpr,
} from './ddl-rules.js';
export { runSemanticLint } from './semantic.js';

export const RULES = DETERMINISTIC_RULES;

/** 仅确定性规则（纯函数、可复现） */
export async function runLintDeterministic(ctx: LintContext): Promise<LintIssue[]> {
  const out: LintIssue[] = [];
  for (const r of RULES) out.push(...(await r.run(ctx)));
  return out;
}

/** 确定性 + 语义层（建议） */
export async function runLint(ctx: LintContext): Promise<LintIssue[]> {
  const out = await runLintDeterministic(ctx);
  try {
    out.push(...(await runSemanticLint(ctx)));
  } catch {
    // 语义层失败不阻断确定性结果
  }
  return out;
}
