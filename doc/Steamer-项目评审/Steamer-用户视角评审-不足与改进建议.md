# Steamer 项目评审：不足与待改进项（用户视角）

> 评审日期：2026-12-19
> 评审基线：`main` @ `04438ff`，外加工作区未提交改动（X6 关系图迁移、`layoutStore` 等 6 个新文件 + 8 个修改文件）
> 评审立场：假设自己是一个刚拿到这个仓库、想用它管理自己项目的用户，同时兼顾"想给项目提 PR 的贡献者"视角

---

## 0. 怎么读这份文档

**级别定义**

| 级别 | 含义 |
|---|---|
| **P0** | 影响核心结论的正确性或安全。看板/lint 说的是错的、写回会丢数据、或本机服务可被越权调用。建议在继续做新功能之前先修 |
| **P1** | 明显影响可用性与可信度：功能不生效、常见写法出错、关键流程缺入口 |
| **P2** | 体验瑕疵、健壮性不足、工程卫生 |
| **P3** | 打磨项：文案、视觉细节、死代码 |

**证据类型**（每条问题都标注了是怎么得出的）

| 标注 | 含义 |
|---|---|
| 已复现 | 在示例项目的临时副本（仓库外）上用脚本 / HTTP / 浏览器实际跑出来了 |
| 实测 | 运行 `npm test` / `typecheck` / `build` 或对隔离实例发请求得到的数字 |
| 阅读 | 仅通过阅读代码得出，未单独运行验证（逻辑确定，但未构造场景） |

**评审方法**

1. 通读全部源码：`apps/server`、`apps/cli`、`packages/core`、`packages/node`、`packages/web`，以及 `doc/` 下 5 份设计文档、`TASKS.md`、示例项目、3 个测试文件。
2. 在仓库运行 `npm test`、`npm run typecheck`、`npm run build`。
3. 在仓库外写 3 段探测脚本，对示例项目的临时副本逐条复现可疑问题。
4. 用独立端口（4399）起了一个指向临时副本的隔离实例，做 HTTP 层检查和浏览器走查。

**局限**

- 本机 PATH 上没有 `zcode`，**真实 CLI 适配器这条路径没有实测**，只做了代码阅读。
- 没有安装 `vue-tsc`，`.vue` 文件的类型问题未量化（`.ts` 文件用严格模式单独检查是 0 错误）。
- 没有测大仓库下的性能（示例规模下所有读接口 3–6 ms，看不出问题）。

---

## 1. 结论先行

**一句话总评**：架构设计（md 唯一真相源、refresh 派生索引、diff 确认闭环、上下文包最小化）是清晰的，分层也执行得比较到位；但**实现层面有不少"界面说的"和"实际做的"不一致的地方**，其中若干条直接动摇这个工具最核心的两个承诺——"进度看得准"和"写回不丢东西"。另外仓库目前更像一个"能演示的 Phase 0 原型"，离"用户能拿真实项目上手"还差一段工程化距离。

**数量统计**（共 79 项）

| 级别 | 数量 | 集中在 |
|---|---|---|
| P0 | 11 | 进度判定、写回、刷新/锁、安全、CLI 设置 |
| P1 | 27 | 解析、lint 规则、AI 任务、首次使用体验、工程化基线 |
| P2 | 32 | 界面细节、健壮性、文档一致性 |
| P3 | 9 | 文案、视觉、死代码 |

**实际运行结果**

| 检查 | 结果 |
|---|---|
| `npm test` | 通过，45/45（layoutStore 6 + core 26 + node 13），1.8 s |
| `npm run typecheck` | 通过（但只覆盖 core/node/server/cli/tests，不含 web） |
| `npm run build` | 成功，约 11.6 s；产物 14 MB / 318 个文件，其中 JS 298 个 |
| 示例项目 lint | 红 0 / 黄 7 / 建议 2 / 信息 4 |
| 读接口延迟（示例规模） | 3–6 ms |

**最该先做的 10 件事**

1. 修进度矩阵"后端实现"列恒为红（B1）——首页第一眼就是错的。
2. 修 `applySpecPatch` 写回丢列、错替换章节（C1、C2）——"无损写回"是有损的。
3. 让 refresh 的失败不再被吞、残留锁能自愈（D1、D2）；修写锁过期阈值（D3）。
4. 实现文件归属改成显式声明或精确匹配（B2）；空跑不再盖 `@specHash`（B3）。
5. 堵上 `v-html` XSS（A1）和本地 API 的来源校验（A2）。
6. CLI 设置改为每次调用时读取（E1）——用户选了 `plan`，实际却在跑 `yolo`。
7. 加一个"刷新索引"按钮 + 文件监听（D4）；mock 模式在界面上明确标出（E3）。
8. 修 enum 解析（C3）和两条会误报的 lint 规则（F1、F2）。
9. 补 README、`engines`、把 web 纳入类型检查、加 CI（I1、I5、I8、G3）。
10. 把未提交的 X6 迁移提交，并同步 `TASKS.md` 和文档（J1、I3）。

---

## 2. 问题总览

| ID | 级别 | 问题 | 证据 |
|---|---|---|---|
| A1 | P0 | UI detail 呈现层未转义直接 `v-html`，存在存储型 XSS | 已复现 |
| A2 | P0 | 本地 API 不校验来源，网页可跨站提交 md 改动、触发 yolo 任务 | 已复现 |
| A3 | P1 | 写类意图默认 yolo、多数按钮无确认、任务无法取消、适配器缺失时静默回退 mock | 阅读 |
| A4 | P2 | `/api/settings` 不校验类型，垃圾数据原样落盘 | 已复现 |
| A5 | P2 | "打开文件夹"不校验，任意目录都会被创建 `.steamer/` | 阅读 |
| A6 | P3 | Markdown 链接不限制 scheme；非法编码路径返回 500 纯文本 | 已复现 |
| B1 | P0 | 进度矩阵"后端实现"列对所有有实现的实体恒显示红色"无" | 已复现 |
| B2 | P0 | 实现文件按文件名子串归属，会误归属并造成假 stale | 已复现 |
| B3 | P0 | 任务成功退出即盖 `@specHash`：空跑也变 synced，还会新建空实现文件 | 已复现 |
| B4 | P1 | 完整度靠源码里的手写注释自报，示例项目自身就是反例 | 阅读 |
| B5 | P1 | spec 用全文哈希：改个错别字、加个空行都会让实现变 stale | 已复现 |
| B6 | P1 | 每个 (side, stack) 只保留一个实现文件 | 阅读 |
| B7 | P2 | `src/` 根目录文件的 stack 被识别成文件名；`@test` 的 lastRunAt 恒为 1970 | 已复现 |
| B8 | P2 | 同名实体/同名 detail 静默覆盖；指向不存在实体的关系被静默丢弃且无提示 | 已复现 |
| B9 | P2 | `updatedAt` 实际是源文件最大 mtime，不是索引刷新时间 | 阅读 |
| C1 | P0 | `applySpecPatch` 写回会丢 side-effects / ref-kind / description 列和状态说明 | 已复现 |
| C2 | P0 | 章节标题"包含即匹配"，会替换错误的章节 | 已复现 |
| C3 | P1 | enum 单元格非方括号写法解析错误 | 已复现 |
| C4 | P1 | 同名 action 的转移：列表写法丢一条、表格写法报错、编辑器禁止 | 已复现 |
| C5 | P1 | 写回顺带做格式归一化；CRLF 文件被整体转成 LF 且预览里看不到 | 已复现 |
| C6 | P2 | 轻量 YAML 子集对块标量、多行流式列表、Tab 缩进静默解析错 | 已复现 |
| C7 | P2 | 属性只能改 4 列；实体级字段和 detail 元数据没有编辑界面 | 阅读 |
| C8 | P3 | 关系指向大小写不一致的实体名被丢弃；下划线文件名推断不理想 | 已复现 |
| D1 | P0 | refresh 内部异常被吞，失败和"被跳过"无法区分 | 已复现 |
| D2 | P0 | 进程崩溃残留锁文件后，之后所有刷新都静默跳过 | 已复现 |
| D3 | P0 | 写锁 120 s 过期判定小于任务 10 分钟超时，写任务可以并发 | 已复现 |
| D4 | P1 | 界面没有刷新入口，也没有文件监听 | 实测 |
| D5 | P2 | `openReadonlyDb` 失败时回退成读写并新建文件 | 已复现 |
| D6 | P3 | 实体改名后分片文件残留；有死代码 | 已复现 |
| D7 | P2 | 测试直接对示例目录执行 refresh，副作用落在工作区 | 阅读 |
| E1 | P0 | 设置页的 CLI 配置不生效（启动时从 cwd 读一次） | 已复现 |
| E2 | P1 | `argsTemplate` / `resumeFlag` / `sessionIdPath` 全项目无人读取 | 阅读 |
| E3 | P1 | mock 模式界面无任何提示，且会上报"已写入"但文件没变 | 已复现 |
| E4 | P1 | 未校验意图名，任意字符串都能发起任务 | 已复现 |
| E5 | P1 | `gen-impl` 包不含伪代码；tensions 未按实体过滤；filesIncluded 有假路径 | 已复现 |
| E6 | P1 | AI 按钮无法表达"想改什么"；detail 名称大小写错配 | 已复现 |
| E7 | P1 | 任务无法取消；崩溃后 running 会话永久残留 | 已复现 |
| E8 | P2 | "重跑"丢参数；"重置对话"只弹提示；"只修复"没有定义产物 | 已复现 |
| E9 | P2 | 上下文包不落盘，事后无法审计 | 阅读 |
| E10 | P2 | 真实 zcode 路径未在目标机验证；Windows 启动方式存疑；临时包文件不清理 | 阅读 |
| E11 | P3 | 每条日志开关一次 SQLite；估算 token 与实测混记 | 已复现 |
| F1 | P1 | R-ENUM-01：必填属性没有默认值就报错 | 已复现 |
| F2 | P1 | R-INV-01：字符串字面量和点路径被当成字段名 | 已复现 |
| F3 | P1 | 语义层是写死的启发式，confidence 是常量 | 阅读 |
| F4 | P1 | 预检的前端检查：四项全是空声明也能全部通过 | 已复现 |
| F5 | P2 | R-PIPE-01 对每个实体恒产生 info，计入"全部"却没有筛选项 | 已复现 |
| F6 | P2 | R-SYNC-01 在 lint 规则里改写 manifest | 阅读 |
| F7 | P3 | 规则口径与文档不一致 | 阅读 |
| G1 | P1 | detail / ADR / spec 的渲染视图把 frontmatter 当正文；detail 标题显示文件名 | 已复现 |
| G2 | P1 | lint 问题的目标链接会跳到不存在的实体 | 已复现 |
| G3 | P1 | 没有 README；`steamer` 命令不可用，但界面处处提示它 | 实测 |
| G4 | P1 | 没有新建实体/规格的入口和模板；没有全局搜索 | 阅读 |
| G5 | P2 | 实体概览卡负责人恒显示"? 未指派" | 已复现 |
| G6 | P2 | 备注不能改和删；作者恒为 `me` 且落到 gitignore 文件 | 已复现 |
| G7 | P2 | 多个控件是装饰性的：构建期快照、主题、零写入指示 | 阅读 |
| G8 | P2 | 有序列表不渲染；行内代码里会嵌套强调 | 已复现 |
| G9 | P2 | 视觉细节：标签竖排换行、边标签被遮挡、标签重叠、文案混英 | 已复现 |
| G10 | P2 | 术语密度高；页面标题不随路由变化 | 已复现 |
| G11 | P2 | 新增实体即整体回退自动布局；离开页面不提示未保存 | 阅读 |
| G12 | P2 | 最近工作区只在内存；打开文件夹只能手输路径 | 阅读 |
| G13 | P3 | 写死 `Lot` 默认值和 Lot#1 故事板；双句号 | 阅读 |
| G14 | P3 | 详情页没有在线编辑器 | 阅读 |
| H1 | P1 | CLI `lint` 永不非零退出；没有 `--help`；bin 指向 TS 源 | 阅读 |
| H2 | P2 | 启动脚本运算符优先级 bug；无优雅退出和端口占用提示 | 阅读 |
| H3 | P2 | 请求路径重复解析 md、全量扫描，与规格 §18.6 不符 | 阅读 |
| H4 | P2 | git 状态只看 `root/.git`，子目录项目显示"非 git 仓库" | 已复现 |
| H5 | P3 | API 层重复实现 core 逻辑；静态资源无缓存头 | 阅读 |
| I1 | P1 | web 包不在类型检查范围；没有 ESLint / Prettier / CI | 实测 |
| I2 | P1 | 构建产物 14 MB / 298 个 JS，主包 1.5 MB | 实测 |
| I3 | P2 | 两套图库并存（vue-flow + X6） | 阅读 |
| I4 | P2 | 测试没有 HTTP / CLI / Web 层，强耦合示例，缺负向用例 | 阅读 |
| I5 | P2 | 没有 `engines` / `packageManager`；依赖 `node:sqlite` | 阅读 |
| I6 | P2 | 死代码与未使用的导出较多 | 阅读 |
| I7 | P2 | 目录约定不可配置，棕地项目接入门槛高 | 阅读 |
| I8 | P3 | 缺 README / LICENSE / CHANGELOG / CONTRIBUTING / .editorconfig | 阅读 |
| J1 | P1 | `TASKS.md` 全部勾选但含未提交 WIP；旧机器路径；数字过期 | 阅读 |
| J2 | P1 | 规格文档内部自相矛盾 | 阅读 |
| J3 | P2 | 规格假设的"现有 studio 代码"不在本仓库；"已校准"未经验证 | 阅读 |
| J4 | P2 | 命名在文档与实现之间不一致 | 阅读 |

---

## 3. 分领域详述

### A. 安全与本地服务边界

#### A1 · 存储型 XSS：UI detail 呈现层未转义直接 `v-html` — P0 · 已复现

- **现象**：在任意一个 UI detail 的"呈现层"段落里写入一段带 `onerror` 的 `<img>`，打开对应实体的"界面设计"标签页，脚本即在 `http://127.0.0.1:4317` 源下执行（实测 `window.__steamerXss === 1`）。
- **位置**：`packages/web/src/views/entity/UiTab.vue:61`——`(d.layers?.presentation ?? '').replace(...)` 只去了标题和换行，没有做 HTML 转义就交给 `v-html`。
- **影响**：detail 内容来自用户手写或 AI 生成。"打开一个别人给的仓库 / 让 AI 起草 detail"是本工具的常规用法，而这段脚本运行在拥有全部本地 API 的源下——可以调 `/api/diff/commit` 改规格，也可以调 `/api/intent/*` 以 yolo 模式启动 agent。
- **建议**：呈现层改成和服务端一样的 Markdown 渲染（先转义再渲染），或至少 `esc()` 后再替换换行；给所有 `v-html` 加一层 DOMPurify 之类的兜底。

#### A2 · 本地 API 不校验来源 — P0 · 已复现

- **现象**：服务端对所有 POST 请求一律 `c.req.json()`，不看 `Content-Type`，也不校验 `Origin` / `Host`。实测用 `content-type: text/plain` + `Origin: http://evil.example` 向 `/api/diff/preview`、`/api/intent/*` 发请求，全部 200。
- **位置**：`apps/server/src/app.ts` 全文没有任何来源校验；`/api/diff/commit`（:530）、`/api/intent/:intent`（:550）、`/api/workspace/open`（:66）、`/api/annotations`（:424）。
- **影响**：`text/plain` 的 POST 属于浏览器不触发预检的"简单请求"。也就是说，只要 Steamer 在跑，浏览器里随便打开一个网页，就能往 `specs/`、`details/` 写文件，或者以 yolo 模式触发 agent。（PUT / DELETE 会被预检挡住，所以设置和布局接口暂时安全。）
- **建议**：加一个中间件：① 校验 `Origin`（存在时必须是本源）；② 写类接口强制 `Content-Type: application/json`；③ 可选加一个启动时生成、前端注入的本地 token。

#### A3 · 写类意图的安全默认值 — P1 · 阅读

- `defaultConfig()` 的默认值是 `adapter: 'zcode'`、`mode: 'yolo'`（`packages/node/src/projectConfig.ts:35-51`）。新项目第一次点 AI 按钮就是无人值守模式。
- 只有少数按钮带确认文案（`EntityDetail.vue:154`、`LintView.vue:205`）；"重放补齐""重放修复""让 AI 生成实现""只修复"等写类按钮点了就跑。
- 运行中的任务没有取消入口（全仓库没有 cancel/abort 相关代码），而 zcode 超时是 10 分钟。
- `runner.ts:99-104`：适配器名找不到时静默回退 mock，只在日志里留一行。用户以为在用真实 CLI，其实在跑演示。
- **建议**：默认 `plan` 或 `guarded`；写类意图统一弹一个"意图 / 目标 / 模式 / 将改哪些目录"的确认框；提供取消；适配器缺失直接报错。

#### A4 · `/api/settings` 不校验类型 — P2 · 已复现

- **现象**：`PUT {"cli":"garbage","theme":123,"stack":{"backend":42}}` 返回 200 并原样落盘，`cli` 对象里出现 `"0":"g","1":"a"…` 这样的键（`projectConfig.ts:53-59` 对字符串做了对象展开）。
- **建议**：用 zod / Valibot 定义 `ProjectConfig` schema，服务端拒绝不合法的 patch。

#### A5 · "打开文件夹"不校验 — P2 · 阅读

- `openWorkspace`（`apps/server/src/state.ts:32-41`）只检查"是个目录"，随后 `refresh()` 会 `mkdirSync(root/.steamer)`。误填 `C:\` 就会在盘符根目录留下 `.steamer/`。
- **建议**：要求目录里有 `specs/` 或 `.steamer/`，否则明确提示"这不是 Steamer 项目，是否初始化？"。

#### A6 · 其它 — P3

- `packages/core/src/markdown.ts:11`：链接 href 不限制 scheme，`[x](javascript:…)` 会原样进 `v-html`（需点击触发，风险低但该堵）。
- `app.ts:292`、`:635`、`:687`：`decodeURIComponent` 遇到非法编码直接抛错，返回纯文本 `Internal Server Error`。建议加 `app.onError` 统一返回 JSON 并记日志。

---

### B. 同步与进度判定（核心结论是否可信）

#### B1 · 进度矩阵"后端实现"列恒为红 — P0 · 已复现

- **现象**：首页"三泳道进度矩阵"里，Lot / Equipment / WorkOrder 的"后端实现"全部显示红色"无"。但同一行的标签写着 `complete`，鼠标悬停提示是 `src/python/lot.py · completeness=complete · sync=synced`。
- **原因**：`packages/web/src/views/progress/ProgressMatrix.vue:38`

  ```ts
  const worst = be.reduce((a, b) => (rank[a] <= rank[b] ? a : b), 'complete');
  ```

  `b` 是 `ImplRecord` 对象，应该是 `rank[b.completeness]`。`rank[b]` 是 `undefined`，比较恒为 false，reduce 返回一个对象，后面三个 `===` 字符串比较全部落空，最终 `return 'none'`。
- **影响**：这是用户打开工具看到的第一屏。"有代码 = 红"还和图例"无代码 → 红"直接矛盾。
- **建议**：改成 `rank[b.completeness]`；更好的做法是直接用服务端已经算好的 `r.completeness`（`/api/manifest/matrix` 已经返回），前端不要再算第四遍（同样的归并逻辑在 `app.ts:157`、`EntityDetail.vue:68`、`core/completeness.ts:30` 各有一份）。

#### B2 · 实现文件按文件名子串归属 — P0 · 已复现

- **现象**：`matchEntity`（`packages/core/src/refresh.ts:46-51`）用"文件名是否包含实体名（小写）"判断归属。实测：有 `Lot` 和 `Parking` 两个实体，`src/python/parking_slot.py` 带着 Parking 的 `@specHash`，结果它同时被算成 Lot 的实现，**Lot 被判为 stale（"spec 改于 impl 之后"）**，而 Lot 根本没有实现。
- **影响**：`Lot`/`slot`、`Order`/`reorder`、`User`/`end_user_report` 这类包含关系在真实项目里非常常见，直接产生假的 stale / done。这是 sync 判定的地基。
- **建议**：改为显式归属——文件头标记 `@entity Lot`（和 `@specHash` 放一起），或在 `config.json` 里配置 `implGlobs`；至少改成"词边界精确匹配"并对多命中报 lint。

#### B3 · 任务成功即盖 `@specHash` — P0 · 已复现

- **现象**：对没有任何实现的 `QualityCheck` 跑一次 `gen-impl`（mock，退出码 0，什么都没做）：

  ```
  新建文件 src/python/qualitycheck.py，内容只有：
  # @specHash 7d1f18715914eb33
  # src/python/qualitycheck.py
  执行后 QualityCheck sync: absent → done（synced）
  ```

- **位置**：`packages/node/src/agent/writeback.ts:51-60` 不看 CLI 实际改了什么，一律 `ensureSpecHashStamp`；`writeback.ts:9-18` 文件不存在时直接新建。
- **影响**："有代码 ≠ 同步，`@specHash` 是唯一判据"是这个工具的核心卖点。现在的实现等于"只要 agent 退出码是 0，就算同步"，判据可以被一次空跑伪造。
- **建议**：只在 CLI 确实修改/创建了目标文件时才盖章（用 `git status --porcelain` 或前后 mtime/hash 对比得到 `changedFiles`，`zcode.ts:83` 目前恒为 `[]`）；文件不存在时不要创建。

#### B4 · 完整度靠手写注释自报 — P1 · 阅读

- `completeness=complete` 的条件是源码里有 `@coverage …` 和 `@test total=N passed=N` 注释（`scan.ts:57-68`），全靠人手写。
- 示例项目自己就是反例：`examples/mes-project/src/python/lot.py:2-3` 声明覆盖 `CancelCreated,CancelInProduction` 且 `@test total=6 passed=6`，但类里只有 `start/pause/resume/complete` 四个方法，没有 cancel，也没发出任何事件；仓库里也不存在任何测试文件。
- **建议**：接入真实测试结果（解析 vitest / pytest 的 JUnit XML，自动写入 `.steamer/` 的元数据而不是源码注释），覆盖率和实现做静态核对。

#### B5 · spec 全文哈希过于敏感 — P1 · 已复现

| 改动 | hash |
|---|---|
| 原文 | c6d6c5c00f0942af |
| Notes 段落改一个标点 | 变化 → stale |
| frontmatter 加一个 tag | 变化 → stale |
| 多一个空行 | 变化 → stale |
| CRLF / 行尾空格 | 不变 |

- **影响**：修个错别字、加个标签，所有实现都变 stale。stale 一多用户就不看了，这个信号就废了。
- **建议**：对"语义部分"（Attributes / States / Transitions / Invariants / Relations）分别或整体计算哈希，写成 `@specHash`；备注类改动不触发 stale。

#### B6 · 每个栈只认一个实现文件 — P1 · 阅读

- `refresh.ts:113-133`：同一 `(side, stack)` 下多个文件只保留字典序最小的那个（注释写的是"路径最短"，代码不是）。真实实体常有 controller / service / repository / dto 多个文件，其余全被忽略，sync 和 completeness 只看一个文件。
- **建议**：`ImplRecord` 支持多文件，sync 取"任一文件 stale 即 stale"，completeness 做聚合。

#### B7 · 扫描细节 — P2 · 已复现

- `scan.ts:82-85`：stack 取 `path.split('/')[1]`。`src/lot.py`（直接放在 src 下）的 stack 被识别成 `"lot.py"`，而不是按扩展名推断。
- `scan.ts:67`：`lastRunAt: new Date(0).toISOString()`，所有测试时间都是 1970-01-01。
- **建议**：按扩展名推断 stack（`.py`→python，`.ts/.tsx`→ts，`.go`→go…）；`lastRunAt` 用文件 mtime 或真实测试时间。

#### B8 · 重名与悬空引用静默处理 — P2 · 已复现

- 两个 spec 都叫 `Order` → 索引里只剩 1 个（`refresh.ts:185` 直接赋值覆盖）；两个同名 detail 同理（`refresh.ts:66`）。14 条规则里没有一条检查跨文件的实体/detail 重名。
- 关系写 `to: order`（实际实体叫 `Order`）或 `to: GhostEntity`（不存在）→ 关系条数为 0，lint 问题数为 0（`relations.ts:19` 直接 `continue`）。
- **建议**：新增 R-DUP-02（实体名/detail 名重复，error）和 R-LINK-02（关系指向不存在实体，error），并在刷新日志里提示被丢弃的项。

#### B9 · `updatedAt` 语义 — P2 · 阅读

- `refresh.ts:189-200`：`manifest.updatedAt = 所有源文件的最大 mtime`，不是索引刷新时间。顶栏"更新于 X"容易让人以为索引是新的。建议拆成 `sourceUpdatedAt` 和 `indexedAt`。

---

### C. 解析与写回（"无损写回"是否有损）

#### C1 · `applySpecPatch` 写回丢数据 — P0 · 已复现

- **现象**：解析一份带额外列和说明的 spec，原样写回（不改任何内容）后：

  | 原文有 | 写回后 |
  |---|---|
  | Transitions 表的 `side-effects` 列 | 丢失 |
  | Attributes 表的 `ref-kind`、`description` 列 | 丢失 |
  | 状态行 `- Created (initial) -- 草稿，可编辑` 的说明 | 丢失 |

- **位置**：`packages/core/src/serialize.ts:27-31`（Attributes 固定 6 列）、`:43-47`（Transitions 固定 5 列，解析器明明读了 `side-effects`，`parse.ts:180`）、`:33-41`（States 只写 name 和 kind）。
- **影响**：状态机编辑器"应用到规格"、属性表"预览 diff 并提交"都会走这里。用户只要用过一次编辑器，规格里手写的额外信息就没了——而 diff 弹窗里这些行的变化混在正常改动里，不容易注意到。
- **建议**：写回时保留原表头，只更新已有列；或把解析模型补全（每行保留 `extra` 列）后再渲染。至少在 diff 弹窗里对"非本次编辑导致的行变化"做醒目提示。

#### C2 · 章节标题"包含即匹配" — P0 · 已复现

- **现象**：`sectionOf` / `findSection`（`parse.ts:77-101`、`serialize.ts:59-77`）用 `title.includes(name)` 找章节。spec 里若在 `## Transitions` 之前有一个 `## 状态转移图`（放 Mermaid 图的章节，很常见的写法），`applySpecPatch({ transitions })` 会**把"状态转移图"整节替换成新的 Transitions 表**，Mermaid 图被删，而真正的 `## Transitions` 表保持旧内容——文件里出现两张互相矛盾的转移表。
- **影响**：静默破坏用户手写的章节。
- **建议**：改成"标题等于或以 `name` 开头 + 精确同义词表"，找不到时追加新章节而不是模糊匹配；匹配到多个候选时拒绝并提示。

#### C3 · enum 单元格解析错误 — P1 · 已复现

| 单元格写法 | 解析结果 |
|---|---|
| `[Created, Done]` | `["Created","Done"]` |
| `Created \| Done` | `["Created","Created"]` |
| `Created, Done` | `["Created","Done","Created, Done"]` |
| `Created/Done` | `["Created/Done","Created","Done"]` |

- **位置**：`parse.ts:131`，`asArray(...).concat(...)` 把两种切分结果拼在一起。
- **建议**：先去方括号，再按 `[,，|/]` 统一切分、trim、去重。

#### C4 · 同名 action 的转移 — P1 · 已复现

- 列表写法 `- cancel: Created -> Closed` 和 `- cancel: Running -> Closed`：只解析出 1 条（`parse.ts:185` 按 action 去重；`:196` frontmatter 同理）。
- 表格写法能解析出 2 条，但 R-DUP-01 报 error"重名转移"（`rules.ts:256-260`）。
- 状态机编辑器以 action 作为边的 id（`StateMachineEditor.vue:138`），校验同样报错（`:49-52`），新增表单直接拒绝（`:261`）。
- **影响**：状态机里"同一个事件从多个状态出发"是常态（`cancel`、`reset`…）。示例项目被迫写成 `CancelCreated` / `CancelInProduction`，就是这个限制的直接后果。
- **建议**：转移的标识改为 `(from, action)`；解析器去重键、R-DUP-01、编辑器边 id、`StateSim` 的按钮 key 一起改。

#### C5 · 写回顺带做的"看不见的改动" — P1 · 已复现

- 格式归一化：只改一条转移，diff 里另一行的 `raises` 从 `LotCancelled` 变成 `[LotCancelled]`。
- 换行符：CRLF 文件（22 处 CRLF）提交后变成 0 处，而 diff 预览只显示 `+1 -0`（`serialize.ts:80` 先把 CRLF 规范化成 LF，`diff.ts:12-16` 比较时也规范化，所以预览看不出来）。
- **建议**：写回时保持原文件的换行符；归一化改动要么不做，要么在预览里单独列出"格式化变更 N 行"。

#### C6 · 轻量 YAML 子集的静默错误 — P2 · 已复现

| 输入 | 结果 |
|---|---|
| `notes: \|-` 块标量 | `{"notes":"\|-"}`，后面的键丢失 |
| 多行流式列表 `list: [\n a,\n b\n]` | `{"list":"["}` |
| Tab 缩进 | 第二个键丢失 |

- `packages/core/src/yaml.ts` 是手写的子集解析器，不支持 `|-`/`>-`、多行流式集合、锚点。写错时不报错，只是悄悄少数据。
- **建议**：core 保持零依赖的话，至少在遇到这些模式时返回警告并进 lint；或者允许 node 层用 `yaml` 包做一次交叉校验。

#### C7 · 编辑能力与规格不符 — P2 · 阅读

- 属性表只能改 name / type / required / default（`SpecTab.vue:86-103`），enum 和 ref 没有输入框，新增属性无法设置枚举和外键。
- owner / context / summary / version 没有编辑界面（`SpecPatch` 支持这 5 个字段，但没有表单）。
- 规格 §5.4 说 detail 的结构化元数据（status / bindsTo / raises…）"可编辑，走 diff 确认"，实现是"正文只读，编辑入口统一为让 AI 修订"（`DetailView.vue:81`）。

#### C8 · 命名推断 — P3 · 已复现

- `entityNameOf('specs/work_order.spec.md')` → `Work_order`（`parse.ts:11-15` 不处理下划线）。

---

### D. 刷新 / 锁 / 索引

#### D1 · refresh 内部异常被吞 — P0 · 已复现

- **现象**：`withRefreshLock` 里 `fn` 抛出的错误被 `.catch(() => {})` 吞掉（`packages/node/src/lock.ts:21-24`）。实测把 `index.db` 换成一个目录让 refresh 必然失败，`refresh()` 返回 `{refreshed:false, version:0}`，**不抛错**。
- **影响**：调用方无法区分"锁被占用，跳过"和"刷新崩了"。`/api/diff/commit` 会返回 `ok:true`；CLI 只打印 `refresh ok=false`；界面上索引版本不变但没有任何提示。注释写的是"errors are surfaced by caller separately"，实际没有。
- **建议**：锁封装把错误原样抛出（或返回 `{ skipped: true }` 与 `throw` 两种结果）；server 端 refresh 失败要返回 500 并在界面上标红"索引刷新失败"。

#### D2 · 残留锁文件导致永不刷新 — P0 · 已复现

- **现象**：`.steamer/.refresh.lock` 里写着一个不存在的 pid（模拟进程被 kill / 断电），连续两次 `refresh()` 都返回 `refreshed:false, version:0`，没有任何报错；手动删掉锁文件后恢复正常。
- **位置**：`lock.ts:8-29`，`withRefreshLock` 只 `openSync(..., 'wx')`，失败即跳过，不检查锁的年龄和 pid 是否存活（`withWriteLock` 有年龄检查，这里没有）。
- **影响**：一次崩溃之后，这个项目的索引就再也不更新了，直到用户自己发现并删掉一个隐藏文件。
- **建议**：锁文件里已经写了 pid——读出来检查进程是否存活；或加 mtime 过期判断（refresh 是亚秒级的，几秒钟就够）；跳过时要在界面和 CLI 上明确提示。

#### D3 · 写锁过期阈值 — P0 · 已复现

- **现象**：`withWriteLock` 的过期阈值默认 120 s（`lock.ts:40`），而 `runner.ts:148` 在整个 CLI 运行期间持锁，CLI 超时是 600 s。实测把阈值调小后：第一个任务还在跑，第二个写任务已经进入临界区。
- **影响**：任何超过 2 分钟的写类任务（LLM 任务普遍如此）都可能和后续任务并发写同一批文件，"写类意图串行"的保证不成立。
- **建议**：阈值与任务超时绑定（或改为 pid 存活检查）；同样用 pid 而不是 mtime。

#### D4 · 没有刷新入口，也没有文件监听 — P1 · 实测

- 全仓库没有 `POST /api/refresh`，界面上也没有刷新按钮（grep 确认）。索引只在四种时机更新：服务启动、提交 diff、任务回写、打开工作区。
- 但界面标着"实时工作区""索引已同步"，多处空状态文案让用户"运行 refresh"——在编辑器里改完 spec 回到浏览器，看到的还是旧数据。
- 规格 §3.4 明确"不监听自动刷"，§18.3 又说有"刷新工作区按钮是它的手动版"——按钮没有落地。
- **建议**：至少加一个手动刷新按钮；更好的是 `fs.watch` 监听 `specs/ details/ architecture/ adr/ src/ assets/` 做防抖刷新（L6 不变，仍然只有 refresh 写索引）。

#### D5 · 只读连接的回退 — P2 · 已复现

- `sqlite.ts:22-28`：`openReadonlyDb` 打开失败时回退成读写连接。实测对一个不存在的路径调用后，文件被创建了出来。"API 层一律只读"这条约束靠的是调用处的 `manifestExists` 判断，不是这个函数本身。

#### D6 · 分片残留与死代码 — P3 · 已复现

- 实体从 `QualityCheck` 改名为 `Inspection` 并刷新后，`.steamer/manifest/entities/QualityCheck.json` 仍然存在（`sqlite.ts:216-226` 只写不删）。
- `refreshRunner.ts:64` 的 `void getIndexVersion;` 没有意义。

#### D7 · 测试的副作用 — P2 · 阅读

- `tests/core.test.ts:329-331` 的 `beforeAll` 直接对 `examples/mes-project` 真实目录执行 `refresh`。每次 `npm test` 都会改写示例项目的 `.steamer/`（虽然是 gitignore 的），如果用户正开着这个项目，还会触发一次 SSE。建议和 `node.test.ts` 一样用临时副本。

---

### E. AI 任务与上下文包

#### E1 · 设置页的 CLI 配置不生效 — P0 · 已复现

- **现象**：把项目配置改成 `bin: custom-zcode-bin, mode: plan, timeoutMs: 5000, outputFormat: json`，已注册的 zcode 适配器实际参数仍是 `bin: zcode, mode: yolo, timeoutMs: 600000, outputFormat: stream-json`。
- **原因**：`packages/node/src/agent/index.ts:8-29` 的 `ensureDefaultAdapters()` 只在第一次调用时读一次 `readProjectConfig(process.cwd()).cli` 并缓存。问题有三层：
  1. 读的是**进程工作目录**而不是当前工作区（从仓库根 `--project examples/mes-project` 启动时，读到的是仓库根的配置）；
  2. 只读一次，设置页保存后不生效；
  3. `runner.ts:108` 调用时又把 `outputFormat` 写死成 `'stream-json'`。
- **影响**：用户为了安全把模式改成 `plan`，实际跑的是 `yolo`。这比"不生效"更糟。
- **建议**：每次 `invoke` 时按当前工作区读配置构造参数；设置页保存后立即生效；提供"测试连接"按钮。

#### E2 · 三个设置项无人读取 — P1 · 阅读

- `argsTemplate`、`resumeFlag`、`sessionIdPath` 在设置页可以编辑（`SettingsView.vue:118-129`），但全项目没有任何代码读取它们（`zcode.ts` 把参数写死了）。要么实现模板化，要么从界面和文档里删掉。

#### E3 · mock 模式没有提示，且会上报"已写入" — P1 · 已复现

- 示例项目默认 `adapter: "mock"`。界面上没有任何"当前为演示模式"的标识，只有日志里的 `[mock]` 前缀。
- mock 适配器把 `outputExpected` 直接当作 `changedFiles` 返回（`mock.ts:47-49`）。实测 `gen-pseudo` 任务上报 `written: ["…", "assets/pdl/Lot.pdl.md"]`，但文件内容完全没变。
- **影响**：新用户照着示例点了一圈 AI 按钮，每个任务都"已完成"，token 数字也有，但项目里什么都没发生，也没有任何地方告诉他这是演示。
- **建议**：顶栏常驻"演示模式（mock）"徽标；mock 不要上报未真实写入的文件。

#### E4 · 未校验意图名 — P1 · 已复现

- `POST /api/intent/this-is-not-an-intent` 返回 200，任务创建并"完成"。`app.ts:551` 只是 `as Intent` 强转，`types.ts:17` 的 `isIntent()` 没有任何调用方。真实适配器下，这会以 yolo 模式启动 agent，约束文本是"只按约束执行"，期望产出为空。

#### E5 · 上下文包内容问题 — P1 · 已复现

- `gen-impl` 的包里**没有伪代码**（`packet.ts` 从不读 `assets/pdl/`）。规格 §7.2 写的是"伪代码 + 契约测试契约 → 生成实现"，现在"规格 → 伪代码 → 实现"这条链在包这一层是断开的。
- `preflight.tensions` 没按实体过滤（`packet.ts:96`）：给 Lot 的包里带的是 WorkOrder 的张力 `wo-overproduction`。
- `filesIncluded` 里有 `adr/ADR-001`（真实文件是 `adr/ADR-001-outbox.md`，而且 ADR 正文根本没进包，尽管标着 `level: 'full'`）和 `Lot`（这是一条备注的 ref，不是文件）。
- **建议**：`gen-impl` / `replay-entity` 带上 PDL 全文；tensions 按 `bindsTo` 过滤；`filesIncluded` 只放真实路径；ADR 要么真的带上全文，要么别标 full。

#### E6 · AI 按钮无法表达"想改什么" — P1 · 已复现

- 所有 `IntentButton` 都没有输入框（只有 gen-preview 有 `effectWish`）。点"让 AI 修订 detail"，agent 收到的全部信息是"修订 detail X，保留为什么的论证，标 status"——不知道要改什么。
- "沉淀到 UI detail"（`SandboxView.vue:128-135`）同样不带草稿内容，也不带当时填的效果描述，AI 无从知道要沉淀什么。
- 名称错配：待办面板传的是 `${r.name}-ui`（`TodoPanel.vue:66`，得到 `Lot-ui`），真实 detail 叫 `lot-ui`。实测约束文本是"修订 detail Lot-ui"，期望产物是 `details/Lot-ui.detail.md`——真实适配器下很可能新建出一个大小写错误的文件。
- "让 AI 新增 detail" 固定指向 `<entity>-new`（`EntityDetail.vue:273`），第二次点就是覆盖。

#### E7 · 任务生命周期 — P1 · 已复现

- 没有取消。启动后只能等它结束或超时（最长 10 分钟，yolo 模式）。
- 服务崩溃/重启后，`status='running'` 的会话永远留在那里。实测写入一条 running 会话后，"运行中任务"计数从 0 变 1，再也不会回落（`sessions.ts:183-189`）。
- 超时被 kill 时日志只有 `执行失败：exit=null`，没有"超时"字样（`zcode.ts:75`）。

#### E8 · 任务页的几个按钮 — P2 · 已复现

- "重跑"只带 `entity` 和写死的 `stack: 'python'`（`TaskCard.vue:31-41`），detail / path / effectWish 全丢。"重跑一个修订 detail 的任务"会变成另一个任务。
- "重置对话"只弹一条提示，不做任何事。
- "只修复 R-SYNC-01"：`lint-fix` 没有定义产物（`outputFor` 为空），回写也不处理它。实测点击后任务"已完成"，警告仍在。R-SYNC-01 的正确处理是重放或重新盖章，不是让 AI"修复"。

#### E9 · 上下文包不可审计 — P2 · 阅读

- 包只在内存里构建后传给 CLI，`sessions.db` 只存了文件名列表和 token 估算。事后看不到"到底给 AI 发了什么"。建议每个任务落一份 `packet.json` 并在任务详情页可查看。

#### E10 · 真实 zcode 路径 — P2 · 阅读

- 附录 B.12 自己列的 3 个"待目标机实测"项（sessionId 在 stream-json 的位置、guarded 是否可用、超长 prompt 回退）在仓库里找不到任何验证记录；本机 PATH 上没有 `zcode`，我也无法验证。
- `zcode.ts:53` 用 `shell: false` spawn。Windows 上 npm 全局安装的命令通常是 `.cmd` 垫片，Node 对 `.cmd` 要求 `shell: true`，否则报 ENOENT/EINVAL。未验证，但值得在 Windows 上实测一次。
- `zcode.ts:33-34` 每次运行在系统临时目录新建一个 `steamer-*/packet.json`，从不清理——里面是项目的规格内容。
- 界面上没有"检测 CLI"的入口，用户不知道 `zcode` 装没装、登录没登录。

#### E11 · 其它 — P3

- `sessions.ts:94-100`：每写一行日志就打开一次 SQLite（含 3 条 `CREATE TABLE IF NOT EXISTS`），流式日志时是同步阻塞的。
- `runner.ts:115`：拿不到真实用量时直接把估算值记成 `input_tokens`，统计里两种来源混在一起。

---

### F. Lint 与预检

#### F1 · R-ENUM-01 把"必填且无默认值"判为 error — P1 · 已复现

- `| lotId | string | true |  |  |  |` 这种最常见的 ID 字段写法会报 `必填属性缺默认值: lotId`（`rules.ts:232-235`）。必填字段本来就不该有默认值；规格 §4.2 写的是"枚举字段取值合法、必填非空"。
- 示例项目里所有属性的 `required` 都是 `false`，看起来就是为了绕开这条规则。
- **建议**：改成"required 的字段默认值必须为空"、"enum 字段的默认值必须在枚举内"。

#### F2 · R-INV-01 把字面量和路径当成字段 — P1 · 已复现

- `status != "Draft"` → 报"不变式引用不存在字段: Draft"；`sum(items.price) <= total` → 报 `items`、`price` 两个错（`rules.ts:9-21`）。
- 代码上方注释写着"跳过字符串字面量内"，实际没有这段逻辑。
- **建议**：先去掉引号内的内容再提取标识符；支持 `a.b` 路径（只校验根标识符）；未知标识符降为 warn。

#### F3 · 语义层是写死的 — P1 · 阅读

- `semantic.ts` 的 S-AMBIG-01 只匹配字面量 `isFinal` + `覆盖/override`（`:25`），这是示例项目专用的规则；S-CONTRA-01 对任何带 `tension` 的 detail 都输出，confidence 是常量 `0.82` / `0.66` / `0.55`。
- 界面上显示"confidence 0.82"，看起来像模型给出的置信度，实际是硬编码。规格 §4.3 说语义层"调 LLM"，`lint-semantic` 意图存在但没有任何流程消费它的结果。
- **建议**：要么接入 LLM 并标注来源，要么在界面上把这部分明确标成"离线启发式（演示）"，去掉伪置信度。

#### F4 · 预检的前端检查可以被空声明骗过 — P1 · 已复现

- UI detail 的语义层写成 `fields: []` / `states: {}` / `commands: []` / `list: {}`，预检前端组六项全部 ✓（`preflight.ts:62-67` 只用正则找关键字）。另有一项恒为 ✓（`:72`）。
- **建议**：解析 YAML 后检查结构（`fields` 非空、`states` 覆盖 spec 的全部状态、`commands` 覆盖全部转移），而不是对文本做关键字搜索。

#### F5 · R-PIPE-01 的噪音 — P2 · 已复现

- 每个实体恒产生一条 info 级"pipeline 覆盖 x/5 段"。lint 页"全部 15"里包含这些 info，但筛选按钮只有红/黄/建议（合计 11），4 条 info 没有对应入口。侧栏徽标和统计卡也不计 info。
- **建议**：把 R-PIPE-01 从"问题"里拿出来，放到实体卡的覆盖率展示；或者给 info 加筛选项。

#### F6 · R-SYNC-01 不是纯函数 — P2 · 阅读

- `rules.ts:134-138` 在规则执行过程中直接改写 `ctx.manifest.entities` 的 sync 状态。`TASKS.md` 说"14 条纯函数"，这条不是。

#### F7 · 规则口径与文档不一致 — P3 · 阅读

- R-LINK-01：文档是"bindsTo 指向的 detail 文件存在"，实现是"bindsTo 指向的实体 spec 存在"。R-ARCH-03：文档是"对照 adr/"，实现是对照 `crossAggregate` 声明。

---

### G. 界面与交互

#### G1 · 渲染视图把 frontmatter 当正文 — P1 · 已复现

- detail 页（默认"渲染视图"）、ADR 页、spec 的"渲染预览"，开头都显示一段 `name: … title: … status: … ---`（`app.ts:285`、`:304`、`:479` 直接 `renderMarkdown(raw)`，`markdown.ts` 不识别 frontmatter）。两个 `---` 被渲染成两条水平线。
- detail 页的大标题显示的是 `lot-pricing-and-flow`（文件名），而不是 frontmatter 的 `title`——`/api/detail/*` 的响应里没有 `title` 字段（`app.ts:301-305`），`DetailView.vue:51` 只能回退到 name。
- **建议**：`renderMarkdown` 先剥离 frontmatter；detail 响应补上 `title`（解析器目前取的是正文第一个 H1，也应优先取 frontmatter 的 `title`）。

#### G2 · lint 问题的目标链接跳错 — P1 · 已复现

- 所有问题的目标都链到 `/entity/${entity 或 target 的第一段}`（`LintView.vue:98-100`、`:139`）。实测点 R-LINK-01 的 `details/ghost-ui`，跳到 `/entity/GhostEntity`，显示"实体不存在"。模块级问题（`module:A→B→A`）同理。
- **建议**：按 target 类型路由——`details/…` 去 `/detail/…`，`module:…` 去 `/architecture`，`WorkOrder.impl.…` 去 `/entity/WorkOrder?tab=impl`。

#### G3 · 首次使用 — P1 · 实测

- 仓库根没有 README。唯一的运行说明在 `TASKS.md`，里面写的是旧机器的路径 `F:\Projects\Steamer\.tools\node-v22.21.1-win-x64`（本仓库在 `H:\`，且 `.tools/` 不入库）。
- `steamer` 命令并不存在（`bin` 指向 `./src/index.ts`，包是 `private`）。但进度看板空状态、设置页"本地 CLI 命令"、规格文档都在说 `steamer init` / `steamer refresh`。实际能用的是 `npm run refresh` 或 `npx tsx apps/cli/src/index.ts …`。
- **建议**：写一份 README（是什么 / 5 分钟上手 / 目录约定 / 常见问题）；把 CLI 真正打包出来（`tsdown` 或 `esbuild` 产出 `bin/steamer.js`），或者把界面文案改成实际可用的命令。

#### G4 · 缺少创建入口 — P1 · 阅读

- 没有新建实体、新建 detail、新建 ADR 的入口，也没有 spec 模板。新用户得自己知道要建 `specs/X.spec.md` 并写出解析器认得的表格格式。`steamer init` 只生成 `config.json`，不建目录骨架，也不往 `.gitignore` 加条目。
- 全局没有搜索（只有 detail 列表有一个关键词过滤），实体多了只能靠肉眼找。

#### G5 · 负责人不显示 — P2 · 已复现

- 实体概览卡恒显示"? 未指派"，Lot 的 spec 里明明写着 `owner: "@alice"`。`EntityDetail.vue:177` 用的是 `data.owner`，但接口返回的是 `overview.owner` / `entity.owner`。

#### G6 · 备注系统 — P2 · 已复现

- 界面添加备注时作者写死为 `'me'`（`LintView.vue:51`、`EntityDetail.vue:85`），备注被写进 `.steamer/annotations/me.jsonl`——这是 gitignore 的。也就是说**界面上写的备注不会随仓库走**，换台机器就没了；而卡片标题写的是"人工备注（annotations.jsonl）"，规格 §13.3 说它"进 git，随项目走、可评审"。
- 备注只能追加，不能修改、不能删除、不能标记"已解决"（`Annotation` 类型里有 `updatedAt`，没有任何代码使用）。写错一个字就只能去手改 JSONL。

#### G7 · 装饰性控件 — P2 · 阅读

| 控件 | 实际行为 |
|---|---|
| 顶栏"实时工作区 / 构建期快照" | 只切换一条横幅文案和一个圆点颜色，数据照常随 SSE 刷新 |
| 设置页"主题：深色（预留）" | 保存了但没有任何地方应用 |
| 侧栏"沙箱零写入保证" | 圆点颜色跟的是草稿数量（有草稿时绿色），和"零写入"是否成立无关 |
| 侧栏"索引已同步 · vN" | SSE 断开时只是圆点变黄，文字不变；也不反映磁盘文件是否比索引新 |
| 顶栏"项目根 = cwd" | 固定文案，项目根完全可以不是 cwd |

- 这些是从旧项目（规格 §1.3 提到的"现有 web(studio)"）沿用来的视觉元素，功能没有一起迁过来。建议要么实现，要么删掉。

#### G8 · Markdown 渲染能力 — P2 · 已复现

- 有序列表（`1. … 2. …`）被渲染成一段话。示例里的"算法步骤"在渲染视图下就是一整段，而算法演算器又恰恰是从原文里提取编号步骤的——同一个文件两种读法不一致。
- 行内代码里的 `*` 会被当成强调：`` `a*b*c` `` 渲染出 `<code>a<em>b</em>c</code>`。
- 不支持嵌套列表、引用、图片。

#### G9 · 视觉细节 — P2 · 已复现（1440×900）

- 设计预览"能力预览器"：输入框右侧的"只读""*必填"被挤成竖排（`只` / `读` 各占一行）。
- 状态机编辑器：相邻节点间的边绕成自环状，边标签被节点盖住（Resume 的 guard 只露出 `[equipmen…]`）。
- 架构设计：成环的两条边的"成环"标签叠在一起。
- 进度矩阵：列标题"规格 伪代码 后端实现 契约测试"挤在一起，而 sync 列很宽。
- diff 弹窗：`Files changed (1)`、`CHANGED` 是英文，其余是中文。
- 并发演示器底部文案出现"。。"（摘要自带句号，模板又加了一个）。

#### G10 · 术语与标题 — P2 · 已复现

- 界面里大量内部术语：L1 / L2、`bindsTo 直达选片`、`rules/* → ctx 纯函数`、`X6 渲染 · elkjs 自动布局`、`数据来自 SQLite 索引`、`每格一个状态点（颜色+形状+tooltip）`。这些是给实现者看的话，不是给用户看的。
- 浏览器标签页标题在所有页面都是"Steamer（蒸笼）· 开发工作台"，`router` 没有设置 `document.title`。
- 输错 URL 会被兜底路由重定向到 `/progress`（`router.ts:25`），没有 404 页。

#### G11 · 关系图布局 — P2 · 阅读

- `RelationGraphX6.vue:379-386`：只要出现一个没有保存坐标的节点（新增实体、切换上下文筛选），整张图回退到自动布局，用户手动摆好的位置全部作废。建议只给缺失的节点计算位置。
- 未保存提示只在 `beforeunload` 上生效；在应用内点侧栏离开，布局改动直接丢失。

#### G12 · 工作区 — P2 · 阅读

- "最近打开的文件夹"只存在内存里（`state.ts:9-12`），重启即失。
- 打开文件夹只能在一个文本框里手输绝对路径，没有目录选择器。

#### G13 · 写死的示例内容 — P3 · 阅读

- `SandboxView.vue:17`、`LintView.vue:86` 默认选中 `Lot`；`ConcurrencyStory.vue:20-27` 的整个故事板写的是"读取 Lot#1，version = 1"，选任何实体都是这段。

#### G14 · 没有在线编辑器 — P3 · 阅读

- 改 detail 里的一个错别字都得离开工具。写入口（`/api/diff/*`）是现成的，加一个"编辑原文 → diff 确认"成本不高。

---

### H. 服务端与 CLI

#### H1 · CLI — P1 · 阅读

- `lint` 命令无论有多少 error 都以 0 退出（`apps/cli/src/index.ts:60-75`），没法当 CI 门禁用。
- 没有 `--help`、`--version`；不支持的 `--key=value` 写法；参数解析是手写的，`args` 变量算完就 `void` 掉了（`:18-22`、`:104`）。
- bin 指向 TS 源文件，离开 `tsx` 跑不起来。

#### H2 · 启动 — P2 · 阅读

- `apps/server/src/index.ts:14`：`cwd + '/specs' ? cwd : ''`——`+` 优先级高于 `?:`，这个表达式恒等于 `cwd`，第三个候选分支从来没有按预期工作（碰巧结果差别不大）。
- 先 refresh 再监听端口；没有 `SIGINT` 处理；端口被占用时没有友好提示。

#### H3 · 请求路径上的重复工作 — P2 · 阅读

- 规格 §18.6 要求"md 解析只发生在 refresh，请求路径不现解析 md"。实现：`/api/spec/:name` 每次重新 `parseSpecFile`（`app.ts:284`）；`/api/detail/*` 同理；`/api/preflight/:entity` 每次调用 `buildLintContext` → **全量扫描并解析整个项目**（`app.ts:419`）；`buildPacket` 每次跑一遍完整 lint（`packet.ts:89`）；`/api/manifest/entity/:name` 为了找一个 spec 把全部 spec 读出来（`app.ts:169`）。
- 示例规模下只有几毫秒，但这是 O(项目大小) 的请求路径，项目一大每次点击预检都会卡。

#### H4 · git 状态判断 — P2 · 已复现

- `app.ts:662` 用 `existsSync(root + '/.git')` 判断。示例项目在 Steamer 仓库的子目录里，于是侧栏一直显示"非 git 仓库"，"沙箱零写入保证"那一行也不出现。monorepo 子目录、git worktree（`.git` 是文件）都会误判。应该用 `git rev-parse --show-toplevel`。

#### H5 · 其它 — P3

- API 层重复实现了 core 的逻辑：`rollupEntityCompleteness`（`app.ts:157`）、环检测 DFS（`app.ts:447-458`）。
- 静态资源没有 `cache-control` / `etag`；带 hash 的文件名可以 `immutable`。

---

### I. 工程化与质量

#### I1 · 类型检查与代码规范 — P1 · 实测

- `tsconfig.json:22` 的 `include` 不含 `packages/web`，`npm run typecheck` 检查不到前端；也没装 `vue-tsc`，`.vue` 文件完全没有类型检查（web 的 `.ts` 文件我用严格模式单独跑了，0 错误，说明只是没纳入）。
- 没有 ESLint、Prettier、EditorConfig、任何 CI 配置。

#### I2 · 构建产物 — P1 · 实测

| 产物 | 大小 |
|---|---|
| 入口 `index-*.js` | 1,525 kB（gzip 429 kB） |
| `graphLayout-*.js`（elkjs 全量） | 1,436 kB（gzip 439 kB） |
| `view-*.js`（X6） | 561 kB |
| shiki `wasm` | 622 kB |
| `emacs-lisp-*.js`、`cpp-*.js` 等与本工具无关的语言包 | 805 kB、698 kB … |

- 合计 14 MB、298 个 JS 文件。原因：`main.ts:7` 的 `app.use(naive)` 全量注册 naive-ui；`highlight.ts` 用的是 `shiki` 完整包（应该用 `shiki/core` + 按需 `import('shiki/langs/xxx.mjs')`）；`vite.config.ts:22` 把 `chunkSizeWarningLimit` 调到 3000 把警告压掉了。本地工具对首屏没那么敏感，但 298 个文件和被压掉的警告值得处理。

#### I3 · 两套图库 — P2 · 阅读

- 未提交的改动把实体关系图和模块依赖图迁到了 `@antv/x6` + `@antv/x6-vue-shape`，状态机编辑器还是 `@vue-flow/core`。两套都在包里。《UI 落地方案》§7.4 要求"同底座"。建议二选一，并把 `TASKS.md` 7.4 的依赖清单、《落地方案》§10 的"依赖仅新增 …"一起更新。

#### I4 · 测试 — P2 · 阅读

- 现有 45 个用例覆盖了 core 和 node 的主干，质量不错（确定性、原子性、锁、全链路）。
- 缺口：没有任何 HTTP 层测试（路由、校验、错误处理）、CLI 测试、Web 组件测试；强耦合示例内容（`expect(lot.owner).toBe('@alice')`）；几乎没有负向用例（本文的 P0 里有 9 条可以各写成一个回归测试）；写锁测试只等了 60 ms，覆盖不到过期逻辑。

#### I5 · 运行环境声明 — P2 · 阅读

- 依赖 `node:sqlite`（需要 Node ≥ 22.13），但 `package.json` 没有 `engines`，也没有 `packageManager`；运行时不做版本检查。`TASKS.md` 说的便携 Node 在 `.tools/` 里，不入库。

#### I6 · 死代码与未使用的导出 — P2 · 阅读

- `typedClient`（`client.ts:5`，号称类型化客户端，实际全用的是 `any` 版 `apiGet`）、`semanticPlaceholder`、`withRefreshLockStrict`、`ensureSteamerDb`、`preflightFor`、`readSpecText`、`detailToSummary`、`getSessionRow`、`timestampOf`、`stampSpecHashContent`（这个还有 bug：`scan.ts:105` 用 `/\.py$/.test(content)` 判断的是内容不是路径）。
- `packet.ts:73-74` 的 `specFile`、`mdWriter.ts:59` 的 `willStale`、`TodoPanel.vue:59-62` 的空分支、`parse.ts:17-22` 两个分支相同的 `capitalize`、`parse.ts:60-62` 没用的 `rows`。
- `rules.ts:16` 的注释"跳过字符串字面量内"对应的逻辑不存在。

#### I7 · 目录约定不可配置 — P2 · 阅读

- `specs/`、`details/`、`architecture/`、`adr/`、`src/`、`assets/pdl/` 全部写死在 `scan.ts:71-96`。真实项目常见的是 `lib/`、`app/`、`internal/`、`packages/*`、`docs/architecture/adr/`。规格 §13.4 说棕地项目"扫仓库导入"，现在只能靠调整目录结构来适配工具。

#### I8 · 仓库基础文件 — P3

- 缺 README、LICENSE、CHANGELOG、CONTRIBUTING、`.editorconfig`、`.nvmrc`。`TASKS.md` 文件头有 BOM。

---

### J. 文档与交接

#### J1 · `TASKS.md` — P1 · 阅读

- 所有条目都是 `[x]`，但工作区有 14 个文件的未提交改动（X6 迁移 + `layoutStore` + 新测试），清单里没有任何对应条目。
- 第 80 行写"39/39（core 26 + node 13）"，实际是 45 个；第 87 行的依赖清单没有 X6。
- 第 7、94 行是另一台机器的绝对路径。

#### J2 · 规格文档内部矛盾 — P1 · 阅读

| 主题 | 文档 A 处 | 文档 B 处 | 实现 |
|---|---|---|---|
| 分片是否进 git | §1.1"✗忽略" | §3.6"分片已进 git"；§19.5"可配置" | 忽略，不可配置 |
| 备注是否提交 | §1.1、§13.3"★提交" | §3.7"存 `.steamer/`" | 带 author 的落到 gitignore |
| detail 元数据可否在 GUI 编辑 | §5.4"✅ 可编辑" | — | 不可编辑 |
| md 解析时机 | §18.6"只发生在 refresh" | — | 请求路径现解析（H3） |
| 命令名 | §0.1 `steamer refresh` | 附录 B `steamer manifest refresh` | `manifest refresh` |
| 分片目录 | §1.1 `.steamer/shards/` | §12 `.steamer/manifest/` | `manifest/` |

- 文档里所有验收项都还是 `- [ ]`，`TASKS.md` 里全部 `[x]`，两边没有对上。

#### J3 · 规格的前提假设 — P2 · 阅读

- §1.3 说"现有 web(studio) 已有 19 条路由、TransitionExecutor 契约测试骨架…本规格是在其上增补"。这个仓库是全新实现，那些代码不在这里——所以"契约测试闸门"只剩源码里的 `@test` 注释，"刷新工作区按钮"也没有落地（G7 里的装饰性控件同源）。
- "zcode 参数已按官方文档校准"在文档里出现 6 次，但 B.12 的三个待验证项没有记录任何验证结果。

#### J4 · 命名 — P2

- 包名 `@steamer/*`、命令 `steamer`、目录 `.steamer/` 一致，但 §0.1 表格里"目录 `.steamer/`（目录 `.steamer/`）"是改名的残留；附录 A 标题"9 条纯函数规则"、正文 14 条。

---

## 4. 设计层面的建议（不是缺陷，是值得讨论的方向）

1. **同步判据**：从"全文哈希"走向"分节语义哈希"（B5），从"文件名子串"走向"显式声明"（B2），从"退出码 0 即盖章"走向"确实改动才盖章"（B3）。这三条决定了 sync 这个核心信号是否可信。
2. **转移标识**：`(from, action)` 而不是全局唯一的 action（C4）。
3. **测试与覆盖率**：接真实测试运行器的输出，而不是手写注释（B4）。
4. **索引更新**：手动刷新按钮 + 防抖的文件监听。L6（只有 refresh 写索引）不受影响。
5. **适配器**：配置每次调用时读取；默认 `plan`；写类意图统一确认；可取消；"检测 CLI"。
6. **语义层**：要么真接 LLM 并标注来源，要么明确叫"启发式"，不要用常量 confidence。
7. **备注与布局**：备注落到可提交的文件并提供作者设置；关系图布局可以导出到一个可提交的路径（现在在 gitignore 的 `.steamer/layout/` 里，手动摆的布局无法共享）。
8. **打包**：把 CLI 真正打出来（单一可执行入口），README 写清 Node 版本要求。

---

## 5. 做得好的地方 / 已验证没有问题的点

- **分层执行到位**：`packages/core` 确实零 IO、零框架；`node` 层是唯一的 IO 边界；API 层只读索引。写入口白名单（`mdWriter.ts:12-20`，仅 `specs/ details/ architecture/ adr/` 下的 md/json，拒绝 `..`）实测有效。
- **确定性重建**有测试保证（同一输入字节级一致、版本递增）。
- **diff 确认弹窗**体验完整：级联影响、增删统计、diff2html 渲染，取消后文件确实未变（实测）。
- **沙箱隔离**：iframe `sandbox="allow-scripts"`，没有 `allow-same-origin`。
- **路径穿越防护**有效（`/assets/..%2F..%2Fpackage.json` 返回 403）。
- **`layoutStore`**（未提交的新代码）写得细致：坐标范围校验、`__proto__` 等危险 key 过滤、版本不符回退，并配了 6 个测试。
- **X6 关系图**视觉效果好：节点色条、编号边标签、关系卡片面板，重复挂载不报错。
- **"unknown 不瞎判完成"**的语义设计是诚实的（`decideCompleteness` 的四态）。
- 文档把"铁律"写得很清楚，`nav.ts` 等落地点和文档对得上。
- 以下曾怀疑有问题、实测正常的点：状态机属性面板的 guard / raises 输入（曾怀疑每键 trim 导致无法输入空格和逗号，实测正常）；示例规模下所有读接口 3–6 ms。

---

## 6. 建议的改进路线

**第 1 步 · 止血（P0，11 项）**

| 顺序 | 事项 | 涉及 |
|---|---|---|
| 1 | `ProgressMatrix.vue:38` 一行修复 | B1 |
| 2 | `lock.ts`：错误透传、pid/过期检查、写锁阈值 | D1、D2、D3 |
| 3 | `serialize.ts`：保留列与说明、精确章节匹配、保持换行符 | C1、C2、C5 |
| 4 | `writeback.ts`：有真实改动才盖章、不新建文件 | B3 |
| 5 | `UiTab.vue:61` 转义；`app.ts` 加 Origin / Content-Type 校验 | A1、A2 |
| 6 | `agent/index.ts` 改为每次调用读配置 | E1 |
| 7 | `refresh.ts` 的 `matchEntity` 改精确匹配 | B2 |

每一条都可以先补一个失败的测试再修。

**第 2 步 · 可用性（P1）**

- 刷新按钮 + 文件监听（D4）；mock 模式徽标（E3）；意图名校验（E4）；任务取消与残留清理（E7）。
- enum 解析（C3）、R-ENUM-01 / R-INV-01（F1、F2）、预检结构化检查（F4）。
- frontmatter 剥离与 detail 标题（G1）；lint 链接路由（G2）；负责人显示（G5）。
- README + 可用的 CLI（G3、H1）；web 纳入类型检查 + CI（I1）。

**第 3 步 · 工程化基线（P2）**

- 构建拆包（I2）、图库二选一（I3）、测试补 HTTP/CLI 层和负向用例（I4）、`engines`（I5）、清死代码（I6）、目录可配置（I7）。
- 提交当前 WIP，同步 `TASKS.md` 和文档中的矛盾点（J1、J2）。

**第 4 步 · 设计演进**

- 第 4 节列的 8 个方向。

---

## 附录 A · 复现方法摘录

所有脚本都在仓库外运行，对 `examples/mes-project` 的临时副本操作，不改动仓库。

```ts
// B2：parking_slot.py 被算成 Lot 的实现，Lot 变 stale
// specs/Lot.spec.md + specs/Parking.spec.md
// src/python/parking_slot.py: "# @specHash <Parking spec 的 hash>"
await refresh(root); loadManifest(root).entities.Lot.sync.state; // "stale"

// D2：残留锁
writeFileSync(root + '/.steamer/.refresh.lock', '424242');
await refresh(root); // { refreshed: false, version: 0 }，不抛错

// E1：CLI 设置不生效
writeProjectConfig(root, { cli: { bin: 'custom-zcode-bin', mode: 'plan' } });
getAdapter('zcode').opt; // { bin: 'zcode', mode: 'yolo', ... }

// C3：enum
parseSpecFile({ path: 'x', content: '… | status | enum | false | Created | Done |  |  |' }).attributes[0].enum;
// ["Created","Created"]

// F4：空声明通过预检
computePreflight({ manifest, entity: 'Lot', specs }).items.filter(i => i.group === 'frontend');
// 全部 ok: true
```

```bash
# A2：跨站简单请求
curl -X POST -H 'content-type: text/plain' -H 'Origin: http://evil.example' \
  --data-binary '{"path":"specs/Lot.spec.md","content":"…"}' http://127.0.0.1:4317/api/diff/preview
# 200

# A1：在任一 UI detail 的"## 呈现层"下加一行 <img src=x onerror="window.__steamerXss=1">
# 打开 /entity/<Name>?tab=ui，控制台执行 window.__steamerXss → 1
```

## 附录 B · 评审环境

| 项 | 值 |
|---|---|
| 系统 | Windows 10.0.26300 |
| Node / npm | v24.15.0 / 11.12.1 |
| TypeScript / Vite / vitest | 5.9.3 / 5.4.21 / 2.1.9 |
| 关键依赖版本 | vue 3.5.47 · naive-ui 2.45.3 · hono 4.13.27 · @antv/x6 3.1.8 · @vue-flow/core 1.48.1 · elkjs 0.9.3 · shiki 1.29.2 |
| 隔离实例 | `PORT=4399 npx tsx apps/server/src/index.ts --project <临时副本>` |
| 评审后仓库状态 | `git status` 与评审前一致；无新增已跟踪或未跟踪文件 |
