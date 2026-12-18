# Steamer（蒸笼）· 实现规格

> **文档定位**：这是一份交给 agent（或开发者）直接落地实现的规格。读者不需要理解项目历史，只需要照此文档逐段实现并满足验收标准。
> **版本**：v2.5 · 在 v1.0（早期控制面原型）基础上，定位先升级为**通用开发工作台**，再收敛为**单项目、随代码置于项目文件夹的辅助工作台**（L0）——产物可以是任意业务系统，不限于某一个具体系统。
> **一句话目标**：构建一个**本地优先的开发工作台**：以 md 为唯一真相源，网站做控制面（看/验/触发/预览），外部 agent CLI 做执行器，实现「规格 → 伪代码 → 多语言实现 → 契约测试」的可重放开发链路。工作台与 agent CLI（zcode）对等操作同一份文件（cwd=项目根）。
> **主要变更**：v2.0 定位升级为通用工作台，铁律扩到 7 条（L5/L6/L7），manifest 改为 refresh 重建的派生缓存+SQLite 索引，新增 UI detail(§14)/技术栈分层(§15)/token 成本(§16)。v2.1~2.3 补沙箱复用(§8.5/§14.7)、前后端双泳道+completeness、架构层(§17)、人工备注(§3.7)、数据流三条链路(§18)。**v2.4：新增 L0（单项目、随代码进文件夹、双入口对等），§13 改为"打开文件夹"模型（删多项目外壳），新增 §19 协作预留（SQLite 不同步、md 靠 git 同步、接缝现在埋）。v2.5：沙箱技术方案定稿——撤回"同构 core 执行业务规则"的错误前提，§8 重定位为前端预览/辅助设计（非仿真、不进验收链），§8.6 定双层方案（声明式渲染器 + agent 生成草稿逃生舱 scratch/iframe/postMessage），§7.2 新增 `gen-preview` 意图。**

---

## 0. 先读这里：不可动摇的架构铁律

实现任何功能前，先把这八条刻进代码约束里。它们不是建议，是红线。

| # | 铁律 | 违反的后果 | 如何强制 |
|---|---|---|---|
| **L0** | **工作台是单项目、随代码置于项目文件夹的工具**（像 `.git`+VS Code 按文件夹打开，不是多项目管理中心）。与 agent CLI（zcode）**对等操作同一份文件**，cwd=项目根 | 多项目外壳徒增复杂度；双入口视角不一致 | §13 打开文件夹模型；目录布局见 §1.1 |
| **L1** | **md 是唯一真相源**。`specs/`、`details/`、实现代码都在 git 里，是唯一权威 | 双写分叉，重放失去基准 | 全仓库只有一个写入口模块，见 §5 |
| **L2** | **网站不直接落盘改 md**。网站的任何编辑都生成「拟议 diff → 人工确认 → 才写回」 | 网站与 md 内容漂移 | §5 GUI 编辑闭环 |
| **L3** | **本项目不实现 agent**。只「封装上下文 + 意图」，通过命令行调用外部 agent CLI（如 zcode） | 陷入模型编排泥潭，失控 | §7 执行器适配层 |
| **L4** | **沙箱永远只读真相源 + 假数据，绝不写回** | 游乐场污染生产线 | §8 沙箱边界 |
| **L5** | **核心逻辑与框架隔离**。lint/manifest/哈希/解析等核心为**零框架依赖的纯 TS 包**，框架只是可替换外壳 | 框架老化即锁死，换栈成本爆炸 | §15 分层：`core/` 不 import 任何框架 |
| **L6** | **真相源唯一且唯一被编辑，其余皆派生可重建**。manifest/索引是 refresh 从真相源重建的**缓存**，非第二个真相源，无人手改 | 双写不一致、"改规格忘改索引" | §3 manifest-as-derivative |
| **L7** | **上下文包最小化**。喂给 agent 的包 = 目标 spec + bindsTo 直达 detail（默认摘要级）+ 可缓存稳定头 + 意图；按意图裁剪，呈现层默认不带 | token 失控、成本随实体数爆炸 | §16 上下文命中与 token |

**写入口有且仅有两个**：① agent CLI 直接写 md（执行意图）；② 网站经「diff 确认」间接写 md。沙箱零写入。manifest/索引**不是**写入口——它由 refresh 从真相源重建（L6）。

**会话铁律（附属于 L1）**：一切持久状态在文件（md + SQLite 索引），**不在对话里**。agent 会话默认一次性、可丢弃；会话只管对话连续性，不承载项目状态。见 §13。

---

## 0.1 命名约定（Steamer / 蒸笼）

项目代号与正式名统一为 **Steamer（蒸笼）**。意象对应架构：**蒸笼一层屉格托住一笼包子 = 一套规格托住多栈产物**；`baozi` 则是笼中"包子"，即规格包本身。

| 用途 | 取值 | 说明 |
|---|---|---|
| 项目 / 产品名 | **Steamer**（中文：蒸笼） | 文档、UI 标题、对外介绍一律用此名 |
| 仓库名 | `steamer` | GitHub/GitLab 仓库 |
| CLI 命令 | `steamer` | `steamer init` / `steamer refresh` / `steamer lint` |
| npm scope | `@steamer/*` | `@steamer/core` `@steamer/node` `@steamer/web` `@steamer/cli` |
| 规格包 / 真相源目录名 | **`steamer`**（目录 `.steamer/` | 项目内 `.steamer/` 目录（配置、索引、沙箱草稿）保留此名，不随项目名改为 `.steamer/` |
| 包名前缀（示例产物） | `Baozi*` | 示例业务系统命名（如 `BaoziMes`），仅作演示，非本项目名 |

**术语分层（避免混淆）**：

- **Steamer** = 工具/控制面本身（本项目）。
- **baozi** = 规格包与真相源（`.steamer/`、`specs/`、`details/`…），被 Steamer 管理。
- **产物系统** = 被开发的实际业务系统（任意技术栈，含示例 `BaoziMes`）。

**注意**：文档与代码中**不再**出现"系统开发工作台 / System Dev Workbench / BaoziMes 控制面"等旧自称，统一以 **Steamer** 指代本项目；"工作台"仅作为普通名词描述其形态（如"单项目辅助工作台"），不作为专有名称。

---

## 1. 系统总览

### 1.1 总体架构（单项目工具，随代码置于项目文件夹）

> **定位（L0）**：工作台**不是多项目管理中心**，而是**一个项目对应一个的辅助工具**，随实际代码放进项目文件夹。它和 agent CLI（zcode）**对等操作同一份文件**——既可在网页点按钮调 agent，也可直接在终端敲 zcode，两者 cwd=项目根、改同一批文件，视角一致。心智模型是「`.git`（资产自包含、要提交）+ VS Code（按文件夹打开）」，**不是 venv**（venv 整体可丢弃，而本项目的真相源是必须提交的核心资产）。

```
  项目文件夹 = 项目根 = cwd（zcode 与工作台共用）   ← 单项目，非多项目外壳
  ├─ src/                      实际代码(agent生成 + 人写)
  ├─ specs/          ★提交    实体规格(聚合/状态机)          ┐
  ├─ details/        ★提交    behavior + ui detail          │ 带意图的资产：
  ├─ architecture/   ★提交    架构层:模块边界/依赖/跨聚合/事务/集成/部署  │ 进 git、要评审、长期活
  ├─ adr/            ★提交    架构决策记录(架构层"论证半")    │
  ├─ annotations.jsonl ★提交  人工备注(JSONL,按行合并友好,见§3.7)┘
  └─ .steamer/                   工作台"机械层"
       ├─ config.json    ★提交   技术栈/组件库/CLI配置(带意图)
       ├─ index.db       ✗忽略   SQLite 权威索引(本地 refresh 重建,跨人不需同步)
       ├─ shards/        ✗忽略   分片JSON导出(本地;或CI生成供评审)
       ├─ sessions.db    ✗忽略   agent 会话句柄(本地,一次性为主)
       └─ invocation.log ✗忽略   调用日志

  ★提交 = 带意图的资产,进 git,随协作同步
  ✗忽略 = 纯派生/本地,gitignore,可随时重建,跨人不做同步(见§19)
  全局仅存"最近打开的文件夹"列表(Recent Workspaces 式),不管理项目元数据
```

                    ┌──────────────────────────────┐
                    │     真相源（git, 唯一被编辑）     │
                    │  specs/  details/  src/(实现)  │
                    └──────────────────────────────┘
                       ▲                ▲
        diff确认写入    │                │  CLI 直接写(源码内嵌hash)
                       │                │
   ┌───────────────────┴──┐    ┌────────┴──────────┐
   │   网站 = 控制面        │    │  agent CLI = 执行器│
   │  (Vue3+TS, 现有studio)│    │  zcode 等(外部)    │
   │  · 进度看板(读索引)    │    │  收:上下文包+意图   │
   │  · 实体/状态机 GUI编辑 │    │  cwd=项目文件夹     │
   │  · lint/重放预检 闸门  │    │  做:改md/写代码     │
   │  · 沙箱预览(只读)      │    └───────────────────┘
   │  · refresh 触发器     │
   └───────────────────────┘
```

> **关键**：manifest/索引**不在** agent 上下文里，它是给代码与看板消费的；agent 只读它需要的那一小片 md（L7）。

### 1.2 职责边界（谁干什么、不干什么）

| 组件 | 负责 | 不负责 |
|---|---|---|
| 网站(控制面) | 展示、校验、编排、预览、封装意图、生成diff | 调模型、生成代码、直接改md |
| agent CLI | 理解意图、改md、写代码 | 进度记账(回写manifest除外)、UI |
| lint/契约测试 | 确定性判定、质量闸门 | 语义论证(交CLI) |
| 沙箱 | 用真实规则跑假数据给人看 | 任何持久化 |

### 1.3 与现有代码的关系（复用，别重造）

现有 web(studio) 已有：md 解析与写入、动态路由、19 条路由、状态图/Mermaid 渲染、「实时工作区/构建期快照」切换、`TransitionExecutor` 契约测试骨架。**本规格是在其上增补，不是重写。** 明确复用：
- `stores/specs.ts` 的 `loadWorkspace / dataSource` → 扩展为读 manifest
- 现有 spec 解析器 → 供 lint 与进度扫描复用
- 契约测试 → 作为「代码段闸门」直接沿用

---

## 2. 交付物清单（本规格要产出的东西）

| 编号 | 交付物 | 类型 | 优先级 |
|---|---|---|---|
| D1 | `manifest.json` + 进度看板页面 | 数据结构 + 前端 | P0 |
| D2 | 一致性 lint / 重放预检（规则层 + 语义层） | 校验引擎 | P0 |
| D3 | GUI 编辑的「diff 确认」闭环改造 | 前端 + 写入口收敛 | P1 |
| D4 | 状态机可视化编辑器 | 前端 | P1 |
| D5 | 意图封装器 + CLI 调用适配层 | 后端/脚本 | P1 |
| D6 | 沙箱插槽（状态机模拟器 / 能力预览器 / 算法演算器 / 并发演示器） | 前端 | P2 |

**推进顺序严格按 P0 → P1 → P2。** P0 不依赖 LLM，可立即落地且直击「不知道开发到哪了」的痛点。

---

## 3. D1 · 进度跟踪：manifest = 派生索引（refresh 重建，非维护资产）

### 3.1 定位纠偏（L6 的核心体现）
**manifest 不是"要被编辑的第二真相源"，而是从真相源 refresh 重建的派生缓存**——性质等同 `package-lock.json` / 编译产物。它的每个字段都能从 md + 代码目录算出来，因此：
- **无人手改它**（人 / agent / 网站都不编辑 manifest）；
- **不进 agent 上下文**（agent 只读 md，见 L7）；
- 改了 spec / 代码后，**跑一次 `refresh` 自动重建**，天然不会"改规格忘改 manifest"。

这一条直接消解了四个历史痛点：改规格要改 manifest（×，自动重建）、manifest 变长难读写（×，分片+SQLite）、塞上下文浪费 token（×，不进上下文）、agent 改漏改错（×，agent 不碰它）。

### 3.2 存储分层（三档）

| 档 | 内容 | 是否进 git | 谁写 |
|---|---|---|---|
| ① 真相源 | `specs/` `details/` `src/`(实现) | ✅ 进 git | 人 + agent CLI（唯一被编辑） |
| ② 派生索引（权威） | `.steamer/index.db`（SQLite，WAL） | ❌ gitignore（二进制、纯查询） | 仅 refresh |
| ③ 派生导出（可 diff） | `.steamer/manifest/entities/*.json` + `index.json` 摘要 | ✅ 进 git（可评审、可 diff） | 仅 refresh（从 SQLite 导出） |

- **SQLite 是权威索引**：进度看板、lint、选片（§16）都查它；支持按实体/状态/泳道过滤聚合，远胜读大 JSON。
- **分片 JSON 是 SQLite 的可重建导出**：`entities/Lot.json` 每实体一小份，`index.json` 只放"实体名→状态→路径"摘要（几十 KB）。给 git diff 与人读用。**主从关系**：SQLite 权威 → 导出分片；绝不反向。
- **废弃单一大 manifest.json**。

### 3.3 进度数据模型（逻辑结构；SQLite 表 + 分片 JSON 同构）

```
pipeline 段(后端泳道): spec → pseudo → impl → test → sync
pipeline 段(前端泳道): ui-detail → fe-impl → fe-test        （见 §14 UI detail）
pipeline 段(架构泳道): arch-design → arch-impl → arch-check  （见 §17 架构层）
impl 按 stack 分语言: ts / python / ...

实体每行:
  spec{state,version,path,updatedAt}
  pseudo{state,path}
  impl{ [stack]: ImplRecord }                            -- 见下 ImplRecord
  test{state, contractPass, total, passed, lastRun}
  sync{state, reason, specHashAtGen, currentSpecHash}   -- 灵魂: 有代码≠同步
  fe{ uiDetail{state}, impl{state}, test{state} }        -- 前端泳道
detail 每行: {status, kind(behavior|ui), bindsTo[], path, tension?, summary}
```

- 段 `state` 枚举：`absent | draft | done | stale | blocked | unknown`。

**ImplRecord（前后端分别记录，同一实体可多条）**：
```
ImplRecord {
  side: 'backend' | 'frontend'
  stack: string                    // 'ts' | 'python' | 'vue3' ...
  path: string
  specHashAtGen: string            // 生成时 spec 哈希 → 判 sync
  declaredCoverage?: { commands[], invariants[] }   // 实现方声明覆盖面(可选,越全越准)
  testResult?: { total, passed, lastRunAt }         // 测试给的完整度/正确度(最可信)
  // —— 以下为 refresh 派生展示字段, 不手填 ——
  sync: 'synced' | 'stale' | 'unknown'
  completeness: 'none' | 'partial' | 'complete' | 'unknown'
}
```

**"实现到一半"判定（refresh 确定性规则，双维度）**：
- `sync`：文件在 + `specHashAtGen` ≠ `currentSpecHash` → `stale`（"有代码≠同步"的唯一可靠判据，读源码内嵌标记，不靠目录扫猜）。
- `completeness`：`none`(无实现文件) / `complete`(有文件 ∧ 测试全过 ∧ 覆盖面==spec声明面) / `partial`(有文件 但 测试红 或 覆盖面<声明面) / `unknown`(无测试无声明面——**宁可 unknown 也不把"有文件"当"完成"**)。
- **最可信的完整度判据永远是契约/交互测试通过率**；refresh 管结构性与同步性，测试管正确性与完整性。棕地导入无 `specHashAtGen`/声明面时给 `unknown`，跑一次契约测试后才可信。

### 3.4 refresh 引擎（核心机制）

**触发**：仅在**规格/代码变更后显式调用** `steamer manifest refresh`（不定时、不监听自动刷——没事刷没意义）。可由 git `pre-commit` hook 兜底保证入库索引最新。

**全量先行，不做增量**：实体规模（十几~几百）下，全量 refresh 扫 md + 算哈希是亚秒级；增量引入的水印/失效/删除检测复杂度远超收益。**接口做成纯函数，将来真需要增量可无缝替换内部实现。**

**原子性（比性能重要）**：
- SQLite：整次 refresh 包在一个事务里，commit 前对外不可见；WAL 下看板读旧快照不阻塞、不脏读。
- 分片导出：先写 `.tmp` 再 `rename` 原子替换；`index.json` 最后写作为"提交点"。崩溃不留半成品。

**确定性输出**：列表排序后输出、JSON 固定键序、哈希规范化换行 → 同样真相源产出字节级一致，git diff 才可信。

**并发控制（因 manifest 单写入者而大幅简化）**：
- 写入者只有 refresh 本身 → "并发写 manifest"不存在。
- 两次 refresh 重叠：加 **advisory 单飞锁**（`.steamer/.refresh.lock` 含 pid），拿不到锁就跳过/排队。
- refresh 与看板读：WAL 解决。
- refresh 与 CLI 回写：**不争同一数据**——CLI 只写源码内的 `specHashAtGen` 标记，然后触发 refresh；refresh 读源码、写索引。
- 跨存储一致性：先提交 SQLite 事务，再原子导出分片；导出崩了从 SQLite 重导即可。

**为将来增量预留的结构（现在不做，但别堵死）**：`file_state(path,mtime,hash)` 水印表、反向索引（detail→引用它的实体，用于级联失效）、`schemaVersion`（结构变更触发一次全量重建）。

### 3.5 进度看板三视图（前端路由，读 SQLite 索引）

| 路由 | 视图 | 内容 |
|---|---|---|
| `/progress` | 总览矩阵 | 行=实体, 列=泳道×段×(stacks)。色块：绿done/黄draft/红stale/灰absent/紫blocked。顶部汇总计数 |
| `/progress/:entity` | 单实体钻取 | 前后端双泳道时间线 + 各段产物链接 + sync 差异 + 「重放此实体」按钮 |
| `/progress/todo` | 待办聚合 | 汇总 stale/absent/test失败，按紧急度排序，附一键意图 |

### 3.6 验收标准（D1）
- [ ] manifest **无任何人工/agent 编辑入口**；只能由 `steamer manifest refresh` 重建（grep 验证无第二写入路径）。
- [ ] SQLite 权威索引 + 分片 JSON 导出主从一致；`.steamer/index.db` 已 gitignore，分片已进 git。
- [ ] refresh 崩溃（中途 kill）后不留半成品（事务 + tmp+rename）。
- [ ] 同一真相源连续两次 refresh 产出**字节级一致**（确定性）。
- [ ] 能把"spec 改于 impl 后"的实体标为 `sync=stale`（基于源码内 `specHashAtGen`）。
- [ ] `/progress` 双泳道矩阵 + `/progress/todo` 待办聚合可渲染。
- [ ] 并发：两次 refresh 重叠时单飞锁生效，不重复干活。
- [ ] `ImplRecord` 能区分前后端(side)、按 stack 多条；`completeness` 能出 none/partial/complete/unknown，`partial` 与 `stale` 可分别识别。

### 3.7 人工备注（注解层 annotation）—— 辅助记录"自动判定说不清的部分"

**定位**：refresh 能判定"文件在不在、hash 同不同步、测试过没过"，但说不出"**为什么只做一半**""这块先搁置等某决策"。这类只能人写。备注是**第三类数据**——既非真相源(md)、也非派生索引(manifest)，而是**注解层**。

**三条边界（防止备注变成"第二个维护负担"或污染自动判定）**：
1. **不影响自动判定**：备注不参与 `sync`/`completeness` 计算，纯给人看。
2. **独立存储、refresh 不清空**：存在 `.steamer/annotations.json`（或 SQLite `annotations` 表），与可重建索引分离。refresh 重建索引时**只碰索引、绝不冲掉备注**——否则"人写的话被重建清空"就废了。
3. **agent 只读、可新增、不改人原话**：进上下文时可选带备注（让 agent 知道"这块为何是半成品"）；agent 能追加新备注，但不能修改/删除人的原话。

**作用域**：可挂在 实体 / 实现记录(前后端分别) / 单条 lint 问题 / 进度项 上。
```
Annotation {
  id, target{type: 'entity'|'impl'|'lint'|'progress', ref},
  body, author, createdAt, updatedAt,
  tags: ('wip'|'blocked'|'decision-pending'|'known-issue'|'note')[],
  pinned?: boolean
}
```
- `tags` 给枚举，看板可按 tag 过滤（如"所有 `wip` 做一半的""所有 `blocked` 被阻塞的"）。
- 看板在对应实体/进度项旁渲染备注标记，悬浮/展开看全文；`pinned` 的置顶显示。

---

## 4. D2 · 一致性 lint / 重放预检（质量闸门）

### 4.1 设计原则（关键）
**70% 确定性规则（不调 LLM，快/免费/可复现） + 30% 语义检查（调 LLM，标「建议」不判死）。**
能用代码判定的绝不交给大模型——linter 结论必须稳定。

### 4.2 规则层（确定性，实现为纯函数，可单测）

| 规则ID | 检测内容 | 级别 | 实现要点 |
|---|---|---|---|
| R-LINK-01 | `bindsTo` 指向的 detail 文件存在 | error | 遍历引用，查文件 |
| R-STATE-01 | 转移的 from/to 状态在状态集合内 | error | 对照 States 枚举 |
| R-REACH-01 | 存在从初始态不可达的状态 / 死状态 | warn | 图可达性 BFS |
| R-INV-01 | 不变式引用的字段在实体属性中存在 | error | 字段名比对 |
| R-SYNC-01 | 源码内 `specHashAtGen` != 当前 spec 哈希 | warn→stale | 读源码标记对比；结果由 refresh 写入索引（非手改） |
| R-COV-01 | 聚合缺「事务边界/并发/查询」三类**运行语义(behavior)** detail | warn | 按 kind+naming+bindsTo 扫 details/ |
| R-COV-02 | 有界面的实体缺 **UI design detail**（交互语义层） | warn | 查 kind=ui 的 detail（见 §14） |
| R-PIPE-01 | 实体前后端双泳道各走完几段（覆盖率） | info | 读索引 |
| R-ENUM-01 | 枚举字段取值合法、必填非空 | error | schema 校验 |
| R-DUP-01 | 重名状态/转移/属性 | error | 集合查重 |
| R-ARCH-01 | 模块依赖图存在环 | error | 有向图环检测（见§17） |
| R-ARCH-02 | 实体引用了不存在的模块 / 未归属模块 | warn | 对照 architecture/modules |
| R-ARCH-03 | 跨聚合交互（X调Y）无对应架构决策记录 | warn | 扫跨聚合调用 vs adr/ |
| R-ARCH-04 | 跨聚合副作用缺事务边界声明（outbox/一致性） | warn | 查 architecture 事务边界段 |

> 所有规则输出**确定性、可复现**（同一真相源结论一致），实现为纯函数放进 `core/`（L5），不调 LLM。

### 4.3 语义层（调 LLM，输出「疑似 + 理由 + 置信度」）

| 规则ID | 检测内容 | 触发方式 |
|---|---|---|
| S-CONTRA-01 | 两条规则/不变式疑似矛盾（如 INV-WO-02「不超产」vs detail「放宽1.1倍」） | 封装 spec+detail 上下文交 CLI，见 §7 |
| S-AMBIG-01 | 措辞可能产生重放歧义（如「isFinal 允许调用方覆盖」） | 同上 |
| S-GAP-01 | detail 论证是否遗漏边界情况 | 同上 |
| S-COMPLETE-01 | spec 是否足以支撑重放（对照「失败回滚/并发/查询」三缺口） | 实现为重放预检（见下） |

语义层结果一律标 `severity: suggestion`，带 `confidence: 0~1`，**只提示不阻断**，由人拍板。

### 4.4 重放预检（Replay Preflight）—— 本项目的高价值功能
对某实体，打包 `spec + 其 bindsTo 的所有 detail`，检查「AI 仅凭这些能否无歧义实现」。输出缺口清单分两个维度：

**后端重放缺口（behavior）**：
- 是否声明了事务边界（状态变更+事件+投影是否同事务、崩溃恢复）
- 是否声明了并发冲突的重试策略（谁重试/几次/失败返回）
- 是否声明了查询语义（分页/排序/过滤）
- 是否残留「待定稿/规格张力」未回写 spec

**前端重放缺口（ui，见 §14）**：
- 是否有 UI design detail（交互语义层）
- 字段→控件映射、列表列/排序/过滤、状态→颜色、命令按钮的可见性/二次确认是否声明
- 呈现层是否误当作可重放资产（应标为框架相关，重放时可被目标栈重诠释）

**架构重放缺口（architecture，见 §17）** —— 跨实体任务必查：
- 涉及的跨聚合交互是否有架构决策（谁调谁、方向、是否异步）
- 事务边界是否声明（跨聚合一致性/outbox/崩溃恢复）
- 模块归属与依赖方向是否明确（防重放出循环依赖）
- 集成与外部接口、部署拓扑是否声明（有则带，无则标缺口）

**预检报告 = 沙箱(§8)与意图封装(§7)共用的上下文基础；其 `gaps` 注入上下文包喂给 CLI（§16）。**

### 4.5 验收标准（D2）
- [ ] 规则层 ≥9 条实现为纯函数，附单测，同一输入结论稳定。
- [ ] `R-SYNC-01` 能把 stale 实体回写进 manifest。
- [ ] 能扫出仓库中已知的 2 处矛盾（INV-WO-02、isFinal 覆盖）并标 suggestion。
- [ ] 重放预检对 `Lot` 能输出「缺事务边界 detail」的缺口提示。
- [ ] lint 结果在网站 `/lint` 页面与 `/progress` 联动展示（红黄绿）。

---

## 5. D3 · GUI 编辑的 diff 确认闭环（守住 L2）

### 5.1 问题
现有网站可能「直接写 md」。必须改造为：**网站编辑 → 生成拟议 diff → 人工预览确认 → 才写回 md**。

### 5.2 闭环流程
```
用户在GUI改字段/状态/转移
   → 网站计算「原md ↔ 拟议md」的 unified diff（不落盘）
   → diff预览页（左右对照 + 变更摘要）
   → 用户点[确认写入] / [取消]
   → 确认后才经「唯一写入口模块」落盘 + 更新 manifest.updatedAt
```

### 5.3 唯一写入口模块（收敛所有 md 写操作）
```
src/server/mdWriter.ts   （唯一允许写 specs/ details/ 的模块）
  - proposeDiff(path, newContent): DiffResult    // 只算不写
  - commitDiff(path, newContent, author): void   // 校验+写+记账
  - 写入前：备份/或依赖git；写入后：触发 lint 增量 + manifest 更新
```
全仓库除本模块与 CLI 外，任何代码不得 `fs.writeFile` 到 specs/details。

### 5.4 可编辑 vs 仅查看（边界铁律）
| 内容 | GUI | 说明 |
|---|---|---|
| 实体 / 属性 / 状态 / 转移 | ✅ 可编辑（结构化） | 走 diff 确认 |
| detail 的结构化元数据（status/bindsTo/raises/隔离级别/重试次数） | ✅ 可编辑（枚举/数字） | 走 diff 确认 |
| detail 的正文论证（为什么 outbox 等） | ❌ 仅查看 | 高表达力，交 CLI 改 |
| 待决张力（INV-WO-02） | ❌ 高亮提醒 | 不在线改，唤起 CLI |

### 5.5 验收标准（D3）
- [ ] 网站不存在任何绕过 mdWriter 的直接写 md 路径（grep 验证）。
- [ ] 编辑任一实体后必先看到 diff 预览，确认前 md 未被改动。
- [ ] 确认写入后 manifest.updatedAt 更新、lint 增量触发。

---

## 6. D4 · 状态机可视化编辑器

### 6.1 目标
拖拽式编辑状态与转移，实时渲染 Mermaid/SVG，**产物可无损序列化回 spec 的 `Transitions` 表格**（表格才是真相源，图形是前端）。

### 6.2 能力
- 画布：增/删/移状态节点；拖拽连线建转移；连线挂 guard/raises/sideEffects。
- 双向同步：改图 ↔ 改表格 实时一致；序列化往返无损（图→表→图 不丢字段）。
- 校验联动：即时跑 R-STATE-01/R-REACH-01，非法转移标红。
- 导出：Mermaid（复用现有 codegen）、转移矩阵。

### 6.3 验收标准（D4）
- [ ] 新建状态机：拖 3 状态 + 2 转移，导出 md 表格，再导入图形，字段无丢失。
- [ ] 非法转移（指向不存在状态）即时标红。
- [ ] 产物经 diff 确认闭环写回（走 §5）。

---

## 7. D5 · 意图封装器 + CLI 调用适配层（本项目的「执行器接口」）

### 7.1 定位
本项目不实现 agent。本模块只做：**把「上下文包 + 结构化意图」封装好，通过命令行调外部 agent CLI（zcode 等），并接收其回写。**

### 7.2 意图清单（网站按钮 → 意图 → CLI）
| 意图 | 上下文包内容 | 期望 CLI 动作 | 回写 |
|---|---|---|---|
| `revise-detail` | spec+相关detail+预检缺口 | 修订某 detail | md + manifest |
| `gen-pseudo` | spec+bindsTo details | 生成/更新伪代码 | assets/pdl + manifest |
| `gen-impl` | 伪代码+契约测试契约 | 生成某语言实现 | src/ + manifest.impl.codeHash |
| `replay-entity` | 实体全上下文（预检包） | 换语言重放实现 | src/ + manifest |
| `resolve-tension` | 矛盾两条规则+背景 | 给出定稿建议 | detail(status→final) |
| `gen-preview` | 目标spec + UI detail交互语义层 + 目标栈 + "想看什么效果" | 生成一次性前端预览草稿 | `.steamer/sandbox/<name>/`（gitignore，非真相源，见§8.6） |
| `update-progress` | 段+状态 | 回写进度 | manifest |

### 7.3 上下文包格式（交接契约，段落间无歧义的关键）
```json
{
  "intent": "replay-entity",
  "target": { "entity": "Lot", "stack": "python" },
  "context": {
    "spec": "<lot spec.md 全文>",
    "details": ["<bindsTo 的 detail 全文...>"],
    "preflight": { "gaps": ["缺事务边界","缺并发重试"], "tensions": [...] },
    "contracts": "<TransitionExecutor 契约摘要>",
    "manifest": {"specHash":"..."}
  },
  "constraints": "只改 src/python/，不动 specs/；完成后回写 manifest.impl.python",
  "outputExpected": ["src/python/lot.py", "manifest 更新"]
}
```

### 7.4 适配层接口（屏蔽不同 CLI 差异）
```ts
interface AgentCliAdapter {
  invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult>;
}
interface InvokeOpts {
  cwd: string;            // = 项目文件夹，项目隔离靠它（文件系统级）
  session?: SessionHandle;// 续聊时带 agentSessionId；不传=新会话
  outputFormat: 'stream-json' | 'ndjson';
}
// 实现：ZcodeAdapter（命令行调 zcode）、预留 MockAdapter（测试用，不真调）
```
- 命令模板（**已按 ZCode 官方文档校准**，详见附录 B.6）：
  `zcode --prompt <文本或@packet文件> --cwd <项目绝对路径> --mode yolo|plan --output-format stream-json --no-color [--resume <sessionId>]`
  - `--cwd` = 项目隔离依据（官方：会话归属+配置+技能发现都按它）
  - 新会话默认；续聊用 `--resume <id>`（**不用 `--continue`**，并发会错配）；sessionId 从返回 JSON `.sessionId` 读
  - 写类意图 `--mode yolo/edit`，只读问答 `--mode plan`
  - 安装 `npm i -g zcode`（⚠️ 非 `zcode-agent-cli`，同名无关工具）
- **上下文包写成文件传路径**，不塞命令行（包大、命令行有长度限制）。
- 让 CLI 输出 stream-json/ndjson，解析进度与结果；权限放开写文件但**限定在 cwd 内**。
- **执行是异步的**：网站发起→记录任务→CLI 完成回写源码(含 specHashAtGen 标记)+md→触发 refresh→网站刷新工作区。
- 提供 `MockAdapter`：单测与演示不依赖真实 CLI。

### 7.6 会话与项目隔离模型（"最后一幅拼图"）

**三层隔离，各自干净**：
- **项目之间 → 靠文件夹**。每次调 CLI，`cwd = 项目文件夹`，agent 文件读写天然被限制在该根；项目 = 文件夹 = cwd。
- **会话之间 → 靠 sessionId**。工作台维护 `sessions` 表。
- **任务之间 → 靠"默认新会话"**。

**核心判断：本架构里会话是"一次性的"，不是"长期的"。** 因为真相在文件里、每次上下文包自包含，agent 干每个任务所需信息都在本次文件+包里，不依赖"上次聊过啥"。所以：
- **会话可丢 = 红利**：卡住/上下文污染，直接开新的，零成本。状态都在文件，不在会话。
- **会话 ≠ 状态**：绝不把进度/实体状态往会话里塞。

**新开 vs 续聊判定规则**（默认新开）：
- 一律新会话：`replay-entity` / `gen-pseudo` / `gen-impl` / `lint-fix` / `resolve-tension` 等离散意图。
- 才续聊（resume）：① UI 交互式追问（聊天面板来回讨论）；② 单任务内部多轮且中间产物未落盘。
- 口诀：**所需信息已都在文件+能重拼上下文包 → 新会话；只依赖"本轮刚推理出、还没落盘"的东西 → 才续聊。** 落盘越彻底，越不需要长会话（正向循环）。

**sessions 表**（存 SQLite）：
```
sessions(id, projectId, agentSessionId, kind(task|chat),
         intent, entityName?, status(running|done|failed), createdAt, updatedAt)
```
- 新会话：不传 resume，CLI 返回 sessionId 存入 `agentSessionId`。
- 续聊：带 `agentSessionId` 调 resume。
- UI 可展示"本项目/本实体的历史对话列表"，点进去续。

**按项目的写锁**：agent 直接写源码，两个写类任务并发会打架 → **按项目加单飞写锁**（复用 refresh 锁思路）。只读问答可并发，写类排队。

> 会话只管对话连续性；一切持久状态走索引(SQLite)/detail/md。守住这条，架构才自洽。

### 7.5 验收标准（D5）
- [ ] 6 类意图均可封装为标准上下文包（有 schema 校验）。
- [ ] `ZcodeAdapter` 能真实调起 CLI（可配命令模板）；`MockAdapter` 可脱离 CLI 跑通流程。
- [ ] CLI 回写后，网站刷新能看到 manifest/代码变化。
- [ ] 上下文包含预检缺口（§4.4），使 CLI 明确知道 spec 缺什么。

---

## 8. D6 · 沙箱插槽（只读真相源 + 假数据）

### 8.1 铁律与定位（L4）
沙箱**只读**规格声明 + 用户输入的假数据，**绝不写回** md/manifest。
**准确定位**：它是**设计阶段的前端预览/辅助设计手段**，用来讨论交互、发现漏字段、当未来页面原型。**不是规则执行器、不是仿真、不进入验收链、不负责验证规格**。

> **为什么"不是仿真"**：工作台的 core 只有工具链逻辑（manifest/lint/hash/解析），**没有产物系统的业务规则可执行版本**——产物实现可能是 Java/Go/Python 微服务、多技术栈，规格里的 `route-walker` 只是 detail 中的**算法描述**，不是工作台里能跑的函数。故沙箱**不执行产物实现、不做业务判定**（状态机推进/乐观锁/一致性/事务），正确性裁判始终是 lint + 契约测试 + 重放实验（§4/§11）。

### 8.2 四个内置插槽（先做这 4 个，不做插件市场）

| 插槽 | 输入 | 输出 | 性质 |
|---|---|---|---|
| **能力预览器**（价值最高） | equipmentClass 选择 + 假属性 | 字段控件/可配参数/约束/状态色 | ✅ 声明式数据驱动 |
| **状态机模拟器** | 初始状态 + 事件序列 | 逐步高亮转移、显示拒绝/raises | ✅ 声明式数据驱动（状态表画图，非执行推进） |
| **算法演算器**（降级） | detail 算法步骤 + 假数据 | 按步骤的**示意 trace** | ⚠️ 示意脚本，**非仿真** |
| **并发冲突演示器**（降级） | 编排好的两命令时序 | 时序故事板、标冲突点 | ⚠️ 示意脚本，**视觉示意，非仿真** |

> 后两槽一律标注「**视觉示意，非仿真**」，禁止把预览结果当验收依据。

### 8.3 架构（消费规格数据，不执行产物实现）
- 每个插槽 = 独立前端组件，挂 `/sandbox/:slot`，按需加载。
- **数据来源**：§18 链路一——`/api/manifest/*` 查 SQLite 的结构化规格视图、UI detail 的**交互语义层**；要原文才读 md。**规则是"数据"，算法是"描述"**，前端只按声明画图。
- 假数据：组件内存 / sessionStorage，**不进 specs/、不进 index.db、不触发 refresh**。L4 靠"物理上不给写入口"保证。
- 沉淀路径：预览里满意的**可重放交互语义** → `revise-detail` 意图交 CLI 回真相源（§8.6 L3 显式动作，非自动）。

### 8.4 验收标准（D6）
- [ ] 四个插槽可独立打开、用假数据渲染出结果；后两槽有「视觉示意，非仿真」标注。
- [ ] 沙箱任何操作后，`git status` 显示 specs/ 无变更（证明零写入）。
- [ ] 状态机模拟器能按状态表演示一次「拒绝转移」并说明原因（数据驱动，非执行业务代码）。
- [ ] 并发演示器能展示编排好的 version 冲突时序故事板。
- [ ] 沙箱目录**无产物业务规则实现副本**（grep 校验）；`.steamer/sandbox/` 被 gitignore 且不在 refresh scan 白名单。

### 8.5 沙箱产物的复用：预览即前端参考（不违反 L4）

沙箱不只是「看一眼的游乐场」——**插槽里验证好的预览组件，本身就是未来真实前端页面的原型与参考实现**。这是一条「沙箱 → 前端」的复用路径，与 L4 零写入并不矛盾：复用发生在**组件代码层**（人把验证好的槽组件提炼/复制成目标页面），而非沙箱自动写真相源。

- **原型价值**：能力预览器验证过的「字段→控件」渲染、状态机模拟器验证过的「状态→颜色/转移」可视化，可直接作为目标系统对应页面的**交互与布局参考**，减少前端返工。
- **与 UI detail 的分工**：沙箱是 UI detail **呈现层的试验田**——在沙箱里用假数据把交互/布局试到满意，再把可重放的**交互语义**沉淀进 UI detail（走 `revise-detail` 意图，显式动作），框架相关的**呈现**实现则作为目标栈页面的起点。见 §14.4/§14.7。
- **自举**：沙箱槽组件与本项目自己的实体管理界面、状态机可视化编辑器（D3/D4）同源——同一套组件既服务工作台自身，也作为产物系统前端的参考实现。
- **边界（守 L4）**：沙箱复用是「代码/组件的单向提炼」，绝不反向自动写 specs/ 或 UI detail；呈现层绑定目标栈框架，重放时允许被重新诠释（§14.4），不追求跨栈字节级复用。

### 8.6 技术实现：双层（声明式渲染器 + agent 生成草稿逃生舱）

**核心分工**：该克制的是**真相源/规格**的表达力（要长期活、跨栈重放），**不是临时草稿**的表达力。声明式表达受限时，允许 agent 直接生成一段预览代码——但必须钉死它的身份，否则会污染架构。

**L1 声明式渲染器（约 80%，主路径）**
规格里可声明的数据（状态表 from/to/guard/raises、属性字段、UI 交互语义层的「字段→控件」「状态→语义色」、约束枚举）→ 一份**声明式槽配置**（输入控件 + 绑定哪份规格数据 + 怎么渲染），由**通用前端渲染器**解释执行，画表单/卡片/状态图/步骤条。零生成成本、不执行业务代码。

**L2 agent 生成预览草稿（约 20%，逃生舱）**
特殊可视化、动效、布局实验、并发时序故事板等声明式表达不了时，**允许 agent 生成一段前端预览代码**（HTML/Vue/TS 皆可）。给它一个明确的**第四类数据身份：scratch（临时草稿）**：

| 项 | 约定 |
|---|---|
| 存放 | `.steamer/sandbox/<name>/`，**gitignore**，带时间戳/会话标识，可随时清空 |
| 身份 | 一次性设计草稿；**不是**产物实现、不是 UI detail、不是重放输入、不参与任何判定 |
| 隔离 | `<iframe sandbox="allow-scripts">`（**不给 allow-same-origin**）→ 拿不到主应用权限、碰不到父页 DOM/localStorage |
| 通信 | 规格数据由主应用 **postMessage** 传入；预览代码**不直接读文件系统** |
| 生成 | 新增意图 `gen-preview`（§7.2）：封装「目标 spec + UI detail 交互语义层 + 目标栈 + 想看什么效果」→ 调 zcode → 输出约定圈死在 `.steamer/sandbox/<name>/`（符合 L3：只封装上下文+意图） |
| 前端 | 「预览位」列出当前草稿 → 打开/关闭/删除 → 可选「沉淀」 |

> 对比被否掉的旧方案：**不要**同构 core、**不要** Web Worker 跑业务算法、**不要**"前后端共用一份规则实现"。草稿只画效果、不碰业务规则，不需要那些重家伙。

**L3 沉淀（显式动作）**
预览满意后，把**可重放的交互语义**走 `revise-detail` 写回 UI detail；框架相关的呈现实现作为**目标前端页面起点**（§8.5）。草稿本身**不自动升级为资产**——想进真相源必须过这道显式的门。

**五条边界（防后人踩）**
1. **不进 git**：`.steamer/sandbox/` gitignore，协作时各自本地。
2. **不被 refresh 扫**：scan 白名单只含 `specs/ details/ architecture/ adr/ src/ assets/pdl/`，草稿目录**不在其中**（否则临时草稿被当真相源或被 zcode 读到）。
3. **不写文件**：iframe 无 fs 权限；agent 输出约定圈死在 `.steamer/sandbox/<name>/`。
4. **不做业务判定**：预览代码只画效果，不做状态机推进/乐观锁/一致性判断——那类判定属于产物实现，工作台没有可执行版本（§8.1）。
5. **标注非仿真**：尤其算法 trace / 并发时序故事板，避免被当验收依据。

> **与 §14.4 打通**：呈现层（框架相关、重放时允许被重新诠释）的具体载体就是这些草稿——重放时**不作为输入**，只作"目标栈页面长什么样"的参考。**草稿越自由，交互语义层越该克制**，两层互相成就。

---

## 9. 路由与页面汇总（网站信息架构）

| 路由 | 页面 | 对应交付 |
|---|---|---|
| `/progress` | 进度总览矩阵 | D1 |
| `/progress/:entity` | 单实体钻取 | D1 |
| `/progress/todo` | 待办聚合 | D1 |
| `/lint` | lint/预检结果（红黄绿+建议） | D2 |
| `/entities`,`/entities/:id/edit` | 实体编辑（diff确认） | D3 |
| `/state-machines/:id/visual` | 状态机可视化编辑 | D4 |
| `/sandbox/:slot` | 沙箱插槽 | D6 |
| 现有 19 路由 | 查看/文档/图 | 保留 |

顶栏新增全局状态：`实时/快照`、`N个stale`、`lint红黄绿计数`、`任务(CLI运行中)`。

---

## 10. 分阶段实施计划（给 agent 的执行顺序）

**Phase -1 — 工作台骨架与分层（最先做，奠定 L5）**
0. 建 `packages/{core,node,web,apps/{server,cli}}` 分层；`core/` 零框架零IO。定 `.steamer/` 项目内布局（资产提交 vs 机械产物 gitignore，见§1.1）。**"打开文件夹"单项目模型**（Recent Workspaces 式，非多项目管理），技术栈配置写入 `.steamer/config.json`（§13）。

**Phase 0 — 地基（P0，不依赖 LLM，先做）**
1. 定义 SQLite 索引 schema + 分片导出结构（§3.2/3.3）+ 稳定哈希工具（core/）。
2. 实现 `refresh` 引擎：全量扫描 specs/details/实现(读源码内 specHashAtGen) → 重建索引+导出分片；事务+WAL+单飞锁+tmp/rename 原子+确定性输出（§3.4）。
3. 实现 `/progress` 三视图（读 SQLite，双泳道）。
4. 实现 lint 规则层（§4.2，含 R-COV-02 前端缺口）+ `/lint` 页面。
5. 验收：D1、D2 验收项全过（含崩溃不留半成品、两次 refresh 字节一致）。

**Phase 1 — 闭环与执行器（P1）**
6. 收敛写入口 `mdWriter.ts` + diff 预览确认页（D3）。
7. 改造现有实体编辑走闭环。
8. 状态机可视化编辑器（D4，@vue-flow + elkjs）。
9. 意图封装器 + `AgentCliAdapter`（Zcode+Mock）+ 会话/sessions 表 + 项目cwd隔离 + 新开vs续聊（§7.4/7.6）+ 上下文包最小化(L7,§16)。
10. 验收：D3、D4、D5 验收项全过。

**Phase 2 — 沙箱与 UI detail（P2，附属能力，最后做）**
11. UI design detail 先落地：kind 维度 + 结构化YAML+叙述 + 交互语义/呈现分层 + 双泳道进度（§14）。
12. 沙箱 **L1 声明式渲染器**（§8.6）消费 UI detail 交互语义层；四个槽先做能力预览器 + 状态机模拟器，后两槽按"示意非仿真"降级实现。
13. 沙箱 **L2 草稿逃生舱**（可选实现）：`gen-preview` 意图 + iframe/postMessage 隔离 + `.steamer/sandbox/` gitignore + scan 白名单排除。
14. 验收：D6、UI detail、§8.6 验收项全过。

---

## 11. 全局验收（Definition of Done）

- [ ] **单一真相源**：全仓库写 specs/details 的入口仅 `mdWriter` 与 CLI；沙箱零写入（grep + git status 验证）。
- [ ] **进度可视**：任一实体的链路 5 段状态 + 同步态一目了然，stale 可自动识别。
- [ ] **闸门生效**：已知 2 处矛盾可被扫出；Lot 重放预检能报「缺事务边界」。
- [ ] **编辑不直写**：所有 GUI 编辑经 diff 确认才落盘。
- [ ] **执行器解耦**：不实现 agent，6 类意图可封装并经 CLI 适配层调起；Mock 可脱离真实 CLI 跑通。
- [ ] **沙箱安全**：沙箱操作不产生任何真相源变更。
- [ ] **可重放**：挑 Lot 用 `replay-entity` 意图，CLI 仅凭 spec+details 能生成另一语言实现并过契约测试（最终目标，允许首轮暴露缺口）。

---

## 12. 留给实现者的开放问题（需按实际 CLI 与仓库确认）

1. ~~manifest.json 位置~~ → 已定：`.steamer/index.db`(SQLite权威) + `.steamer/manifest/`(分片导出)，见 §3.2。
2. ~~zcode 真实命令模板与参数~~ **已按官方文档校准**（§7.4 / 附录 B.6）：`--prompt/--cwd/--mode/--output-format/--resume/--no-color`。仅剩 3 个实测细节待目标机确认（stream-json 里 sessionId 的具体事件位、guarded 模式可用性、超长 prompt 回退），均只影响 parseSessionId/config，不动接口。
3. 哈希规范化规则（换行/空格/键序）需统一，否则 sync 判定误报。
4. 契约测试契约摘要（喂给 CLI 的部分）的精简格式需定义。
5. 现有 web 是否已存在直写 md 的代码路径，需 grep 清点后逐一收敛到 mdWriter。
6. detail 摘要（§16 分层加载）的生成与存储格式（存 SQLite 某列 or 分片 JSON 字段）。

---

## 13. 工作台主流程：项目与会话模型（定位升级的核心）

> v2.3 起，本产品定位收敛为**单项目、随代码置于项目文件夹的辅助工作台**（L0），产物可以是任意业务系统。它**不是多项目管理中心**——像 VS Code「按文件夹打开」，一次只服务一个项目文件夹；与 agent CLI（zcode）对等操作同一份文件。

### 13.1 主流程（打开文件夹模型）
```
启动工作台
 → 打开文件夹（Recent Workspaces 式"最近打开"列表,非"项目管理器"）
 → 选定项目根(=cwd):
      · 首次(绿地): 可填描述 + 选技术栈/组件库/脚手架(AI推荐/留空后续补)
      · 已有代码/spec(棕地): 扫仓库导入 → 识别栈、扫实体、建首版索引
 → 进入 → 查看已有实体 → 从规格逐步推进（§3~§8）
```
**没有"新建项目向导 + 项目列表管理"这一层**；取而代之的是"打开一个文件夹"。技术栈等配置写入该项目 `.steamer/config.json`（进 git），随项目走。

### 13.2 双入口：工作台与 zcode 对等
因为 cwd=项目根、真相源同一份：
- **网页入口**：在工作台点按钮 → 后端封装意图+上下文包 → 调 zcode。
- **终端入口**：直接在项目文件夹敲 `zcode`，它读同样的 md、写同样的代码。
两者**看到和改动的是同一批文件**，视角完全一致。工作台不维护"自己的一套状态"，它只是真相源的又一个操作面。

### 13.3 项目自包含（可移植、可提交、可换机器）
- **带意图的资产**（`specs/ details/ architecture/ adr/ annotations.jsonl .steamer/config.json`）→ **进 git**，随项目走、可评审、长期存活。
- **纯派生/本地**（`.steamer/index.db shards/ sessions.db invocation.log`）→ **gitignore**，各机本地 refresh 重建，**跨人不需同步**（见 §19）。
- 心智：**`.git`（资产自包含要提交）+ VS Code（按文件夹打开）**，而**非 venv**（venv 整体可丢弃，此处真相源不可丢）。
- **全局仅存**："最近打开的文件夹"列表（Recent Workspaces）+ 全局设置。**不管理项目元数据**。

### 13.4 绿地 vs 棕地（同一套机制两个入口）
- **绿地(greenfield)**：空文件夹，从零建实体、写规格。
- **棕地(brownfield)**：已有代码/spec，工作台扫仓库导入 → 识别技术栈、扫出实体、建首版索引。
- **复用**：棕地导入引擎 = `steamer manifest refresh`（§3.4），同一机制两用途。

### 13.5 技术栈选择是"链路输入"不是"静态配置"
选的栈/组件库会：① 拼进每次上下文包（告诉 agent 目标栈）；② 决定 UI detail"呈现层"如何被目标栈诠释（§14）。

### 13.6 隔离速查
| 维度 | 隔离手段 |
|---|---|
| 项目之间 | 一个工作台实例服务一个文件夹；多项目=多实例/多窗口 |
| 会话之间 | sessionId（sessions 表，本地） |
| 任务之间 | 默认新会话（§7.6） |
| 并发写（本机） | 按项目单飞写锁（仅本地，跨人协调靠 git，见§19） |

---

## 14. UI design detail（把前端纳入可重放资产）

### 14.1 定位
不仅要重放后端逻辑，还要重放**前端**。否则换栈时前端仍要人肉重写，链路断一半。UI detail 把"界面/交互"变成规格资产。它不是"多加一类文件"，而是**扩展重放的定义与 manifest 维度**。

### 14.2 detail 的 kind 维度（显式分类）
detail 增加 `kind` 字段，区分消费方：
- `kind: behavior` —— 事务/并发/算法/事件载荷（系统正确性，用户不可见）→ 喂后端代码生成。
- `kind: ui` —— 呈现/交互/布局（可用性，用户可见）→ 喂前端代码生成。
- （预留 `kind: integration` —— 外部接口）。

同类可 `bindsTo` 同一实体；lint / 预检 / 覆盖率对两类**区别对待**。

### 14.3 UI detail 的内容：一半结构化、一半叙述
- **结构化（YAML 块，可驱动自动生成）**：字段展示(label/控件类型/格式/列表可见)、列表页(列序/可排序/过滤/默认排序)、状态→颜色标签映射、命令按钮(哪些 command 在什么状态暴露为按钮/是否二次确认)。
- **叙述（自由 md，讲设计意图）**：页面为何这样分块、交互为何这样设计、给什么角色看。

### 14.4 交互语义层 vs 呈现层（可重放边界）
- **交互语义层**（框架无关，可重放）：字段是单选、操作要确认、状态→语义色。→ 跨栈复用。
- **呈现层**（框架相关，重放时可被目标栈重诠释）：具体用什么组件、像素布局。→ 不追求跨栈字节级复用。
- **刻意限制表达力**：只描述可重放的交互语义 + 关键呈现决策，不追求像素级。与 DSL 态度一致。

> **自举闭环**：UI detail 的"字段→控件/列表列/状态色"恰好能驱动**本项目自己的实体管理界面**自动生成（dogfooding）。
>
> **沙箱即试验田**：UI detail 的呈现层先在各沙箱插槽（§8）里用假数据试到满意，再把可重放的交互语义沉淀进 UI detail——沙箱预览因此成为真实前端页面的参考实现（§8.5、§14.7）。

### 14.5 对 manifest / 预检的影响
- 进度矩阵扩为**前后端双泳道**：后端(spec|pseudo|impl|test|sync) + 前端(ui-detail|fe-impl|fe-test)。
- 重放预检增"前端缺口"维度（§4.4）。
- 覆盖率 R-PIPE-01 按双泳道统计；新增 R-COV-02 检查 UI detail 缺失。

### 14.6 验收标准（UI detail）
- [ ] detail 支持 `kind=behavior|ui`；UI detail 含结构化 YAML + 叙述两段。
- [ ] UI detail 能区分交互语义层与呈现层。
- [ ] 进度看板渲染前后端双泳道。
- [ ] 至少一个实体的 UI detail 能驱动生成一个简单列表页（自举验证）。

### 14.7 沙箱 ↔ UI detail 的关系（预览即参考）
- **沙箱（§8）是 UI detail 呈现层的试验田**：先在槽组件里用假数据把交互/布局试到满意。
- **沉淀是单向、显式的**：满意的**交互语义** → 走 `revise-detail` 意图写进 UI detail（可重放）；**呈现实现** → 作为目标栈前端页面的起点（框架相关）。沙箱本身零写入真相源（L4）。
- **复用即参考**：沙箱槽组件 = 目标系统前端页面的原型/参考实现，也是工作台自身界面（D3/D4）的同源组件（§8.5）。

---

---

## 15. 技术栈选型与分层约定（L5 落地）

### 15.1 选型结论（长周期、单人维护、本地优先工具）
| 层 | 选择 | 理由（按"长期稳定"标尺） |
|---|---|---|
| 运行时 | **Node LTS** | `node:sqlite`/`node:child_process` 官方内置；比 Bun 更稳（Bun 的 SQLite API 与 Node 不兼容） |
| 后端 | **Hono**（薄）+ `@hono/node-server` | 轻、类型好、内置 SSE(agent进度推送)；不用 NestJS(重) |
| 前端 | **Vue3 + Naive UI** | 组合式 API 心智轻；单人维护复杂度税低；React 的生态优势在此场景兑现不了 |
| 图表 | 复用 **elkjs** + 新增 **@vue-flow/core** | 状态机/流程可视化编辑 |
| diff | diff2html 或 Monaco Diff | GUI 编辑 diff 确认（§5） |
| 代码高亮 | shiki(只读) / Monaco(编辑) | spec/detail/伪代码查看 |
| 未来加壳 | **Tauri**（可选，终态） | 复用 Vue+Hono，双击即开；现在不做，心里有终态 |

> **选型标尺**：核心与框架解耦(L5) > 维护负担 > 契合度(文件/子进程/SQLite/SSE/图表) > 生态 longevity。真正的赌注押在"core 纯 TS 分层"，框架是可替换外壳。

### 15.2 分层结构（L5 强制：core 零框架依赖）
```
packages/
  core/        ← 纯 TS, 零框架零IO副作用: lint规则/manifest逻辑/哈希/spec解析/route-walker
                 （可单测, 可被 CLI/服务/桌面壳 任意复用 —— 真正资产）
  node/        ← Node侧适配: 文件读写/子进程spawn/SQLite （唯一碰 node: 内置模块处）
  web/         ← 前端(Vue3+NaiveUI)
  apps/
    server/    ← 薄HTTP层(Hono): 只路由转发, 不含业务逻辑
    cli/       ← 命令行入口(steamer manifest refresh / steamer intent ...)
```
**约束**：`core/` 不得 import 任何框架或 `node:*`；业务逻辑只在 core；Hono 换不换、套不套 Tauri，core 不动。

### 15.3 何时才真该换栈（触发条件）
- 核心逻辑与框架没分开、搅成一团 → 才做分层重构（这才是真风险）。
- 要卖给团队/招人维护 → 才认真评估 React+更主流后端。
- 要公网多租户 → 才重估后端量级。
当前一条都没踩到。

---

## 16. token 成本与上下文命中（L7 落地）

### 16.1 成本结构
一次调用计费 ≈ 输入token(大头) + 输出 + 缓存读取。因默认新会话，对话历史≈0，输入大头是**上下文包**。故省钱核心 = **把上下文包做小做准**（索引命中准→包小；糙→塞多浪费或塞少翻车）。

**澄清**：manifest/SQLite 索引**不进** agent 上下文（是给代码/看板消费的）；进上下文的是"目标实体 spec + bindsTo 的 detail"。故不存在"manifest 大导致 token 爆"。

### 16.2 索引命中 = 选片器（不是数据源）
SQLite 索引的角色是**快速定位这次任务要哪几个文件**：
```
意图:重放Lot → 查索引:Lot绑定哪些detail? → 只读这些md → 拼包(5-6文件) → 调CLI
```
命中质量直接决定包大小。靠 `bindsTo` 图遍历（1-2 跳），不全仓库搜索。

### 16.3 省 token 六招（按性价比）
1. **精确 bindsTo 选片**：只含目标 spec + bindsTo 直达 detail，不递归太深。
2. **分层加载**：每 detail 存一句话摘要(refresh生成存索引)；默认只放摘要+标题，按需展开全文。
3. **按意图裁剪注入深度**：replay-entity(全量)/gen-pseudo(不含ui)/lint-fix(只报错片段)/问答(摘要级)。不用万能大包。
4. **稳定系统头走缓存**：系统指令+目标栈说明字节级稳定放前面，吃 prompt caching（缓存读取远便宜）。
5. **UI 呈现层默认不注入**：重放后端逻辑不带呈现层；仅生成前端代码时带。
6. **限定输出**：只输出"改了哪些文件+diff摘要"，不复述大段代码。

### 16.4 可观测
`invocation_log(input_tokens, files_included, intent, entity, ...)` 每次调用记录，跑一段后看"哪类意图包太大"针对性优化。

### 16.5 成本量级预期
中等实体一次重放输入约 3-4K token（几分钱级）。要防的不是"单次贵"，是"无脑全量塞 12 实体×所有 detail"翻 10 倍。守住 §16.3 前两招，成本曲线平稳可控。

### 16.6 隐性成本提醒
- **失败重试=双倍钱**：上下文包给足给准，比事后重试便宜（做小≠做缺）。
- **会话可丢的隐性成本**：默认新会话每次重建上下文，无历史累积省钱；但换来确定性，对开发工具值得。同一实体连续多操作可短程续聊复用。
- **缓存失效**：系统头措辞别老微调，否则缓存白搭。

---

## 17. 架构设计层（architecture/ + adr/）—— 实体之上的跨实体结构决策

### 17.1 为什么是独立一层，而不是一类 detail
最早审查 spec 就发现：事务边界、跨聚合副作用、集成、部署这类东西**不属于任何单个实体**，硬塞进实体 detail 会重复且易矛盾（Lot 写一遍"我调 Equipment"、Equipment 写一遍"我被调"，迟早不一致）。它们是**跨实体的结构决策**，需要单一归属。故架构做成**与 specs/ 平级的独立目录**，实体只引用它（与 detail 的 bindsTo 机制对称）。

```
架构层 architecture/ + adr/       ← 跨实体: 模块/依赖/跨聚合交互/事务边界/集成/部署
   └─ 实体层 specs/                ← 聚合、状态机
        └─ detail behavior/ui      ← 单实体内规则/界面
```

### 17.2 架构层装什么（都做成一等资产、可重放）
- **模块/限界上下文划分**：实体归哪个模块；模块间依赖方向（谁可调谁，防环）。
- **跨聚合交互与事务边界**：Lot 改 Equipment、outbox、一致性、崩溃恢复——从实体 detail 上移到此处。
- **集成与外部接口**：对接的外部系统、消息/API（对应预留的 `kind: integration`）。
- **部署与运行时拓扑**：单机 SQLite 还是拆服务、进程模型。
- **ADR（架构决策记录，adr/）**：架构层的"论证半"——为什么选 outbox、为什么单机。与结构化半分开，同 detail 的"叙述半"一个道理。

### 17.3 格式：结构化(YAML/图) + 叙述(ADR) 两半
- 结构化半：`modules`（归属+依赖边）、`cross-aggregate`（交互+事务边界）、`integration`、`deployment` —— 可驱动重放的模块骨架生成、依赖图渲染。
- 叙述半：ADR，记"为什么"，供 agent 理解意图、供人追溯。

### 17.4 与其他部分的联动
- **进度矩阵加架构泳道**：`arch-design → arch-impl → arch-check`；架构也能"实现一半"（定义了模块但没实现集成层）。
- **上下文包加架构切片（L7 延伸）**：重放**跨实体**任务时，除目标实体外，带**相关**架构决策（事务边界/模块依赖），否则 agent 又瞎猜跨聚合怎么调。单实体任务可不带。
- **新 lint 规则**：R-ARCH-01~04（依赖成环、实体未归属模块、跨聚合交互无架构决策、跨聚合副作用缺事务边界声明），见 §4.2。
- **复用沙箱图能力**：模块依赖图、部署拓扑图直接用 D4/沙箱那套 @vue-flow 图渲染，架构图与状态图共用可视化底座。
- **实体关系图（新增视图，非新真相源）**：模块图是"上下文之间怎么依赖"，另需一张"**实体之间怎么关联**"的图。refresh 从 spec 的关联声明（逻辑外键/聚合引用）与 detail 的 `bindsTo` 派生 `relationEdges` 进 SQLite；前端 `/api/relations?context=` 渲染，**边按类型用不同线型区分**（不建物理约束下线型是唯一区分引用性质处），**只读**，要改关联走 diff 确认/`revise-detail`。`context` 参数取 `entityContext` 归属表做**视图过滤**，不触发 refresh、不写库、不与 L7 上下文包选片混用。见《UI 落地方案》§7.4、附录 A `parseRelations`。

### 17.5 验收标准（架构层）
- [ ] `architecture/` 存在 modules/cross-aggregate/integration/deployment 结构化文件 + `adr/` 决策记录。
- [ ] R-ARCH-01 能检出人为构造的模块依赖环。
- [ ] 跨聚合任务重放时，上下文包含相关架构切片（事务边界/依赖方向）。
- [ ] 进度看板渲染架构泳道；模块依赖图可 @vue-flow 渲染。
- [ ] `relationEdges` 由 refresh 从 spec/detail 派生（三类边可区分、排序稳定），实体关系图只读、可按上下文过滤，与模块图互补不合并。
- [ ] 实体详情第一屏为概览卡，下方为详细设计标签页；无第三级设计页路由。

---

## 18. 数据流与变更通知（三条链路 + 三个唯一）

本节把散落在 §3/§5/§7/§16 的数据流串成一条主干，回答三个实现时最容易搞混的问题：**后端怎么把 SQLite+md 返回前端、agent 怎么知道改哪份文件、前端怎么知道要更新**。核心是「三个唯一」锁死一致性。

### 18.0 三个唯一（先记这条，其余都是它的展开）

- **md 是唯一真相源**：人和 agent 只改 md（实现代码另算，但规格/进度真相在 md）。
- **refresh 是唯一写 SQLite 的**：别的进程/请求对 SQLite 只读；索引永远由 refresh 重建（L6）。
- **SSE 是唯一的前端变更推送通道**：前端不轮询磁盘，只认 SSE 的版本号广播（+ 兜底）。

### 18.1 链路一：后端解析 SQLite + md → 返回前端

**SQLite 与 md 不是「两份要合并的数据」，是「两种用途」，前端按场景分别消费：**

| 前端场景 | 数据源 | 原因 |
|---|---|---|
| 列表 / 看板 / 进度矩阵 / 过滤排序 | **只查 SQLite** | 要聚合、要快、要按状态筛，索引强项 |
| 单实体规则详情 / 伪代码 / 论证原文 | **读 md**（后端转 HTML+高亮） | 给人看真相源，保留原文 |

**桥接**：SQLite 存每个实体的 `specPath` / `detailPaths`；前端点进某实体，后端用索引里的路径读对应 md，拼成「结构化元数据(SQLite) + 原文内容(md)」的详情响应。

**解析时机**：md **不在每次请求现解析**，而是 **refresh 时解析一次、结构化结果落进 SQLite**（实体名/状态/转移/bindsTo）。请求时 SQLite 已是一等查询；md 原文只在「看原文」时才读文件。

**API 分两类**：
- `GET /api/manifest/*` → 查 SQLite，返回结构化 JSON（快）
- `GET /api/spec/:name`、`GET /api/detail/:path` → 读 md，返回原文+渲染（按需）

> 与 App.vue 现有「构建期快照 vs 实时工作区」切换同机制，只是数据源升级为 SQLite+md。

### 18.2 链路二：agent 怎么知道改哪份文件

**agent 不靠猜，靠 L7 上下文包里显式给定的文件清单。** 流程：

1. 前端点「重放 Lot」→ 后端按**意图**查 SQLite 的 bindsTo 图，算出「这次要动的文件」（Lot.spec.md + 相关 detail + 目标栈说明）。
2. 后端把**文件清单 + 各文件路径与内容**拼进上下文包（`packetAsFile`）。
3. CLI 以 `--cwd = 项目根` 启动，包内路径均为相对项目根的确定路径。
4. 意图里带明确指令：「只能改/新建这些文件」+ 输出约定。

**三层防坑（agent 新建文件 vs 改已有文件要分开看）**：
- **改已有文件**：由上下文包指死，agent 无需自行判断改哪个实体。
- **新建文件**（如 `src/impl/lot.ts`）：路径由**输出约定**圈定目录（如 `packages/impl/<entity>.ts`），使其可预测。
- **新建文件的登记**：agent 改完按附录 B 回写 `@specHash` 标记 → 触发 refresh → refresh 扫目录发现新文件并登记进 SQLite。

即：**已有文件包里指死 / 新建文件输出约定圈目录 / 新建文件由 refresh 事后发现登记**。agent 永远不需要「自己判断该改哪份」。

### 18.3 链路三：前端怎么知道要更新了

**两个触发源 + 一个兜底：**

- **A. 人在网站改**（实体编辑/状态机拖拽）：走 §5 diff 确认闭环 → CLI 改 md → 触发 refresh → SQLite 更新。前端是**主动方**，改完自己重新拉。
- **B. agent/CLI 后台改**（重放生成代码、修 spec）：前端**无法自动感知**（文件是 CLI 在磁盘改的）。解法：**refresh 完成后经 SSE 广播「manifest 版本变了」**，前端收到重新查 SQLite / 重读 md。这正是选 Hono（`streamSSE` 内置）的理由之一；App.vue 的「刷新工作区」按钮是它的手动版。
- **兜底**：SSE 断线/漏消息时，前端**每次窗口聚焦 / 手动刷新**比对 manifest 版本号，变了就更新（现有「实时/快照」切换 + 刷新按钮即此兜底）。

**一句话**：自己改的自己刷新 + agent 改的靠 SSE 推送 + 兜底靠版本号比对。

### 18.4 主干时序（一张图看懂）

```
          ┌───────── refresh（唯一写 SQLite）─────────┐
          │  扫md→解析→写SQLite    │  导出分片JSON      │
          ▼                         ▼                    ▼
   [md真相源] ◄─── agent改(包指死文件+cwd圈定)    [SQLite索引]◄──┐
      ▲   │                                            │        │
      │   └─ 读原文(看详情) ─► 后端 ─查结构化─► 前端看板/列表    │
      │                         ▲                      │        │
      └── 人改(diff确认→CLI) ───┘                      │        │
                         agent改完触发refresh ─► SSE推送 ─► 前端自动刷新
```

### 18.5 职责表（实现者对照）

| 关切 | 唯一负责 | 其他方只能 |
|---|---|---|
| 真相 | md | 人/agent 改它；refresh 读它 |
| 结构化索引 | SQLite（refresh 写） | 请求只读 |
| 前端更新推送 | SSE（版本广播） | 前端订阅 + 版本号兜底 |
| agent 定位文件 | 上下文包文件清单 + 输出约定 | agent 不自行判断 |

### 18.6 验收要点

- [ ] 看板/列表请求只查 SQLite，不扫 md；详情请求才读 md 原文。
- [ ] md 解析只发生在 refresh，请求路径不现解析 md。
- [ ] 除 refresh 外无任何代码路径写 SQLite（grep 校验唯一写入口）。
- [ ] agent 改的已有文件来自上下文包清单；新建文件落在输出约定目录。
- [ ] refresh 完成后广播 SSE 版本事件，前端收到即刷新；断线有版本号兜底。
- [ ] agent 新建文件经回写 @specHash → refresh 后被登记进索引。

---

## 19. 协作（预留，最后实现）

> 单机个人使用已完整可用。协作**现在只埋接缝、不实现**——但接缝必须现在埋对，否则将来开协作时被自己的设计堵死。核心结论：**协作的同步载体不是 SQLite，而是 git 里的 md 真相源**。

### 19.0 协作模型边界（先钉死）
- **只走 L-A（异步 git 骨干）**：各人本地干活，靠 git push/pull + PR 汇合，像代码协作。这契合"本地优先+文件即真相+CLI 执行"的定位。
- **L-B（实时协同/共享服务端/协同编辑/账号体系）明确不做**：会摧毁轻架构、要养服务器，与定位冲突。除非未来有强证据，否则不碰。

### 19.1 为什么"SQLite 提交不了"不是问题（关键认知）
SQLite（`.steamer/index.db`）是 **refresh 从真相源重建的本地派生索引（L6）**，本就 gitignore、跨人**不同步也无需同步**：
- A、B 各自的 index.db 本就不同——它们是各自的本地缓存/视图（像 pip cache、编辑器索引），谁也不需要别人的。
- **真正同步的是 md 真相源，靠 git**：A 改 Lot 规格 push → B pull → B 本地 refresh → B 的 index.db 自动重建出 A 的改动。**同步完成，但同步的是 md 不是 db。**
- 结论：**db 不同步是特性不是 bug；"同步 db"是伪需求，需要的是"每人 refresh 自己的库"**。

### 19.2 三种状态的同步方式（分清就不焦虑）
| 状态类型 | 存哪 | 跨人同步方式 | 进 git |
|---|---|---|---|
| 真相源（规格/决策/规则/负责人） | md + git 小文件 | **git（push/pull）** | ✅ 提交 |
| 派生索引（进度/状态/hash/覆盖率） | index.db | **不同步，各机本地 refresh 重建** | ❌ 忽略 |
| 共享权威快照（团队看板，可选） | CI 导出分片/静态页 | **CI 单点生成，只读分发** | 可选（CI 提交） |

### 19.3 "不同人负责不同实体"如何不打架
- **实体天然是分工边界**：一实体一文件（`specs/Lot.spec.md`）。A 负责 Lot、B 负责 Equipment → 改不同文件 → git 合并零冲突。**文件级隔离=天然认领边界**，优于"共享大数据库"。
- **共享规则（多实体共用的不变式/detail）才可能撞车**：单一归属 + PR 评审；或提到 `adr/` 让改动更慎重。
- **负责人记录进 md（不进 SQLite）**：实体 spec 的 frontmatter 加 `owner: @alice`，或仓库根 `OWNERS`（类 CODEOWNERS）。这是带意图资产，进 git 随 md 同步；SQLite 仅 refresh 时读入供看板显示，非权威。

### 19.4 团队共享进度看板（可选）
两种都不靠同步 db：
- **本地聚合**：每人 pull 最新 md 后 refresh，本地 index.db 自然含全项目进度（md 已拉齐），单机即可看全项目。
- **CI 权威快照**：如需团队共享权威看板，CI 每次合并后统一 refresh 一次，导出分片/静态页发布（与"分片可配置进 git 由 CI 生成"预留点一致）。**权威快照由 CI 单点产生，非各人 db 互相同步**。

### 19.5 现在就要埋的接缝（否则将来返工）
1. **备注存 JSONL，不存单 JSON**：`.steamer/annotations.jsonl`（一行一条）或 `annotations/<author>.jsonl`，按行追加合并友好；读写做"追加一行"，别"读整对象改字段写回"。备注已有 `author` 字段支撑。
2. **分片是否进 git 可配置**：单机进 git 供 diff；协作时切"分片不进 git / 由 CI 生成"，避免多人 refresh 的提交噪音与合并冲突。
3. **索引禁存机器相关绝对路径**：路径一律相对项目根，否则跨机合并即脏（L6 已隐含，现在就守）。
4. **锁仅本地**：单飞写锁只防本机并发；**跨人协调靠 git（先 push 优先，后 push 解决冲突）**，切勿把锁设计成"要跨机器"。
5. **生成产物路径稳定可预测**：输出约定固定生成文件路径，减少整文件挪动导致的假冲突。

### 19.6 推迟清单（现在完全不管）
账号/权限/服务端/实时协同（L-B）；冲突的语义级检测（v1 靠人 review PR）；跨人共享的备注"已解决/确认"状态同步。

### 19.7 验收要点（协作接缝）
- [ ] 真相源与 config 进 git；index.db/shards/sessions/log 被 gitignore。
- [ ] 备注为 JSONL 追加式，含 author；refresh 重建不冲掉备注。
- [ ] 索引内所有路径相对项目根，无绝对路径。
- [ ] 写锁标注"仅本地"，跨人协调由 git 承担（文档+代码注释）。
- [ ] 负责人可记于 spec frontmatter `owner` / `OWNERS`，看板仅展示不权威。

---

> **实现者须知**：本规格的铁律（§0）优先于任何实现便利。遇到「这样更快但可能双写/直写」的取舍，一律选守铁律的方案。宁可慢，不可破单一真相源。

---

## 附录索引（代码级细化，配套本规格使用）

本规格给出的是「做什么 + 验收标准」。以下两份附录把它细化到「怎么写」，agent 可直接据此编码：

| 附录 | 内容 | 对应主文档 | 何时用 |
|---|---|---|---|
| **附录 A · Phase 0 代码级落地** | SQLite 索引+分片 schema、稳定哈希工具、**refresh 引擎**(全量/事务/单飞锁/原子导出/确定性)、lint 规则判定逻辑、单测要点、自检清单 | §3(D1)+§4(D2)+§15 | 做 P0 时 |
| **附录 B · 意图与 CLI 调用** | 上下文包类型与构建器（预检缺口注入+**分层加载摘要**）、Lot→Python 样例、AgentCliAdapter、**会话/sessions/新开vs续聊**、ZcodeAdapter 命令模板、MockAdapter、runner/**回写源码hash触发refresh**、`baozi` 命令行入口、网站调用示例 | §7(D5)+§13+§16 | 做 P1 时 |

**三份文档的依赖顺序**：主规格（定边界与验收）→ 附录 A（P0 地基，不依赖 LLM，先做）→ 附录 B（P1 执行器，依赖 A 的索引/lint 产出预检缺口）。

**关键衔接点**：
- 附录 B 的 `buildPacket` 调用附录 A 的 `runLint` 产出 `preflight.gaps`，按 L7 最小化裁剪后喂给 CLI。
- 附录 B 的 `writeback` **只写源码内 `specHashAtGen` 标记**，然后触发附录 A 的 `refresh` 重建索引——CLI 不直接改 manifest（L6）。
- 主文档 §12 的开放问题，在附录里给出默认落地方案（哈希规范化见 A.3、命令模板见 B.6），仍按实际环境校准。

**v2.0 铁律速记**：L1 真相源唯一 · L2 网站不直写 · L3 不实现agent · L4 沙箱零写入 · **L5 核心与框架隔离** · **L6 真相源唯一被编辑/余皆派生** · **L7 上下文包最小化**。
