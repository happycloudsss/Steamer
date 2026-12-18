import type { LintContext, LintIssue } from '../types.js';

/**
 * 语义层（S-*）：只提示不阻断，输出 level='suggestion' + confidence。
 * 离线确定性实现（无需 LLM 即可扫出已知张力/歧义）；实际接入 CLI 时可替换为 lint-semantic 意图。
 */
export async function runSemanticLint(ctx: LintContext): Promise<LintIssue[]> {
  const out: LintIssue[] = [];
  for (const d of ctx.details) {
    if (!d.tension) continue;
    // S-CONTRA-01: detail 存在未决张力，与绑定实体的不变式疑似冲突
    const spec = ctx.specs.find(s => d.bindsTo.includes(s.name));
    const invMatch = d.tension.match(/INV-[A-Z0-9-_]+/);
    const inv = invMatch ? invMatch[0] : spec?.invariants[0]?.id;
    out.push({
      ruleId: 'S-CONTRA-01', level: 'suggestion',
      target: inv ? `${spec?.name ?? d.bindsTo[0] ?? ''}.${inv}` : `details/${d.name}`,
      entity: spec?.name ?? d.bindsTo[0],
      confidence: 0.82,
      message: `疑似规则矛盾（${inv ?? '不变式'} vs detail ${d.name}）：${d.tension}`,
    });
  }
  // S-AMBIG-01: 措辞可能造成重放歧义（如「isFinal 允许调用方覆盖」）
  for (const s of ctx.specs) {
    if (/isFinal/i.test(s.raw) && /覆盖|override/i.test(s.raw)) {
      out.push({
        ruleId: 'S-AMBIG-01', level: 'suggestion', target: s.name, entity: s.name, confidence: 0.66,
        message: `措辞可能产生重放歧义: ${s.name} 中「isFinal 允许调用方覆盖」未说明优先级与约束`,
      });
    }
  }
  // S-GAP-01: detail 论证缺少边界情况（启发式：叙述较短且无「边界/异常」词）
  for (const d of ctx.details) {
    if (d.kind !== 'ui' && d.body.length < 120 && !/边界|异常|失败|回滚/.test(d.body)) {
      out.push({
        ruleId: 'S-GAP-01', level: 'suggestion', target: `details/${d.name}`,
        entity: d.bindsTo[0], confidence: 0.55,
        message: `detail ${d.name} 的论证可能遗漏边界情况（失败/回滚/异常路径）`,
      });
    }
  }
  return out;
}

export function semanticPlaceholder(): LintIssue[] {
  // 语义建议不提供一键修复到确定性结果
  return [];
}
