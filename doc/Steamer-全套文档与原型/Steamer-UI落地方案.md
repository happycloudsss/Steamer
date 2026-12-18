# Steamer（蒸笼）· UI 落地方案（实现清单 v1）

> **文档定位**：这是**给 agent 直接开工的实现清单**——菜单项、路由、目录、接口、组件树、逐页字段与交互、实现顺序，全部定死。
> **与既有文档的关系**：
> - 《Steamer 实现规格 v2.5》+ 附录 A/B：定"做什么、铁律、数据链路"。
> - 《UI 设计规范》：定"长什么样"（配色/版式/语义色/组件库）。
> - **本文定"照什么做"。菜单项、路由、页面归属、API 路径、目录结构，以本文为准**（后出、更收敛）。视觉规范与铁律仍然有效。
> - 5 张视觉稿**只作色块与密度参考**，其中文字一律无效（尤其左侧菜单），见《UI 设计规范》§10 红线。
>
> **一句话原则**：侧栏只放**顶级页面**，全是看得懂的大白话；详情页/编辑器/标签页一律从列表钻取，不进侧栏。

---

## 1. 菜单项定稿（8 条）

用户上次反馈"左侧菜单对不上、很多不知道什么意思"。收敛动作：**去掉斜杠、缩写、D 编号、术语味重的名字；把钻取页从侧栏移走；合并同类页**。

| 分组 | 菜单名 | 路由 | 一句话说明（给新用户的） | 第一屏看到什么 |
|---|---|---|---|---|
| 概览 | **进度看板** | `/progress` | 每个实体开发到哪了 | 4 张统计卡 + 三泳道矩阵 + 今日待办 |
| 概览 | **规格检查** | `/lint` | 规格哪里打架、哪里缺东西 | 问题列表 + 重放预检清单 |
| 概览 | **AI 任务** | `/tasks` | 正在跑/跑过的 agent 任务 | 当前任务卡片 + 历史列表 |
| 规格资产 | **实体** | `/entities` | 系统里有哪些业务实体、彼此怎么关联 | 列表 / 关系图 双视图 + 上下文过滤；点卡片进详情 |
| 规格资产 | **设计细节** | `/details` | 规则为什么这么定、界面怎么设计 | detail 列表，按 `behavior / ui` 标签切换 |
| 规格资产 | **架构设计** | `/architecture` | 模块怎么划分、怎么交互、决策记录 | 模块依赖图 + ADR 列表 |
| 设计辅助 | **设计预览** | `/sandbox` | 用假数据试看效果，不改动项目 | 4 个预览槽 + 草稿面板 |
| 系统 | **设置** | `/settings` | 技术栈、组件库、CLI 配置 | 表单 + 「也可在终端用 zcode 打开」提示 |

**被合并/移走的项**（不再出现在侧栏）：
- `实体详情`、`状态机编辑器`、`UI detail`、`原文/伪代码查看` → 全部降级为**实体/细节页内的标签页或钻取页**（§3）
- `一致性 / 重放预检` 与 `任务与会话` → 改名为「规格检查」「AI 任务」，术语去掉
- `界面设计` 单列 → 并入「设计细节」的 `ui` 标签

侧栏底部细状态条：`git 状态正常` · `索引已同步` · `草稿 N 个`（可点清理）。

---

## 2. `nav.ts`（唯一文字来源，直接落地）

```ts
// packages/web/src/nav.ts
export interface NavItem { label: string; path: string; group: string; icon: string; badge?: 'stale'|'lint'|'tasks' }
export const GROUPS = ['概览','规格资产','设计辅助','系统'] as const;
export const NAV: NavItem[] = [
  { label:'进度看板', path:'/progress',     group:'概览',     icon:'grid' },
  { label:'规格检查', path:'/lint',         group:'概览',     icon:'shield',    badge:'lint' },
  { label:'AI 任务',  path:'/tasks',        group:'概览',     icon:'terminal',  badge:'tasks' },
  { label:'实体',     path:'/entities',     group:'规格资产', icon:'box' },
  { label:'设计细节', path:'/details',       group:'规格资产', icon:'book' },
  { label:'架构设计', path:'/architecture', group:'规格资产', icon:'layers' },
  { label:'设计预览', path:'/sandbox',       group:'设计辅助', icon:'eye' },
  { label:'设置',     path:'/settings',      group:'系统',     icon:'settings' },
];
```

> 侧栏渲染**只读这份配置**。禁止把视觉稿里的菜单文字、或任何带 `/`、带编号的标签写进界面。

---

## 3. 路由表

### 3.1 顶级路由（进侧栏，见 §2）
`/progress` `/lint` `/tasks` `/entities` `/details` `/architecture` `/sandbox` `/settings`

### 3.2 钻取路由（**不进侧栏**，从列表或标签页进入）

| 路由 | 从哪进 | 内容 |
|---|---|---|
| `/entity/:name` | 实体列表/关系图点节点 | 实体详情：**概览卡 + 详细设计区（6 标签页）**，见 §7.4 |
| `/state-machine/:name` | 实体详情「状态机」标签 | @vue-flow 可视化编辑器 |
| `/detail/:path` | 设计细节列表点条目 | detail 正文（只读）+「让 AI 修订」 |
| `/adr/:id` | 架构设计页点 ADR | ADR 全文 |
| `/task/:id` | AI 任务列表点条目 | 单次调用详情（上下文包/日志/token） |

### 3.3 收敛决策（覆盖旧定义）
- 主规格 §9 的 `/sandbox/:slot` 动态路由 → **改为 `/sandbox` 单页 + 页内槽切换**（4 个槽用分段控制器，懒加载组件；不必为每个槽建路由）。
- UI 设计规范 §2.2/§2.3 的 13 项菜单 → **以 §2 的 8 项为准**（已同步修改该文档）。
- `/entity/:name` 等仍保留 `:name`/`:path` 参数，但属钻取页，不在侧栏。

---

## 4. 应用外壳与顶栏（定稿）

```
┌────────────────────────────────────────────────────────────────┐
│ 📁 ~/dev/steamer-mes  [打开文件夹▾]   实时工作区|构建期快照        │
│ 3 stale · ●2 ●1 ●5 · ▶ AI任务运行中 · 索引 v12 · ⚙            │
├──────────┬─────────────────────────────────────────────────────┤
│ 侧栏 8项 │ 内容画布 #F7F8FA                                     │
│ 220px    │                                                     │
│ 深色     │                                                     │
│ ─────── │                                                     │
│ 状态条   │                                                     │
└──────────┴─────────────────────────────────────────────────────┘
```

**顶栏元素（左→右）**：当前文件夹路径（L0 身份）+ 打开文件夹下拉（Recent Workspaces 式）｜数据源切换｜stale 计数（橙，点进 `/progress?filter=stale`）｜lint 红黄绿三点计数（点进 `/lint`）｜CLI 运行中指示（点进 `/tasks`）｜索引版本 / 更新中（SSE）｜设置齿轮。

**明确不做**：全局搜索框、项目列表、新建项目向导、账号头像、站内聊天式 agent 编排、移动端适配。

---

## 5. 目录结构与组件树

```
packages/web/src/
├─ nav.ts                        §2 配置
├─ router.ts                     §3 路由（含钻取页）
├─ main.ts  App.vue
├─ api/
│   ├─ client.ts                 Hono hc 类型客户端（复用后端路由类型）
│   └─ events.ts                 SSE 订阅 + 版本号兜底
├─ stores/
│   └─ workspace.ts              顶栏状态：stale/lint/tasks/indexVersion/dataSource
│                                （扩展现有 stores/specs.ts 的 loadWorkspace/dataSource）
├─ layouts/
│   └─ AppShell.vue              侧栏 + 顶栏 + <router-view> + SSE 挂载
├─ components/                   共享件
│   ├─ StatusDot.vue             §3.2 语义色：complete/synced/partial/stale/unknown/none
│   ├─ LaneHeader.vue            后端 / 前端 / 架构 泳道表头
│   ├─ EntityTag.vue             owner 头像 + 备注 tags
│   ├─ IntentButton.vue          统一"发起意图"按钮（禁用态/运行中/成本提示）
│   ├─ DiffConfirmModal.vue      L2 唯一写入口（diff2html）
│   ├─ NonSimBadge.vue           「视觉示意，非仿真」橙条
│   └─ EmptyState.vue            统一空态
└─ views/
    ├─ progress/  ProgressView.vue, StatCards.vue, ProgressMatrix.vue, TodoPanel.vue
    ├─ lint/      LintView.vue, IssueList.vue, PreflightChecklist.vue
    ├─ tasks/     TasksView.vue, TaskCard.vue, TaskDetail.vue, LogStream.vue
    ├─ entities/  EntityList.vue, EntityDetail.vue, tabs/{SpecTab,StateTab,DetailTab,PseudoTab,ImplTab,UiTab}.vue,
    │             StateMachineEditor.vue（@vue-flow + elkjs）
    ├─ details/   DetailList.vue, DetailView.vue
    ├─ architecture/ ArchView.vue, ModuleGraph.vue, AdrList.vue
    ├─ sandbox/   SandboxView.vue, SlotRenderer.vue（L1 声明式）, DraftPanel.vue（L2 iframe）,
    │             slots/{CapabilityPreview,StateSim,AlgoTrace,ConcurrencyStory}.vue
    └─ settings/  SettingsView.vue
```

**增量依赖**（不换栈，Vue3 + Naive UI）：`@vue-flow/core`（图编辑）、`diff2html`（diff 只读）、`shiki`（md/代码高亮）、Hono `hc`（类型化客户端）、`streamSSE`（后端已内置）。核心逻辑仍在零框架 `core/`（L5），前端**只消费 API**。

---

## 6. API 接口清单（Hono，薄层只转发 `core/`）

| 方法 | 路径 | 返回 / 作用 | 铁律对应 |
|---|---|---|---|
| GET | `/api/manifest/summary` | 统计卡：实体数、stale、lint 计数、运行中任务 | §18 链路一（查 SQLite） |
| GET | `/api/manifest/matrix` | 三泳道矩阵行（含 sync/completeness/owner/tags） | 同上 |
| GET | `/api/manifest/entity/:name` | 单实体**概览卡**：身份/所属上下文/owner/三泳道完成度+sync/关联 detail 数/最近 stale 原因/备注 tags；另含各段产物路径 | 同上 |
| GET | `/api/relations?context=` | **实体关系图**：节点(实体+所属上下文) + 边(关联类型标注) + 上下文清单；`context` 仅做视图过滤 | 附录 A `relationEdges`；L6 派生、只读 |
| GET | `/api/spec/:name` | md 原文 + 渲染（shiki 高亮） | 看原文才读文件 |
| GET | `/api/detail/:path` | detail 正文 | 同上 |
| GET | `/api/lint` | 问题列表（红/黄/建议，含规则号、实体、confidence） | D2 |
| GET | `/api/preflight/:entity` | 后端/前端/架构三组缺口 | 附录 B `preflight.gaps` |
| GET | `/api/architecture` | 模块图 + ADR 摘要 + R-ARCH 环检测结果 | §17 |
| POST | `/api/diff/preview` | 传入拟议编辑 → **只返回 diff，不落盘** | L2 |
| POST | `/api/diff/commit` | 确认后走 `mdWriter`/CLI 写 md → 触发 refresh | L2 唯一写入口 |
| POST | `/api/intent/:intent` | 发起 `gen-impl`/`replay-entity`/`revise-detail`/`gen-preview`/`resolve-tension` | L3、§18 链路二 |
| GET | `/api/tasks`、`/api/tasks/:id` | 任务列表 / 单次详情（files_included、token、会话徽标、日志） | L7 可观测 |
| GET | `/api/events` | **SSE**：`index.updated` / `task.progress` / `task.log` / `task.done` | §18 链路三 |
| GET | `/api/sandbox/slots`、`/api/sandbox/drafts` | 槽配置 / 草稿清单（scratch） | §8.6 |
| DELETE | `/api/sandbox/drafts/:name` | 删草稿（只动 `.steamer/sandbox/`） | L4 |
| GET | `/sandbox-static/:name/*` | 草稿静态资源，供 iframe 加载（无 allow-same-origin） | §8.6 |
| GET/PUT | `/api/settings` | `.steamer/config.json` 读写（技术栈/组件库/CLI 模板） | §13 |

**SSE 事件格式**（前端唯一更新通道）：
```json
{ "event": "index.updated", "data": { "version": 12, "stale": 3, "lint": {"red":2,"yellow":1,"suggest":5} } }
{ "event": "task.progress", "data": { "taskId": "...", "percent": 40 } }
{ "event": "task.log",      "data": { "taskId": "...", "line": "..." } }
{ "event": "task.done",     "data": { "taskId": "...", "ok": true, "written": ["src/python/lot.py"] } }
```
前端收到 `index.updated` → 更新顶栏版本徽标 → 当前页重新拉对应 API；窗口聚焦时比对版本号兜底（断线补偿）。**不做轮询磁盘、前端不写 SQLite**。

---

## 7. 逐页实现要点

### 7.1 进度看板 `/progress`
- **统计卡×4**：实体总数 / stale 数 / lint 红黄绿 / CLI 运行中。数值来自 `/api/manifest/summary`。
- **矩阵**：行=实体；列分组=后端(`spec｜伪代码｜后端实现｜契约测试｜sync`)、前端(`ui-detail｜前端实现｜交互测试`)、架构(`arch-design｜arch-impl｜arch-check`)。单元格 `StatusDot`：绿=complete/synced、橙=partial/stale、红=none、灰=unknown；stale 加斜标。
- **交互**：点单元格跳对应产物（实体详情标签页）；点行钻取；`?filter=stale` 由顶栏徽标带入；三视图切换（总览/单实体/待办聚合）。
- **今日待办**：聚合 stale、缺开发、测试红，每条挂 `IntentButton`（重放 / 让 AI 修订）。
- **空态**：无实体时显示"打开文件夹后运行一次 refresh"。
- **数据**：只查 SQLite，标注"索引由 refresh 重建"；界面**无编辑 manifest 入口**（L6）。

### 7.2 规格检查 `/lint`
- 左：问题列表，红（确定性规则失败）/黄（关注）/建议（语义 LLM，带 `confidence`），每条显示规则号（R-ARCH-01、R-INV…）、实体名、跳转。
- 中：重放预检，三组（后端缺口/前端缺口/架构缺口），打勾或橙缺项，底部 `Lot → Python 重放` 按钮。
- **语义建议不提供"一键修复到确定性结果"**，只挂「让 AI 修订」发起 `revise-detail`。
- 可对单条问题加人工备注（annotations，只追加不改他人原话）。

### 7.3 AI 任务 `/tasks`
- 当前任务卡：意图 + 目标实体/栈 + 上下文包文件清单 + 输入 token 数 + 进度条 + `新会话/续聊` 徽标。
- 下方 SSE 实时日志流；历史列表点进 `/task/:id`。
- 按钮：`重新运行`（新会话，显示预计成本）/ `让 AI 修订` / `重置对话`（会话可丢，无成本）。
- **不做**：站内聊天框、agent 编排 UI（L3）。

### 7.4 实体 `/entities` → `/entity/:name`

**三层信息架构**：列表/关系图负责"有哪些、怎么连"，详情负责"单个实体的状况与深入设计"。

#### 列表页 `/entities`（双视图 + 上下文过滤）
- 顶部**视图切换**：`列表 | 关系图`（分段控制器，同页内切，不建新路由）；旁边**上下文下拉**：全部 / 派工 / 批次 / 设备 / 质量…（来自 `/api/relations` 的上下文清单）。
- **列表视图**：实体卡片（名、owner、completeness 点、备注 tags），点击 → `/entity/:name`。
- **关系图视图**（@vue-flow + elkjs，与状态机编辑器/模块依赖图同底座）：
  - 节点 = 实体，标注所属上下文（颜色/分组）；**边 = 实体间关联，按类型用不同线型/颜色标注**：`逻辑外键`（实线）、`聚合引用`（虚线）、`bindsTo`（点线）。因为"不建物理约束"，线型是唯一能区分引用性质的地方。
  - **只读视图，不是编辑器**：拖拽改关联会破 L2。要改关联走 diff 确认 / `revise-detail`；数据来源为 refresh 解析 spec 落进 SQLite 的 `relationEdges`，守 L6。
  - 切上下文 = **只做视图过滤**（拿"实体→所属模块/上下文"归属表过滤节点）；**不与后端上下文包选片（L7）混淆**——同名"上下文"是两件事。
  - 点节点 → `/entity/:name`；节点上可显示 stale 斜标（与看板同口径）。
- `/architecture` 页保留宏观**模块依赖图**（箭头=依赖方向 + R-ARCH-01），加一个「查看实体关系」跳回本页关系图视图。两张图互补，不合并。

#### 详情页 `/entity/:name`（页内分层，不新开第三级页面）
- **概览卡（默认第一屏）**：实体身份 · 所属上下文 · owner · 三泳道完成度 + sync · 关联 detail 数 · 最近一次 stale 原因 · 备注 tags。数据来自 `/api/manifest/entity/:name`，复用看板状态口径到单实体粒度。
- **详细设计区（下方 6 标签页）**：`规格`｜`状态机`｜`设计细节`｜`伪代码`｜`实现`｜`界面设计`。
  - 规格：左结构化属性/转移表（SQLite 视图），右 md 原文高亮（`/api/spec/:name`）。
  - 状态机：跳 `/state-machine/:name`（@vue-flow 画布 + 右侧 guard/raises 表单）；**拖拽产物走 DiffConfirmModal**，可无损序列化回 `Transitions` 表。
  - 设计细节：按 `bindsTo` 可点击跳 `/detail/:path`，正文只读 + 「让 AI 修订」。
  - 实现：按 `side`(backend/frontend)+`stack` 分组展示 `ImplRecord`：`sync`/`completeness`/`declaredCoverage`/`testResult`/`@specHash`；旁边**人工备注区**（追加式）。
  - 界面设计：UI detail 交互语义层（结构化表格）与呈现层（叙述）分栏，标注"呈现层框架相关，重放时允许被重新诠释"。
- **不做** `/entity/:name/design` 之类第三级页面：开发者工具里来回跳成本高，与"钻取页不进侧栏、尽量少层级"相悖；一个页面内"概览 → 详细设计"即可。
- **DiffConfirmModal**：标题「确认写入 md」+ 文件名 `specs/Lot.spec.md`；顶部灰字「网站不直写 md，经 diff 确认」；`diff2html` 绿增/红删；**必须显示级联影响**（"此改动将使 2 个实体 sync 变 stale"）；按钮「取消」/「确认提交」。确认后 → CLI 改 md → refresh → SSE 刷新。

### 7.5 设计细节 `/details`
- 标签切换 `behavior` / `ui`（预留 `integration`）；列：标题、kind、绑定实体、status（草稿/定稿）、`discoveredDuring`。
- 点条目进 `/detail/:path` 看正文（保留"为什么"论证），旁「让 AI 修订」。

### 7.6 架构设计 `/architecture`
- 上半模块依赖图（@vue-flow 同底座）：模块方块 + 单向箭头 + `R-ARCH-01` 环检测绿/红标。
- 下半 ADR 列表 → `/adr/:id` 全文。展示跨聚合交互/事务边界/集成/部署拓扑（§17）。
- 加「**查看实体关系**」链接 → 跳 `/entities` 的关系图视图。本页模块图（上下文间依赖）与实体关系图（实体间关联）**互补不合并**。

### 7.7 设计预览 `/sandbox`
- 页内 4 槽分段控制器（懒加载）：**能力预览器**、**状态机模拟器**、**算法演算器**、**并发冲突演示器**。
- **L1 声明式渲染**：`SlotRenderer` 读槽配置 + SQLite 结构化规格视图 + UI detail 交互语义层 → 画表单/卡片/状态图/步骤条；假数据横幅常驻；**不执行业务代码**。
- **L2 草稿**：`DraftPanel` 列 `.steamer/sandbox/<name>/` 草稿，带时间戳 + `scratch 临时草稿` 虚线标签 + 预览/删除；「生成预览」按钮填"想看什么效果" → 发起 `gen-preview`；预览用 `<iframe sandbox="allow-scripts">`（不给 allow-same-origin），主应用 postMessage 喂规格数据。
- 后两槽与草稿 iframe 框顶常驻 `NonSimBadge`「视觉示意，非仿真」。
- 底部：绿色 `零写入 · specs/ 无变更` + 显式「沉淀到 UI detail」（走 `revise-detail`）+ `查看 git status` 链接。
- **槽操作不触发 refresh、不写 index.db**。

### 7.8 设置 `/settings`
- 表单：目标技术栈、前端组件库、脚手架状态、CLI 命令模板（`argsTemplate`/`resumeFlag`/`sessionId` 读取方式，按 zcode 实际校准）、主题。
- 底部提示：**「本项目文件夹也可直接在终端用 zcode 打开操作」**（L0 双入口对等）。
- 显示 `.steamer/config.json` 路径，标注"此文件进 git"。

---

## 8. 实现顺序（对齐主规格 §10 分阶段，每步有可验收产出）

| Sprint | 对应 Phase | 做什么 | 跑完能看到 |
|---|---|---|---|
| **S0** | Phase -1 / 0 | 目录分层 + `nav.ts` + `router.ts` + `AppShell` + 顶栏（静态徽标）+ `/progress` 读 SQLite + SSE 挂载 | 打开文件夹，看板显示真实实体与 stale（**最小可用闭环**） |
| **S1** | Phase 1 | `/entities` + 详情标签页（规格/实现）+ `DiffConfirmModal` + `/api/diff/*` | 改一个属性 → 弹 diff → 确认 → SSE 自动刷新 |
| **S2** | Phase 1 | `/lint` + `/tasks` + `/api/intent/*` + ZcodeAdapter/MockAdapter + 会话 | 发一次 `replay-entity`，日志与 token 可见 |
| **S3** | Phase 1/2 | `/state-machine/:name`（@vue-flow）+ `/architecture` + `/details` + UI detail 双栏 + **实体关系图视图（上下文过滤）+ 详情概览卡分层** + `/api/relations` + 附录 A `relationEdges` | 拖状态机、看模块图、按上下文切实体关系图、点节点进详情概览 |
| **S4** | Phase 2（最后） | `/sandbox` L1 声明式渲染 → L2 草稿（可选）+ `gen-preview` | 用假数据预览机台，草稿带非仿真标 |

> **S0 就是"能用"的版本**：AppShell + 进度看板 + SSE。后面每一步都是加页，不动骨架。agent 若时间有限，**做到 S2 即覆盖主干链路**。

---

## 9. 冲突收敛说明（给 agent 的优先级）

1. 本文 §2 菜单 / §3 路由 **覆盖**《UI 设计规范》§2.2-2.3 与主规格 §9 中同名定义（那两份已/需按本文对齐）。
2. 本文 §6 API 是 §18 三条链路的具体落地，不改变"三个唯一"（md 唯一真相源 / refresh 唯一写 SQLite / SSE 唯一前端更新通道）。
3. 视觉稿文字一律无效；《UI 设计规范》§3 视觉 token、§3.2 语义色、§3.4 组件清单继续有效。
4. 铁律 L0~L7、附录 A 的 refresh/lint/scan 白名单、附录 B 的意图与上下文包，**全部不变**。

---

## 10. 验收清单（可点、可 grep）

- [ ] 侧栏恰好 8 项，文字与 `nav.ts` 逐字一致；无斜杠名、无 D 编号、无详情页路由、无账号头像、无新建向导。
- [ ] 每个菜单点进去的第一屏符合 §1「第一屏看到什么」列。
- [ ] 顶栏 6 类元素齐全；`3 stale` 点进看板自动筛选；lint 徽标点进 `/lint`。
- [ ] 前端**无**"直接写 md / 直接写 SQLite"入口；grep 确认写操作只经 `/api/diff/commit` 与 `/api/intent/*`。
- [ ] SSE 到达后顶栏版本变化、当前页自动刷新；断线后聚焦窗口按版本号兜底。
- [ ] diff 弹窗显示文件路径、绿增红删、级联影响；确认后 `git status` 见 md 变更。
- [ ] 看板三泳道 + 四态语义色 + unknown 用灰；无"编辑 manifest"按钮。
- [ ] `/entities` 有「列表 / 关系图」双视图 + 上下文下拉；上下文切换**只过滤视图**，不触发后端选片逻辑。
- [ ] 关系图边按 `逻辑外键 / 聚合引用 / bindsTo` 三种线型区分；图为**只读**，拖拽不写任何文件；数据来自 `relationEdges`（refresh 派生）。
- [ ] `/architecture` 模块图与实体关系图是两张互补图，前者带 R-ARCH-01，后者可跳回 `/entities`。
- [ ] `/entity/:name` 第一屏为概览卡（身份/上下文/owner/完成度/sync/stale 原因/tags），下方才是 6 个详细设计标签页；**无第三级设计页路由**。
- [ ] 任务面板显示 `files_included` 与 token 数；会话徽标默认「新会话」。
- [ ] 沙箱后两槽/草稿 iframe 常驻「视觉示意，非仿真」；底部零写入绿标；`/api/sandbox/*` 不触发 refresh。
- [ ] 1280px 布局完整、1024px 可降级；无移动端适配代码。
- [ ] 依赖仅新增 @vue-flow/core / diff2html / shiki；Vue3 + Naive UI 栈未换。
