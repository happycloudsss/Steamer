# BaoziMes 试用反馈

> 目的：记录在 `H:\SourceCode\BaoziMes` 试用 Steamer 过程中发现的问题，形成“记录 → 修复 → 回归测试 → 标注 commit”的持续闭环。
> 业务仓库：`H:\SourceCode\BaoziMes`；工具仓库：`H:\SourceCode\Steamer`。
> 通用缺陷只修 Steamer 并补回归测试；BaoziMes 只提交业务真相源与规格调整。

## 反馈格式

```markdown
### F-序号 问题标题
- 严重级别：P0 阻断 / P1 错误结果或数据风险 / P2 体验 / P3 建议
- 状态：待处理 / 已修复 / 已延期
- 发现日期：YYYY-MM-DD
- 环境：Steamer commit、Node 版本、BaoziMes commit、适配器（mock/zcode）
- 复现步骤：命令或页面操作
- 最小样例：脱敏后的 spec / 配置 / packet 摘要
- 期望结果：
- 实际结果：
- 日志：任务 id / API / 终端输出
- 临时绕过：
- 修复 commit：
- 回归用例：
```

## 问题列表

### F-001 CLI 文档中的 refresh 命令与实现不一致
- 严重级别：P2 体验
- 状态：已修复
- 发现日期：2026-12-19
- 环境：Steamer `2.5.0`、Windows、PowerShell 5
- 复现步骤：按 README 执行 `npm run steamer -- --project H:\SourceCode\BaoziMes refresh`
- 实际结果：CLI 返回 `未知命令: refresh`，实际命令为 `manifest refresh`
- 期望结果：文档与实际 CLI 命令一致（`manifest refresh`）
- 临时绕过：使用 `npm run steamer -- --project H:\SourceCode\BaoziMes manifest refresh`
- 修复 commit：待提交（README 命令修正）
- 回归用例：手工按 README 执行 CLI 命令验证

### F-002 `init` 生成的 .gitignore 缺少 annotations / packets
- 严重级别：P2 体验 / 数据安全
- 状态：已修复
- 发现日期：2026-12-19
- 环境：Steamer `2.5.0`、BaoziMes 初始化
- 复现步骤：执行 `npm run steamer -- --project H:<dir> init` 后查看 `.gitignore`
- 实际结果：只包含 index/sessions/manifest/sandbox/layout/locks，缺少 `.steamer/annotations/` 与 `.steamer/packets/`；packet 快照可能被误提交
- 期望结果：`init` 默认忽略两者，且对既有项目幂等补齐缺失项
- 临时绕过：在 BaoziMes `.gitignore` 手工追加
- 修复 commit：待提交（CLI INIT_GITIGNORE + ensureInitGitignore 幂等补齐）
- 回归用例：`tests/node.test.ts` CLI init 相关用例（如无则后续补充）

### F-003 首批骨架 lint 仍有运行语义 detail 缺口
- 严重级别：P3 建议（骨架阶段预期）
- 状态：已记录，待 BaoziMes 第二批补齐
- 发现日期：2026-12-19
- 环境：BaoziMes 第一批 8 个规格（routing/site/recipe/equipment/governance）
- 复现步骤：`npm run steamer -- --project H:\SourceCode\BaoziMes lint`
- 实际结果：`error=0`，`warn=24`（8 个实体各缺 `transaction-boundary` / `concurrency-retry` / `query-semantics` 运行语义 detail）
- 期望结果：按实体优先级逐批补齐运行语义 detail 后再进入 gen-impl
- 临时绕过：先按 spec/ADR 评审后手工实现；暂不使用 AI 写实现
- 修复 commit：不适用（业务文档补齐）
- 回归用例：补齐后 lint warn 归零

## 使用记录

| 日期 | 事件 | 结果 |
|---|---|---|
| 2026-12-19 | 初始化 BaoziMes | `specs/`、`.steamer/config.json`、`.gitignore` 已生成 |
| 2026-12-19 | 导入 DDD 文档为第一批架构与规格骨架 | 5 模块、8 实体、3 ADR、2 behavior detail；refresh 成功版本 2，lint error=0 |
