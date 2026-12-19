# Steamer 项目任务清单（实时更新）

> 依据 `doc/Steamer-全套文档与原型`（实现规格 v2.5 + 附录 A/B + UI 设计规范 + UI 落地方案）逐项交付。
> 状态口径：`[x]` 已完成并验证；`[~]` 进行中；`[ ]` 待办。任何 agent 可据此清单继续接手。

## 0. 环境与工程骨架
- [x] 0.1 本地便携 Node 22 + npm（`.tools/node-v22.21.1-win-x64`，已配置 npmmirror 源）
- [x] 0.2 根工作区 `package.json` + npm workspaces + tsconfig
- [x] 0.3 `.gitignore`（忽略 `.steamer/index.db`、`.steamer/sessions.db`、`.steamer/manifest`、`.steamer/sandbox`、`.tools` 等）
- [x] 0.4 分层目录：`packages/{core,node,web}`、`apps/{server,cli}`、`examples/mes-project`

## 1. packages/core（L5：纯 TS，零框架零 IO）
- [x] 1.1 `types.ts`：Manifest/EntityProgress/ImplRecord/DetailRecord/RelationEdge/ArchRecord/LintIssue/Annotation/ParsedSpec 等
- [x] 1.2 `hash.ts`：normalize + 纯 TS 稳定 sha256 截断 16 位
- [x] 1.3 `yaml.ts`：轻量 YAML 子集解析（frontmatter / UI detail / architecture）
- [x] 1.4 `parse.ts`：spec（属性/状态/转移/不变式/关联/sideEffects/owner/context/ui）、detail（kind/bindsTo/status/tension/summary/layers/category）、architecture、adr 解析
- [x] 1.5 `sync.ts` + `completeness.ts`：decideSync / decideCompleteness / rollupCompleteness
- [x] 1.6 `relations.ts`：parseRelations 派生物理边（logical-fk / aggregate-ref / bindsTo），排序去重
- [x] 1.7 `refresh.ts`：rebuildIndex 全量纯重建（实体/详情/关系/架构/泳道）
- [x] 1.8 lint 规则层 14 条纯函数：R-LINK-01、R-STATE-01、R-REACH-01、R-INV-01、R-SYNC-01、R-COV-01、R-COV-02、R-PIPE-01、R-ENUM-01、R-DUP-01、R-ARCH-01~04
- [x] 1.9 语义层 `semantic.ts`：S-CONTRA-01 / S-AMBIG-01 等 suggestion 输出（含 confidence）
- [x] 1.10 preflight：后端/前端/架构三组缺口
- [x] 1.11 spec 序列化（状态机/属性/转移无损写回 Transitions 表格）+ 极简 md 转 HTML 渲染
- [x] 1.12 core 单测（vitest）：哈希、解析、refresh 确定性、sync/completeness、14 条规则、关系派生

## 2. packages/node（唯一碰 node: 内核与 IO 的适配层）
- [x] 2.1 `scan.ts`：白名单扫描 specs/details/architecture/adr/src/assets/pdl；读 `@specHash` / `@coverage` / `@test` 标记
- [x] 2.2 `lock.ts`：本地 advisory 单飞锁（refresh skip；写意图排队）
- [x] 2.3 `sqlite.ts`：node:sqlite WAL；实体/详情/关系/架构/meta 表；事务全量重建；分片 tmp+rename 原子导出
- [x] 2.4 `refreshRunner.ts`：scan → rebuildIndex → txn → exportShards → SSE 事件回调
- [x] 2.5 `annotations.ts`：JSONL 追加式读写，refresh 不触碰
- [x] 2.6 `mdWriter.ts`：唯一 specs/details 写入口；proposeDiff / commitDiff / 级联影响计算
- [x] 2.7 agent：`types/packet/contextSelect/cacheHead/adapter/zcode/mock/session/writeback/runner/invocationLog`
- [x] 2.8 回写：只盖源码 `@specHash` + 触发 refresh（不直接写索引）
- [x] 2.9 沙箱草稿清单/删除/静态资源，零写入保证
- [x] 2.10 node 层集成测试（refresh 原子/确定性/锁/备注保留/MockAdapter 全链路/mdWriter）

## 3. apps/server（Hono 薄层）
- [x] 3.1 `app.ts`：所有 `/api/*` 路由 + SSE `/api/events` + 静态资源
- [x] 3.2 `/api/manifest/summary|matrix|entity/:name`
- [x] 3.3 `/api/relations?context=`（仅视图过滤）
- [x] 3.4 `/api/spec/:name`、`/api/detail/:path`
- [x] 3.5 `/api/lint`、`/api/preflight/:entity`、annotations 追加
- [x] 3.6 `/api/architecture`
- [x] 3.7 `/api/diff/preview`、`/api/diff/commit`
- [x] 3.8 `/api/intent/:intent` + 任务列表/详情 + `/api/tasks`
- [x] 3.9 `/api/sandbox/slots|drafts`、DELETE draft、`/sandbox-static/:name/*`
- [x] 3.10 `/api/settings` GET/PUT；工作区打开与最近列表；git status
- [x] 3.11 生产静态托管 `packages/web/dist`

## 4. apps/cli
- [x] 4.1 `steamer init` / `steamer refresh` / `steamer lint` / `steamer intent ...` / `steamer session list`

## 5. packages/web（Vue3 + Naive UI + Vite）
- [x] 5.1 `nav.ts` 逐字 8 项；`router.ts` 顶级 + 5 钻取路由；`main.ts`
- [x] 5.2 `api/client.ts`（hc/类型化 fetch）、`api/events.ts`（SSE + 聚焦版本号兜底）
- [x] 5.3 `stores/workspace.ts`（stale/lint/tasks/indexVersion/dataSource/drafts/recent）
- [x] 5.4 `layouts/AppShell.vue`：侧栏 220px 深色 + 顶栏 6 类元素 + 侧栏状态条
- [x] 5.5 共享组件：StatusDot、LaneHeader、EntityTag、IntentButton、DiffConfirmModal、NonSimBadge、EmptyState
- [x] 5.6 `/progress`：4 统计卡 + 三泳道矩阵 + 今日待办 + 三视图 + `?filter=stale`（浏览器已验证）
- [x] 5.7 `/lint`：问题列表（红/黄/建议 + confidence + 备注）、三组重放预检（浏览器已验证：含 S-CONTRA-01 INV-WO-02 / S-AMBIG-01 isFinal、添加备注落 annotations、Lot 预检三组）
- [x] 5.8 `/tasks` + `/task/:id`：当前任务卡（files_included/token/会话徽标/进度/SSE 日志）+ 历史（浏览器已验证任务详情：files/token/9 行日志/会话/耗时）
- [x] 5.9 `/entities`：列表/关系图双视图 + 上下文下拉（视图过滤）；关系图只读三类线型（浏览器已验证 4 节点 6 关系）
- [x] 5.10 `/entity/:name`：首屏概览卡 + 6 标签页（规格/状态机/设计细节/伪代码/实现/界面设计）（浏览器已验证）
- [x] 5.11 `/state-machine/:name`：@vue-flow 编辑器 + elkjs 布局 + guard/raises 表单 + diff 确认（浏览器已验证：缩放适配/＋/－、Mermaid 导出、转移矩阵、应用到规格 diff 取消不写回）
- [x] 5.12 `/details` + `/detail/:path`：behavior/ui 标签切换 + 正文只读 + 让 AI 修订（浏览器已验证 12 条/8+4、ui 过滤、渲染/md 原文切换、让 AI 修订按钮）
- [x] 5.13 `/architecture` + `/adr/:id`：模块依赖图（R-ARCH-01 绿/红）+ ADR 列表 + 跳实体关系图（浏览器已验证）
- [x] 5.14 `/sandbox`：4 槽分段控制器 + 4 槽组件 + L1 声明式渲染 + DraftPanel iframe/postMessage + 非仿真标 + 零写入绿标（浏览器已验证：能力预览、状态机 Start→InProduction、Equipment 草稿 iframe）
- [x] 5.15 `/settings`：技术栈/组件库/CLI 模板/主题 + zcode 终端提示 + config 路径（浏览器已验证：加载/保存持久化/内联已保存提示 + toast）
- [x] 5.16 视觉 token（#1E2430/#F7F8FA/#2B7FFF/四语义色）、1280 完整/1024 降级（仅 1180 断点与 shell min-width 1024，无移动端适配）、无视觉稿错误文字

## 6. 示例项目 examples/mes-project
- [x] 6.1 specs：Lot / Equipment / WorkOrder（含 owner/context/属性/状态/转移/不变式/关联/sideEffects）
- [x] 6.2 details：behavior（含并发/查询、Lot 故意缺事务边界；含 INV-WO-02 张力与 isFinal 歧义）+ UI detail（交互语义层 YAML + 呈现层叙述）
- [x] 6.3 architecture/modules.md + adr/ADR-001-outbox.md + assets/pdl/Lot.pdl.md
- [x] 6.4 src/python/lot.py（synced+complete 示例）、src/python/workorder.py（旧 @specHash → stale）、src/ts/equipment.ts（partial/unknown 示例）
- [x] 6.5 `.steamer/config.json`（技术栈/组件库/CLI 模板/adapter mock）+ `.gitignore`

## 7. 验收与运行验证
- [x] 7.1 `npm test` 全绿（39/39：core 26 + node 13；已去除 core 集成测试动态 import，beforeAll 静态调用 refresh）
- [x] 7.2 `npm run typecheck` 通过；`npm run build`（packages/web/dist）构建通过
- [x] 7.3 启动 server + 打开示例项目，接口冒烟（manifest/lint/preflight/relations/architecture/diff/intent/tasks/sandbox/settings/SSE 全部 200；SSE 首个 index.updated 正常）
- [x] 7.4 验收清单 grep 核对：
  - 8 导航逐字匹配（`nav.ts`）；
  - 写 md 仅 `packages/node/src/mdWriter.ts`（tmp+rename 原子写，白名单 specs/details/architecture/adr）；写 index.db 仅 `sqlite.ts`/`refreshRunner.ts`；API 层只读 `openReadonlyDb`；沙箱写仅 `.steamer/sandbox/`；备注仅 JSONL 追加；
  - 媒体查询仅 1180（1024 布局降级），无移动端适配；
  - 依赖仅：hono、@hono/node-server、vue、vue-router、naive-ui、@vue-flow/core、elkjs、diff2html、shiki；dev：vite、@vitejs/plugin-vue、typescript、tsx、vitest、@types/node。
- [x] 7.5 清单收尾：全部 `[x]` 并记录运行方式（见下）

## 8. 运行方式（交接备忘）

```powershell
# 1) 便携 Node（仓库自带，不入 git）
$env:PATH="F:\Projects\Steamer\.tools\node-v22.21.1-win-x64;F:\Projects\Steamer\node_modules\.bin;$env:PATH"

# 2) 构建前端（产物 packages/web/dist，server 直接静态托管）
npm run build

# 3) 启动 server（默认 127.0.0.1:4317；--project 或 STEAMER_PROJECT 指定项目）
npm start -- --project examples/mes-project
# 浏览器打开 http://127.0.0.1:4317

# 4) 测试与类型检查
npm test
npm run typecheck

# 5) CLI 示例（等价操作）
tsx apps/cli/src/index.ts init --project <dir>
tsx apps/cli/src/index.ts manifest refresh --project examples/mes-project
tsx apps/cli/src/index.ts lint --project examples/mes-project
tsx apps/cli/src/index.ts intent gen-preview --entity Equipment --path demo --wish "设备表单" --adapter mock --project examples/mes-project
tsx apps/cli/src/index.ts session list --project examples/mes-project
```

补充说明：
- `.tools/` 与 `.steamer/` 派生/运行时文件已加入 `.gitignore`；真相源仅 `specs/ details/ architecture/ adr/ src/ assets/pdl/`。
- 示例项目 `.steamer/config.json` 默认 adapter=mock，离线可跑全链路；切真实 CLI 改 adapter=zcode。
- 浏览器验证残留：示例项目 `.steamer/annotations/me.jsonl` 与既有沙箱草稿为旧版运行时产物（已 gitignore）；新备注统一写入项目根 `annotations.jsonl`（可提交）。
- 图形栈已统一到 AntV X6（实体关系图 / 模块依赖图 / 状态机编辑器），`@vue-flow/core` 已移除，`elkjs` 仍用于自动布局。
- 用户评审修复见 `doc/Steamer-项目评审/修改方案与完成情况.md`（2026-12-19）：P0 全部完成，P1/P2 主要项完成并列出延期项。

