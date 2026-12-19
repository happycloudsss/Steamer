# Steamer 用户视角评审 · 第二版：复验结果与新一版建议

> **评审对象**：`修改方案与完成情况.md` 对应的代码改动（工作区未提交改动：59 个文件，+2933 / −1143，另有 13 个新文件）。
> **上一版**：`Steamer-用户视角评审-不足与改进建议.md`（79 项）。本文沿用其编号 **A1–J4**，新增问题编号 **N1、N2…**。
> **评审日期**：2026-12-19 ｜ **环境**：Windows 10.0.26300、Node v24.15.0、npm 11.12.1、本机 PATH 上没有 `zcode`。
> **评级口径**（与上一版一致）：**P0** 必须立即修（数据/安全/主流程不可用）· **P1** 下一迭代内修 · **P2** 排期 · **P3** 有空再做。
> **证据标记**：**【实测】** 本机用脚本或浏览器复现过 · **【代码】** 读代码得出、未单独实测 · **【延期】** 报告已声明本轮不做。

---

## 0. 怎么读这份文档

- 想知道**能不能信报告**：看 §1 和 §2。
- 想知道**这一轮新出了什么问题、怎么修**：看 §3。
- 想知道**上一轮 79 条现在各自什么状态**：看 §4 的逐条复验表。
- 想知道**接下来怎么走**：看 §5（延期项风险）、§6（设计建议）、§7（路线）。

**这次是怎么验的**（和上一版一样的纪律，不轻信报告）：

1. 通读全部 diff（core / node / agent / server / cli / web / 测试 / README）。
2. `npm test`（86/86 通过）、`npm run typecheck`（通过）、`npm run build`（成功，11.3s）。
3. 在仓库外复制一份示例项目，用探测脚本逐条复现上一轮的 P0/P1（纯函数层、node 层、AI 任务层各一个脚本，假 CLI 代替真实 zcode）。
4. 起一个独立端口 4399 的隔离实例（指向那份临时副本），`curl` 验 API，再用浏览器以用户身份把新功能走一遍。
5. 结束后停掉实例、删除临时目录；仓库工作区与开始时逐行一致（只新增了本文）。

**没有验证的东西**：真实 `zcode` CLI 的参数协议（本机没装，也没有官方文档可对照）；F7（规则口径与设计文档是否一致）；H5 中的“重复实现”；J2–J4 只做了抽查。其余结论都有实测或代码依据，文中逐条标明。

---

## 1. 结论先行

### 1.1 一句话结论

**这一轮方向是对的、工作量是实的，但“已修复”的成色参差**：上一轮 11 条 P0 里 **6 条彻底修好**（A1、B1、D1、D2、D3、E1），另外 5 条（A2、B2、B3、C1、C2）的原症状确实消失了，却留下了新的尾巴；更值得注意的是，本轮改动**新引入了 2 条 P0、6 条 P1**——其中两条 P0（同名 spec 让索引停摆、Windows 下调不起真实 CLI）都落在“主流程能不能用”上。

### 1.2 数字

| 维度 | 结果 |
|---|---|
| 上一轮 P0（11 条） | **彻底修复 6**：A1、B1、D1、D2、D3、E1 ｜ **原症状消失但留有新问题 5**：A2→N7、B2→N9、B3→N4/N10、C1→N11、C2→N5 |
| 上一轮全部 79 条 | 已修复 **37** ｜ 部分修复/未达预期 **17** ｜ 未修好 **2**（E10、F1）｜ 未处理 **14** ｜ 延期 **8** ｜ 未复验 **1**（F7） |
| 本轮新问题 | **P0 × 2**、**P1 × 6**、P2 × 13、P3 × 16 |
| 报告与实际不符 | **12 处**（见 §2） |
| 测试 / 类型 / 构建 | 86 tests 通过；typecheck 通过；build 成功 |
| 构建体积 | 没变：dist 14 MB、299 个 JS；最大 chunk `graphLayout` 1964 kB、`index` 1492 kB |

### 1.3 这一轮确实做好的地方（都已实测）

- **XSS 修干净了**：呈现层不再 `v-html` 裸插；Markdown 渲染器会转义原始 HTML、链接只放行 http/https/mailto（`javascript:`、`data:`、`file:` 全部降级为纯文本）。
- **进度矩阵不再“后端实现恒红”**：Lot=完成、WorkOrder=进行中、QualityCheck=未开始、Equipment=未知，悬停还能看到各实现的统计。
- **Transitions 写回基本无损**：给 Lot 加一条转移，diff 只有 +1 行；额外列（side-effects、description）、CRLF、BOM 都保留；状态机编辑器拖端口连线 → diff 确认 → 落盘，整条链路顺手。
- **锁的三条全修好**：死 pid 自愈、活 pid 跳过、写锁过期阈值 15 分钟（实测 16 分钟回收、14 分钟不回收）。
- **取消与孤儿会话**：运行中的任务点“取消任务”→ 已取消；重启后残留的 running 会话自动标成“已中断”。
- **Mock 诚实了**：顶栏有“Mock 模式”芯片和横幅；日志明说“预期产物（演示模式仅记录，不写入磁盘）”，也不再偷偷盖 `@specHash`、不再凭空建文件。
- **刷新入口、lint 筛选与跳转**：顶栏“刷新索引”；lint 页“全部 13 = 红 0 + 黄 7 + 建议 2 + 信息 4”；目标链接能落到正确实体和标签页。
- **CLI 可用性**：`--help`、`--version`、`--key=value`；`lint` 有 error 时退出码 1（实测）；未知意图退出码 2。
- **图形栈统一到 X6**：实体关系图（关系卡片 + 保存布局 + 离开确认）、模块依赖图、状态机编辑器都是 X6，`@vue-flow/core` 已移除。
- **设置校验**：8 种非法 patch 全部被校验函数拒绝（API 上抽查 2 种返回 400 且不落盘）；打开非 Steamer 目录有明确中文提示。
- **文档与工程**：根 `README.md`、`engines.node >= 22.13`、带 hash 的静态资源长缓存、页面标题随路由变化、404 页。

### 1.4 最该先做的 10 件事

| # | 事项 | 级别 | 编号 |
|---|---|---|---|
| 1 | refresh 不再因一份同名 spec 整体失败；重复实体进 lint（R-DUP-02 可见）并给出文件路径 | P0 | N1 |
| 2 | Windows 下能调起真实 CLI：不走 shell、`.cmd` 垫片解析成 `node + 入口`、prompt 只传包文件路径 | P0 | N2 |
| 3 | 取消/超时连带杀掉进程树，并监听 `exit`，任务不再被孙进程拖住 | P1 | N3 |
| 4 | 只给“属于目标实体”的文件盖 `@specHash` | P1 | N4 |
| 5 | 章节标题容错（别名 + 后缀词）+ 新增“未识别到章节”的 lint 提示 | P1 | N5 |
| 6 | 删掉“必填属性不应有默认值”这条 error | P1 | N6 |
| 7 | 校验 `Host` 头，去掉 `sameHost` 放行分支 | P1 | N7 |
| 8 | “同 from + action、不同 to”的矛盾转移报 error，不再静默丢弃 | P1 | N8 |
| 9 | 任务参数落库 + 上下文包快照（一次解决 E8、E9） | P2 | N18 |
| 10 | 适配器状态芯片 + 连通性自检 + yolo 警示 + 示例配置改 plan | P2 | N14/N15 |

---

## 2. 报告与实际的出入（“说修了，但……”）

`修改方案与完成情况.md` 的验证部分（86 tests、typecheck、build、冒烟路由）都属实。问题出在**单测覆盖不到真实链路**的条目上——下面 12 处，报告写“已修复”，实际只修了一半、换了种误报，或干脆没修。

| # | 报告原话 | 实际情况 | 证据 | 对应 |
|---|---|---|---|---|
| 1 | “B8 …重复实体/详情与悬空关系 lint” | 两份 spec 同名时 **refresh 直接崩**（`UNIQUE constraint failed: specs.name`），lint 结果落不了库，界面上永远看不到 R-DUP-02 | 实测（启动日志、刷新按钮 toast） | N1 |
| 2 | “E10（超时/取消/Windows .cmd/临时目录清理）” | 临时目录清理 ✓、超时提示 ✓；但 **Windows 下真实 CLI 调不起来**（默认 bin → ENOENT；`.cmd` → prompt 整段丢失），取消/超时也杀不掉孙进程 | 实测（`.cmd` 桩、PATH 桩、孙进程计时） | N2、N3 |
| 3 | “E8 …重跑保留参数” | 任务表没有 detail/path/stack/effectWish 字段，带这些参数的任务“重跑”按钮**直接禁用**，提示“原任务未记录 detail 参数” | 实测（任务卡）+ 代码（`sessions.ts:54`） | N18 |
| 4 | “E6 …detail 名称大小写归一” | 只解决了大小写；按实体名推导的 `workorder-ui` 与真实文件 `wo-ui` 对不上，“沉淀到 UI detail”会让 AI 去修订一个不存在的 detail | 实测（上下文包约束文本） | N17 |
| 5 | “E9 修订 detail 的 impact 显示”（延期表） | 上一轮 E9 指的是**上下文包不落盘、无法审计**，与“impact 显示”不是一回事；该项实际仍是延期 | 对照上一版清单 | §5 |
| 6 | “F1–F6（规则语义…）” | R-ENUM-01 从“必填缺默认值报错”变成了“必填有默认值报错”——**旧误报换成新误报**，而且是 error | 实测（`status`/`plannedQty` 两条 error） | N6 |
| 7 | “C2 章节精确匹配” | “状态转移图”不再被误替换 ✓；但“属性表 / 字段说明 / 状态机（States）/ 状态转移表 / Transitions / 状态转移”等常见标题**全部不被识别**，解析为空且无提示，patch 还会造出重复章节 | 实测（18 种标题变体） | N5 |
| 8 | “C1 无损写回（…状态说明）” | 额外列 ✓、CRLF/BOM ✓；但状态行括号里的说明会丢，Attributes 表的空单元格会被填成 `false`/`string`、对齐被改 | 实测（`- Reviewing (审核中：由主管确认)` → `- Reviewing`） | N11 |
| 9 | “A3 …任务取消与关键操作确认” | 取消 ✓；“重放该实体 / 生成实现 / 重放补齐”这些会改代码的按钮**仍然一点就发**，只有 R-SYNC-01 那个按钮带确认 | 实测（点击后直接出现“已发起 AI 任务”） | N15 |
| 10 | README：“未配置时默认 Mock 模式” | 代码默认是 `zcode`（`defaultConfig().cli.adapter = "zcode"`）；示例项目靠自带的 config.json 才是 mock | 实测 | N21 |
| 11 | README：“`mode: plan`” | 代码默认 plan ✓，但**示例项目自带的 `.steamer/config.json` 仍是 `mode: yolo`**，设置页原样显示且无任何警示 | 实测（设置页截图） | N15 |
| 12 | “C4 转移重复键” | 解析/写回 ✓；状态机编辑器仍把 action 当唯一键（同名 action 报“重名转移（R-DUP-01）”错误、连线 id = action），而且“同 from+action 不同 to”被静默丢弃 | 实测 + 代码（`StateMachineEditor.vue:46-52`、`:80`） | N8、N16 |

> 另有两处小的表述问题：设置页写“参数模板等高级字段由 CLI 内部固定处理”，实际这些字段**读了配置文件就生效**（E2 修好了），只是界面不提供编辑；打开文件夹失败的提示让用户“运行 `steamer init`”，但 `steamer` 命令并不存在（README 里是 `npx tsx apps/cli/src/index.ts …`）。

---

## 3. 本轮新问题清单

### 3.1 P0（2 条）

#### N1【P0】一份同名 spec 让整个索引停摆，界面不告诉你是哪个文件

- **现象**【实测】：把 `specs/QualityCheck.spec.md` 复制一份到 `specs/archive/qc-template.spec.md`（`name:` 没改），然后：
  - 启动服务：控制台只有一行 `[steamer] 初始 refresh 失败: UNIQUE constraint failed: specs.name`，界面照常打开、显示旧索引；
  - 点顶栏“刷新索引”：toast `刷新索引失败：UNIQUE constraint failed: specs.name`；
  - “规格检查”页：看不到任何“重复实体”提示（R-DUP-02 落不了库）。
- **原因**：`refreshRunner.ts:50` 先写 SQLite、`:60` 才算 lint；`sqlite.ts:90` 按 spec 名逐条插入 `specs(name PRIMARY KEY)`（`:43`），重名直接抛错，后面全部跳过。
- **为什么是 P0**：复制一份 spec 当模板是最常见的入门动作。一旦中招，进度矩阵、lint、关系图全部停在旧状态，而界面看起来“一切正常”——只有刷新那一刻有一条看不懂的 toast。
- **建议**：确立“refresh 永不因单个文件失败”的原则——解析阶段按 `name` 去重，后出现的记一条 `R-DUP-02` error（带两个文件路径），索引照常写入；`/api/refresh` 返回 `diagnostics[]`；前端在索引失败时于顶栏常驻一条红色“索引刷新失败：<原因>”，直到下一次成功。

#### N2【P0】Windows 下真实 CLI 根本调不起来

- **现象**【实测】：
  - 把一个 `zcode.cmd` 放上 PATH，配置保持默认 `bin: zcode` → `spawn zcode ENOENT`（Node 不带 shell 时只会找 `.exe`/`.com`）；
  - 把 `bin` 改成 `zcode.cmd` → 适配器切到 `shell: true`，但参数**不转义**：子进程实际收到的是 `[..., "--cwd", "<cwd>", "--mode", "plan"]`——`--prompt` 和整段中文提示**全部丢失**（Node 同时打印 DEP0190 弃用警告：“arguments are not escaped, only concatenated”）。
- **原因**：`zcode.ts:277-279`
  ```ts
  const useShell = isWin && /\.(cmd|bat|com)$/i.test(bin);
  child = spawn(bin, args, { cwd, shell: useShell, windowsHide: true });
  ```
  而 prompt 是一段含空格和中文标点的长句子（“请读取上下文包文件 … ，严格按其中 intent 与约束执行；…”）。
- **为什么是 P0**：Windows 是这个项目的主要平台（README 用 PowerShell 举例）。这意味着**真实 CLI 这条主路线在 Windows 上走不通**，用户只能在 mock 里打转，或者在任务日志里读到一句 `spawn zcode ENOENT`。
- **建议**：
  1. 任何情况下都不走 shell；
  2. `.cmd`/`.bat` 垫片解析为 `node + 入口 js`（读垫片里的 `%~dp0\node.exe` 与脚本路径），或要求用户配 `bin: node` + `argsTemplate` 首项为入口脚本；
  3. prompt 不要走命令行：包文件路径不含空格时，用一个 token 的指令（如 `--packet <path>`）代替整段话；必须传长文本时按 Windows 规则加引号；
  4. 加一个 `.cmd` 桩 + `node` 桩的测试，覆盖“参数原样到达”。

### 3.2 P1（6 条）

#### N3【P1】取消/超时只杀了壳进程，任务被孙进程拖住

- **现象**【实测】：超时设 1500ms，假 CLI 内部再起一个子进程（寿命 40s）→ 任务在 **≈40,278ms** 才变成 failed；寿命 120s 的那次，任务历史里留下“对话 Lot 失败 120.2s”。界面上点“取消”后状态会立刻变“已取消”，但任务其实还挂着。
- **原因**：`zcode.ts:261` 用 `child.kill('SIGTERM')`（Windows 上只终止直接子进程）；且只监听 `close`（`:308`），孙进程继承了 stdio 时 `close` 要等它退出才触发。
- **影响**：用户以为取消成功了，实际上写锁仍被占用，后续写类任务排队，最坏等到 CLI 超时。
- **建议**：Windows 用 `taskkill /PID <pid> /T /F`；同时监听 `exit`；超时/取消后强制 `finish`，不等 stdio 关闭。

#### N4【P1】回写给“不属于目标实体”的文件盖上目标实体的哈希

- **现象**【实测】：为 **Lot** 执行 gen-impl，假 CLI 顺带改了 `src/ts/equipment.ts` → 该文件首行从 `// @specHash 47e6d1bf714b90b6` 变成 `// @specHash bde2aadcff8fd80e`（**Lot 的哈希**）→ Equipment 的 sync 从 `done` 变成 `stale`。
- **原因**：`writeback.ts:55-60` 对 `changedFiles` 里所有 `src/` 下的文件一律盖目标实体的哈希，不看文件归属：
  ```ts
  for (const f of changed) {
    if (f.startsWith('.steamer/sandbox/')) continue;
    if (!f.startsWith('src/')) continue;
    if (ensureSpecHashStamp(root, f, specHash)) out.push(f);
  }
  ```
- **影响**：真实 CLI 实现一个实体时顺手改公共模块、改邻近实体是很常见的。结果是别的实体莫名其妙变 stale，或者更糟——哈希碰巧一致时被误判为 synced。
- **建议**：只对 `@entity` 声明或 `matchEntity` 解析到**目标实体**的文件盖章；其余改动文件原样保留，在任务卡里单列“顺带改动的文件”，让用户决定要不要重放它们所属的实体。

#### N5【P1】章节标题改成精确匹配，常见写法被静默忽略，patch 还会造出重复章节

- **现象**【实测】：下面这些标题现在全部不被识别（attributes/transitions 解析为 0）：
  `Attributes 表`、`属性表`、`字段说明`、`Attributes（属性）`、`状态机（States）`、`States 状态表`、`状态表`、`状态转移（Transitions）`、`状态转移表`、`Transitions / 状态转移`、`转移表`、`Transitions 表格`。
  能识别的只有：`Attributes`、`ATTRIBUTES`、`Attributes:`、`**Attributes**`、`3. Attributes`。
  更糟的是后续行为：
  - lint **没有任何提示**（只有几条无关的 R-COV/R-ARCH 警告）；
  - 在标题为“## 状态转移表”的 spec 上应用一次 transitions patch，文件里会**多出一个新的 `## Transitions` 章节**，旧表原样留着；再次解析只剩新表里的转移，旧表（如 `Go`）被静默丢掉。
- **原因**：`parse.ts:38-49` 的 `normalizeSectionTitle` + `sectionTitleMatches` 改成了归一化后的**完全相等**。上轮 C2 的问题是“包含即匹配”太松，这次矫枉过正。
- **为什么是 P1**：这是一个静默的数据完整性风险——用户不会收到任何信号，只知道“矩阵/lint 不太对”。
- **建议**：
  1. 匹配规则：别名 + 允许后缀词（表 / 表格 / 说明 / Table(s) / 中文括注 / “/”并列），仍然不匹配“状态转移**图**”这类不同概念；
  2. 新增 `R-PARSE-01`（error）：“未识别到 States / Transitions 章节，请检查标题”；
  3. `applySpecPatch` 在“目标章节没找到、但正文里疑似有同名表格”时拒绝写入并提示，而不是追加新章节。

#### N6【P1】R-ENUM-01 换了个误报：必填 + 默认值 = error

- **现象**【实测】：
  - `| status | enum | true | [Draft, Done] | Draft |` → `[error] R-ENUM-01 必填属性不应有默认值: status`
  - `| plannedQty | number | true |  | 0 |` → `[error] R-ENUM-01 必填属性不应有默认值: plannedQty`（规则叫 ENUM，却管到了 number 字段）
- **影响**：“必填且有默认值”是很常见的建模（状态字段、数量字段）。H1 修好之后 `steamer lint` 遇到 error 退出码为 1，这条规则会让 CI 直接红。
- **建议**：删掉“必填不应有默认值”这条判定；只保留“默认值必须在枚举内 / 与类型匹配”。

#### N7【P1】本地 API 仍然不校验 Host，DNS rebinding 形态的写请求被放行

- **现象**【实测】：
  ```bash
  curl -X PUT http://127.0.0.1:4399/api/settings \
    -H 'Host: evil.example:4399' -H 'Origin: http://evil.example:4399' \
    -H 'Content-Type: application/json' -d '{"theme":"dark"}'
  # → 200，设置被改掉
  ```
  同时被拦住的：`Origin: http://evil.example` → 403、`Origin: null` → 403、`text/plain` → 415（这些是本轮修好的）。
- **原因**：`app.ts:43-46`——只要 Origin 的主机名是 localhost/127.0.0.1/::1，或者 **Origin 与 Host 相同**就放行。而 DNS rebinding 的请求形态恰恰是“Host 与 Origin 都是攻击者的域名”；另外任意 `http://localhost:<端口>` 的页面也能写。
- **影响**：`/api/settings` 能改 `cli.bin` 和 `argsTemplate`，配合 `/api/intent/*` 就是本机命令执行面。需要用户在 Steamer 运行时访问恶意页面，概率不高，但后果重。
- **建议**：校验 `Host` 白名单（`127.0.0.1` / `localhost` / `[::1]` + 实际端口）；去掉 `sameHost`；开发模式的 Vite 代理在 `vite.config.ts` 里改写 Origin（或只放行 5173 这一个端口）。

#### N8【P1】“同 from + action、不同 to”的矛盾转移被静默丢弃

- **现象**【实测】：表格里写
  ```
  | Go | Created | Done      |  |  |
  | Go | Created | Cancelled |  |  |
  ```
  解析结果只剩 `Created-Go->Done`；`R-DUP-01` 结果为空。
- **原因**：C4 的修法把去重键改成了 `from + action`（`parse.ts:229`），解析阶段就把第二条丢了；lint 看到的已是去重后的数据，R-DUP-01 的转移判定**永远不会触发**。
- **影响**：上一轮这个问题会被（过度严格的）R-DUP-01 报出来；现在变成静默接受一个自相矛盾的状态机。修 C4 时把安全网一起拆了。
- **建议**：解析时保留冲突对，报 `R-DUP-01` error：“Go: Created→Done 与 Created→Cancelled 冲突”。

### 3.3 P2（13 条）

| 编号 | 问题 | 证据 | 建议 |
|---|---|---|---|
| N9 | **文件名后缀 token 规则带来新的误归属**：实体 `Order` 会认领 `work_order.py`，实体 `Lot` 会认领 `parking_lot.py`（两者都属于别的实体） | 实测；`refresh.ts:65` `at(0) \|\| at(fileTokens.length - entityTokens.length)` | 后缀匹配只在文件显式声明 `@entity` 时生效，或要求后缀 token 不是任何实体名 |
| N10 | **变更检测完全依赖 git**：非 git 目录里 CLI 改了文件，`changedFiles` 恒为空、永不盖章；被 `.gitignore` 忽略的 `.steamer/sandbox/` 里的产物也检测不到（示例项目的 .gitignore 就忽略了它：gen-preview 的 `written` 是 `[]`，日志写“回写完成：(无文件变更)”，而 index.html 其实已经生成） | 实测（非 git 副本、沙箱产物） | 非 git 时退回 mtime 快照；沙箱目录改为直接扫目录 |
| N11 | **写回仍有损**：状态行括号说明丢失（`- Reviewing (审核中：由主管确认)` → `- Reviewing`，`- Dropped (已作废 -- 需归档)` → `- Dropped`）；Attributes 表只要被 patch，**没改动的行**里空的 `required`/`type` 也会被填成 `false`/`string`，列对齐被重排 | 实测；`serialize.ts:263`、`:322` | setter 只在值真的变化时写入；状态行的括号说明原样保留，只替换关键字 |
| N12 | **呈现层现在是一段转义后的纯文本**：Markdown 不渲染（`[点我](…)`、`1. 第一步`、`**加粗**` 都原样显示） | 实测（`UiTab.vue:34` `presentationHtml`） | 改用 `renderMarkdown()`（已经转义 HTML、过滤链接），XSS 防护不变 |
| N13 | **发起任务后没有去处**：在待办/实体/细节页点“生成实现/重放/修订”，只弹一条 toast，页面原地不动；任务跑几分钟时用户得自己去找“AI 任务”页 | 实测（toast `已发起 AI 任务：…（任务 8357e07a）`，URL 不变） | toast 里带“查看任务”按钮，或直接跳到 `/task/:id` |
| N14 | **切到 zcode 后没有任何状态标识**：顶栏芯片只剩 stale 和 AI 状态，横幅消失；CLI 不在时任务日志里是一句裸的 `spawn zcode ENOENT` | 实测 | 常驻“适配器：zcode ✓/✗”芯片 + 设置页“测试连接”按钮；报错改成“未找到 zcode，请检查 PATH 或改用 mock” |
| N15 | **示例项目仍是 `mode: yolo`，且会改代码的按钮没有确认**：设置页原样显示 yolo、无警示；“重放该实体 / 生成实现 / 重放补齐”一点就发 | 实测 | 示例 config 改 plan；yolo 旁加醒目提示；改代码类意图统一走确认对话框 |
| N16 | **状态机编辑器仍以 action 为唯一键**：两条转移同名 action 会被判为“重名转移（R-DUP-01）”错误，连线 id = action，无法单独选中/编辑第二条 | 代码（`StateMachineEditor.vue:46-52`、`:80`） | 连线 id 用 `from+action`，校验口径与 core 对齐 |
| N17 | **按实体名推导的 detail 名对不上真实文件**：WorkOrder 的 UI detail 叫 `wo-ui`，但“沉淀到 UI detail”/待办会推导出 `workorder-ui`，发给 AI 的约束是“修订 detail workorder-ui”（不存在）；实体页“让 AI 新增 detail”仍用 `<entity>-new` 固定名 | 实测（上下文包约束）；`EntityDetail.vue:273` | 从 manifest 里查该实体绑定的 UI detail 名；查不到再推导；新增 detail 时自动取不重名的名字 |
| N18 | **任务参数没有落库**：`sessions` 表没有 detail/path/stack/effectWish 字段（`sessions.ts:54`），带 detail/path 的任务“重跑”按钮被禁用，提示“原任务未记录 detail 参数，无法原样重跑” | 实测（任务卡、任务记录字段） | 加 `params_json` 列；顺带把上下文包快照写进 `.steamer/packets/<taskId>.json`（就是 E9） |
| N19 | **同名 detail 仍然静默覆盖**：manifest 以 detail 名为键，后者直接替换前者，只剩 lint 里一条 R-DUP-02；spec 这边则是 N1 的崩溃 | 代码 | 与 N1 一并处理：保留第一个 + lint error + 界面提示 |
| N20 | **`steamer` 命令依然不可用**：根 `package.json` 没有 `bin`；但 CLI 用法文案写 `steamer init`、打开文件夹的报错让用户“运行 steamer init”、设置页的命令只能在 Steamer 仓库根目录跑 | 实测/代码 | `bin` 指向编译产物（或至少提供 `npx` 方式）；文案统一；`init` 时生成 `specs/`、`.gitignore` 条目和默认 mock 配置 |
| N21 | **README 说“未配置时默认 Mock”，代码默认是 zcode** | 实测（`defaultConfig()`） | 二选一：新项目默认 mock（推荐），或改 README |

> 上一轮遗留、本轮未动的 P2（不重复计数）：C6（YAML 子集静默出错）、C7（属性编辑器仍只有 name/type/required/default，enum/ref 不可编辑）、G4（无新建实体入口/全局搜索）、G12（最近工作区只在内存）、H3（请求路径全量扫描；小项目实测 3–8ms，大项目风险仍在）、I2（构建体积）、I7（目录约定不可配置）。

### 3.4 P3（16 条）

| 编号 | 问题 | 证据 |
|---|---|---|
| N22 | refresh 锁：**活 pid** 的锁超过 30s 也被判过期并可被接管（`lock.ts:9`），大仓库慢刷新时可能并发 | 实测 |
| N23 | `@test lastRunAt` 现在取文件 mtime——“测试时间”其实是“文件修改时间”，口径仍不实 | 实测 |
| N24 | 盖戳注释符：`.sh`/`.sql`/`.yaml` 文件会被写成 `// @specHash` | 实测 |
| N25 | 关系表写回不归一：`to: work_order` 原样写入（索引时才报 R-LINK-02） | 实测 |
| N26 | 静态资源防穿越用 `file.startsWith(webDist)`（`app.ts:789`），兄弟目录 `dist*` 可绕过 | 代码 |
| N27 | 文案：“请先运行 steamer init 初始化”（命令不存在）；打开文件夹示例路径仍是 `F:\Projects\my-mes\project` | 实测 |
| N28 | 进度矩阵 sync 列：`stale（spec 改于 impl 之后）` 被挤成一字一行 | 实测（截图） |
| N29 | 状态机画布：连线标签压在节点上（“Complete”被 Completed 节点遮住一半） | 实测（截图） |
| N30 | 架构依赖图：节点挤在下半区，上方大片留白 | 实测（截图） |
| N31 | 侧栏“草稿 N 个”在生成草稿后不更新（刷新页面才对） | 实测 |
| N32 | “沉淀到 UI detail”对话框的说明框没有预填（说明实际会随请求发出，只是看不见） | 实测（拦截请求体） |
| N33 | `chat` 任务的会话类型显示“续聊”，即使并没有 `--resume` | 实测（任务历史） |
| N34 | 示例项目 `.gitignore` 没有 `.steamer/layout/`，保存一次布局后 git 就显示未跟踪文件 | 实测 |
| N35 | 设置页“高级字段由 CLI 内部固定处理”说法不准确（实际读配置文件即生效） | 实测 + 代码 |
| N36 | 读取配置时非法字段被静默重置为默认值（`mode: "yoloo"` → plan），没有任何告警 | 实测 |
| N37 | 任务历史没有清理入口，只会越积越多 | 实测 |

---

## 4. 上一轮 79 条逐条复验

状态口径：**已修复**（原问题不复现）· **部分**（主症状消失但有残留，或只修了一部分）· **未修好**（报告称已修但实测仍不达预期）· **未处理**（本轮没动，报告也没声称修了）· **延期**（报告已列延期表）· **未复验**。

### A 安全

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| A1 | UiTab 呈现层未转义 `v-html`（XSS） | 已修复 | 【实测】注入 `<img onerror>`、`<script>`、`javascript:` 链接，`window.__steamerXss` 未被赋值；副作用见 N12 |
| A2 | 本地 API 不校验 Origin / Content-Type | 部分 | 【实测】跨站 Origin 403、`null` 403、非 JSON 415 ✓；Host 不校验、`sameHost` 放行 → N7 |
| A3 | 默认 yolo / 无确认 / 无法取消 / 适配器缺失静默回退 | 部分 | 代码默认 plan ✓、未注册适配器报错 ✓、取消 ✓；示例仍 yolo、改代码按钮无确认 → N15；Windows 下取消/超时无效 → N3 |
| A4 | `/api/settings` 无校验 | 已修复 | 【实测】8 种非法 patch 被校验函数拒绝；API 上抽查 2 种返回 400 且不落盘 |
| A5 | 打开文件夹无校验 | 已修复 | 【实测】非 Steamer 目录 → 明确中文提示，工作区不变；文案见 N27 |
| A6 | 链接 scheme 不限制、非法编码返回纯文本 500 | 已修复 | 【实测】危险 scheme 全部降级；`%E0%A4%A` → 400 JSON |

### B 同步判定

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| B1 | 进度矩阵“后端实现”恒红 | 已修复 | 【实测】Lot 完成 / WorkOrder 进行中 / QualityCheck 未开始 / Equipment 未知 |
| B2 | `matchEntity` 文件名子串归属（parking_slot.py → Lot） | 部分 | 原问题消失 ✓；后缀 token 规则引入新误归属 → N9 |
| B3 | 任务成功即盖 `@specHash` 且新建空文件 | 部分 | 原问题消失 ✓（mock 不盖章不建文件）；盖错实体 → N4；非 git/被忽略目录检测不到 → N10 |
| B4 | 完整度靠手写注释 | 延期 | 报告延期表已列；示例 `lot.py` 声明了 Cancel 覆盖而没有对应实现（上一轮的证据，本轮文件未变） |
| B5 | 全文哈希过敏 | 延期 | 【实测】Notes 里加一个句号、改一个 tag、加空行，哈希都变 → stale |
| B6 | 每栈只保留一个实现文件 | 延期 | 【实测】`lot_repo.py`、`lot_service.py` 被忽略，只留路径最短的 |
| B7 | `src/` 根文件 stack = 文件名、`lastRunAt` = 1970 | 已修复 | 【实测】`src/rootmod.py` → `python`；lastRunAt 口径见 N23 |
| B8 | 同名实体/detail 静默覆盖、悬空关系无提示 | 部分 | 关系大小写归一 ✓、R-LINK-02 ✓（带大小写建议）；**同名 spec 让 refresh 崩** → N1；同名 detail 仍覆盖 → N19 |
| B9 | `updatedAt` = 最大 mtime | 延期 | 顶栏“更新于 N 分钟前”仍按文件时间显示 |

### C 解析与写回

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| C1 | `applySpecPatch` 丢列、丢状态说明 | 部分 | 【实测】额外列、CRLF、BOM、未改动的行都保留 ✓；状态说明与空单元格 → N11 |
| C2 | 章节“包含即匹配”错替换 | 部分 | 原问题消失 ✓；精确匹配引入回归 → N5 |
| C3 | enum 解析错（`Created \| Done` → 两个 Created） | 已修复 | 【实测】`[Created, Done，Finished \| Done]` → 3 个值，去重正确 |
| C4 | 同名 action 转移被丢 / 报错 / 编辑器禁止 | 部分 | 解析与写回 ✓；编辑器 → N16；冲突转移静默丢弃 → N8 |
| C5 | 写回格式归一化、CRLF → LF | 已修复 | 【实测】写回后 66/66 行仍是 CRLF；`[LotCancelled]`、`0` 等原格式保留 |
| C6 | YAML 子集静默出错（`\|-`、多行列表、Tab） | 未处理 | 本轮未涉及 |
| C7 | 属性编辑器只能改 4 列 | 未处理 | 【实测】编辑器仍只有 name/type/required/default |
| C8 | 关系大小写丢弃、`work_order` → `Work_order` | 部分 | `entityNameOf` 支持 snake/kebab ✓；关系写回不归一 → N25 |

### D 刷新与锁

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| D1 | refresh 异常被吞 | 已修复 | 【实测】异常传播到调用方；`/api/refresh` 返回 500 JSON；但正是它暴露了 N1 |
| D2 | 残留锁永不清理 | 已修复 | 【实测】死 pid 锁自愈；活 pid 锁跳过（返回 `skipped: true`）；细节见 N22 |
| D3 | 写锁 120s 过期 < 任务 600s | 已修复 | 【实测】16 分钟前的锁回收、14 分钟前的等待不抢占；等待上限与任务超时一致 |
| D4 | 无刷新入口 / 文件监听 | 已修复 | 顶栏“刷新索引”按钮【实测】；文件监听仍没有（未声称） |
| D5 | `openReadonlyDb` 回退读写并新建文件 | 已修复 | 【实测】不存在的 DB 直接抛错；只读查询后 DB 哈希不变 |
| D6 | 分片孤儿、死代码 | 未处理 | `exportShards` 仍不清理旧分片【代码】 |
| D7 | 测试对示例目录做 refresh | 已修复 | 跑完测试后 `git status` 与基线一致 |

### E AI 任务

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| E1 | CLI 设置不生效（启动时从 cwd 读一次） | 已修复 | 【实测】同一适配器实例两次调用之间改配置文件，行为立即变化 |
| E2 | `argsTemplate` / `resumeFlag` / `sessionIdPath` 无人读取 | 已修复 | 【实测】自定义模板与 `--continue` 都生效 |
| E3 | mock 无提示且上报“已写入” | 已修复 | 【实测】芯片 + 横幅 + 日志明示“不写入磁盘” |
| E4 | 未校验意图名 | 已修复 | 【实测】未知意图 API 400、CLI 退出码 2 |
| E5 | gen-impl 不含伪代码、tension 未过滤、假路径 | 已修复 | 【实测】包里有 `assets/pdl/Lot.pdl.md`、真实 ADR 路径，tension 按实体过滤 |
| E6 | 无“想改什么”输入、沉淀不带草稿、`Lot-ui` 错配、`-new` 覆盖 | 部分 | 说明对话框 ✓【实测】；detail 名推导 → N17 |
| E7 | 无法取消、running 永久残留、超时无提示 | 已修复 | 【实测】取消、孤儿清理、超时日志都有；Windows 进程树 → N3 |
| E8 | 重跑丢参数、重置对话只弹提示、lint-fix 无产物 | 部分 | “重置对话”已移除 ✓、lint-fix 按钮已移除 ✓；重跑参数 → N18 |
| E9 | 上下文包不落盘、不可审计 | 延期 | 任务视图只能看到文件清单与 token 数；报告对该项描述有误（§2 第 5 条） |
| E10 | 真实 zcode 未验证、Windows `.cmd` + `shell:false`、临时包文件不清理 | **未修好** | 临时目录清理 ✓、超时提示 ✓；Windows 调用与进程树 → N2、N3 |
| E11 | 每条日志开关 SQLite、估算 = 实测混记 | 延期 | 任务卡仍把估算 token 显示为“输入” |

### F Lint

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| F1 | R-ENUM-01“必填缺默认值”报错 | **未修好** | 换成了“必填不应有默认值”的 error → N6 |
| F2 | R-INV-01 字面量/点路径误报 | 已修复 | 【实测】`status != 'Done'`、`a.qty >= 0` 不再误报；未知字段降为 warn |
| F3 | 语义层写死、confidence 常量 | 已修复 | 界面改标“启发式建议”，并声明“不代表模型置信度”；语义层实现本身仍是离线启发式（未声称改） |
| F4 | 预检对空声明全过 | 已修复 | 【实测】结构化检查逐项给出 ✓/✗（Lot 15 项）；顺带暴露了示例 `equipment-ui` 缺 3 个命令（真实缺口，建议补齐示例数据） |
| F5 | R-PIPE-01 是 info 噪音且无筛选项 | 已修复 | 【实测】“全部 13 = 红 0 + 黄 7 + 建议 2 + 信息 4” |
| F6 | R-SYNC-01 改写 manifest | 已修复 | 纯函数【代码】；lint 页改为提供“重放并重新同步”按钮 |
| F7 | 规则口径与设计文档不一致 | 未复验 | — |

### G 界面

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| G1 | frontmatter 当正文、detail 标题显示文件名 | 已修复 | 【实测】标题“批次页面交互设计”，正文无 frontmatter |
| G2 | lint 目标链接跳 `/entity/GhostEntity` | 已修复 | 【实测】`WorkOrder.impl.backend:python` → `/entity/WorkOrder?tab=impl` |
| G3 | 无 README、`steamer` 命令不可用却处处提示 | 部分 | README ✓；命令仍不可用 → N20 |
| G4 | 无新建实体入口/模板、无全局搜索 | 延期 | 报告已列 |
| G5 | 负责人恒“? 未指派” | 已修复 | 【实测】显示 `A alice` / `B bob` / `C carol` |
| G6 | 备注不可改删、作者文件落 gitignore | 部分 | 统一写入根 `annotations.jsonl`（可提交）✓【实测】；编辑/删除延期 |
| G7 | 装饰性控件 | 已修复 | 【实测】快照开关、主题、零写入指示、“项目根 = cwd”均已移除 |
| G8 | 有序列表不渲染、行内代码嵌套强调 | 已修复 | 【实测】核心渲染器正确；呈现层例外 → N12 |
| G9 | 视觉细节 | 部分 | diff 界面中文化 ✓；新问题 → N28–N30 |
| G10 | 术语密度高、标题不随路由变 | 部分 | 页面标题 ✓【实测】；术语（DiffConfirmModal、completeness 四态等）未变 |
| G11 | 关系图整体回退布局、离开不提示 | 已修复 | 【实测】拖动后“保存布局”→ 刷新恢复；未保存离开有确认（原生 confirm） |
| G12 | 最近工作区只在内存、只能手输路径 | 未处理 | 报告已注明未做 |
| G13 | 写死 `Lot`、`Lot#1` 故事板 | 未处理 | 【代码】`LintView.vue:92`、`SandboxView.vue:17`、`ConcurrencyStory.vue:13` |
| G14 | 无在线编辑器 | 未处理 | — |

### H 服务端与 CLI

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| H1 | lint 永非零退出、无 `--help`、bin 指向 TS | 已修复 | 【实测】`--help` 0、`--version` 2.5.0、`lint` 0；`bin` 未发布 → N20 |
| H2 | 启动参数优先级等 | 已修复 | 【代码】`--project` = `STEAMER_PROJECT` > cwd > 示例；端口占用有提示 |
| H3 | 请求路径重复解析 / 全量扫描 | 未处理 | 【实测】示例项目各接口 3–8ms，`/api/git/status` 81ms |
| H4 | git 只看 `root/.git` | 已修复 | 改用 `git rev-parse`【代码】 |
| H5 | 重复实现、无缓存头 | 已修复 | 【实测】带 hash 资源 `immutable`、`index.html` `no-cache` |

### I 工程化

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| I1 | web 不在 typecheck、无 ESLint/CI | 延期 | 报告已列 |
| I2 | 构建体积 | 未处理 | 【实测】14 MB / 299 JS，与上轮一致 |
| I3 | 两套图库 | 已修复 | 只剩 X6 + elkjs【代码】 |
| I4 | 测试缺口 | 部分 | 新增 3 个测试文件、86 用例；但多条“已修复”没有真实链路测试（见 §6 第 9 条） |
| I5 | 无 engines | 已修复 | `>=22.13.0` |
| I6 | 死代码 | 未处理 | 【代码】`readSpecText`、`withRefreshLockStrict`、`preflightFor`、`ensureSteamerDb`、`typedClient`、`semanticPlaceholder`、`detailToSummary`、`timestampOf` 仍无引用 |
| I7 | 目录约定不可配置 | 未处理 | — |
| I8 | 缺 README / LICENSE / CHANGELOG | 部分 | README ✓；LICENSE、CHANGELOG 仍缺 |

### J 文档

| 编号 | 上轮问题 | 状态 | 说明 |
|---|---|---|---|
| J1 | TASKS.md 全勾但含 WIP、旧路径、数字过期 | 未处理 | 【实测】仍 65 项勾选；第 94 行仍是 `F:\Projects\Steamer\...` |
| J2 | 规格内部矛盾 | 未处理 | 设计文档未更新（抽查） |
| J3 | “现有 studio 代码”不在仓库、“已校准”未验证 | 未处理 | — |
| J4 | 命名不一致 | 未处理 | 【实测】设计文档里 `steamer refresh` 与 `steamer manifest refresh` 并存 |

---

## 5. 延期项的风险与建议

| 项 | 报告的说法 | 我的看法 | 建议 |
|---|---|---|---|
| B4 完整度靠注释 | 需要 CI 报告接入 | 同意延期。但界面上“完成”两个字的分量应该更轻——建议文案改成“自报完成”，并在 tooltip 里注明数据来自 `@coverage`/`@test` 注释 | 小改动，可并入第 4 轮 |
| B5 全文哈希 | 改语义哈希会让现有 `@specHash` 全部失效 | **优先级应该往前提**：N4 修好之后回写会更频繁地盖章，而“Notes 里改个句号就 stale”的问题会被放大——用户每次改文档都要重放 | 先做“规范化哈希”（忽略空白行、行尾空格、纯文档段落），配一条迁移命令批量重盖；不必一步到“语义哈希” |
| B6 多实现文件 | 需改 schema | 同意延期；但 UI 至少应提示“还有 2 个匹配文件未计入：…” | 小改动 |
| B9 updatedAt | 为了分片确定性 | 理解。折中：`meta.indexedAt` 只写 SQLite，不进分片——报告自己也提了这个方案 | 小改动 |
| E9 上下文包审计 | 被描述成“impact 显示” | 需要先纠正理解：E9 = 把每次任务发给 CLI 的包落盘，便于事后排查“AI 为什么这么改” | 与 N18 一起做：`sessions.params_json` + `.steamer/packets/<taskId>.json` |
| E11 token/成本 | 仍是估算 | 同意延期；但“估算 token”显示在“输入”一栏会误导，建议先改标签 | 小改动 |
| G4 全局搜索 | 需要 SQLite 查询 | 同意延期 | — |
| G6 备注编辑/删除 | 需要 API 与审计 | 同意延期 | 采用“同 id 新版本”的追加式更新即可 |
| I1 vue-tsc / CI | 需处理模板类型 | **建议提前**：这一轮多处“修了但没修好”都是因为没有端到端验证；先把 CI 搭起来，后面的修复才有安全网 | `vue-tsc --noEmit` + GitHub Actions（test/typecheck/build） |

---

## 6. 新一版建议（设计层面）

1. **确立“refresh 永不因单个文件失败”的原则。** 解析阶段的任何异常（重名、标题不识别、YAML 出错）都应该变成一条 lint 结果 + 一条诊断，而不是让整次刷新失败。这是 N1、N5、C6 的共同解法，也是让 R-DUP-02 这类“数据问题”真正能被用户看到的唯一途径。

2. **把适配器从“拼命令行”升级为一个小契约。** `detect()`（CLI 是否存在、版本）、规范化的 spawn（不走 shell、`.cmd` 解析、参数加引号）、进程树终止（`taskkill /T`）、监听 `exit`、把 CLI 的 usage/exit code 映射进 `CliResult`。N2、N3、N14 都是这一个契约缺位造成的。

3. **变更检测不要依赖 git。** “CLI 改了哪些文件”是回写的事实依据（N4、N10），git status 既不覆盖非 git 项目，也看不到被忽略的沙箱。建议：任务开始前对 `src/`、`specs/ details/ architecture/ adr/ assets/`、`.steamer/sandbox/` 做一次 mtime+size 快照，结束后比对；git 信息只作为补充。

4. **同步判定与写回要“认归属”。** 文件归属实体这件事已经有 `@entity` 与 `matchEntity` 两套机制，回写时却没用上（N4）；同时后缀匹配规则又放宽了归属（N9）。建议把“这个文件属于哪个实体”收敛成一个函数，scan 和 writeback 共用。

5. **任务记录是一次审计，不只是一次调用。** 参数（N18）、上下文包快照（E9）、适配器健康状态（N14）都应该跟着任务走。任务卡上能直接回答“这次给 AI 看了什么、它改了哪些文件、哪些文件不属于这个实体”。

6. **让反馈闭环。** 发起任务后给一个去向（N13）；适配器状态常驻可见；索引失败常驻提示；示例配置与新项目默认保持一致且安全（N15、N21）。

7. **发布形态。** `bin` 指向编译产物，`steamer init` 负责脚手架（`specs/`、`.gitignore` 条目含 `.steamer/layout/`、默认 mock 配置、一份示例 spec），文案里就再也不用出现 `npx tsx apps/cli/src/index.ts`（N20、N27、N34）。

8. **解析要“宽容 + 可诊断”。** 标题匹配放宽到别名 + 后缀词；识别不到就报（N5）；写回时宁可拒绝也不要追加重复章节。

9. **测试策略：给每条“已修复”配一条真实链路测试。** 这一轮的 12 处出入，共同点是单测只测了纯函数（`parseSpecFile`、`runLintDeterministic`），没有走 `refresh()` → SQLite → `/api/lint`。建议补这几条：同名 spec → refresh 成功且 lint 落库有 R-DUP-02；`.cmd` 桩 → 参数原样到达；孙进程 → 超时后 2 秒内结束；回写含外部文件 → 外部文件哈希不变；标题变体 → 能解析或报 R-PARSE-01；`Host` 头伪造 → 403；非 git 目录 → changedFiles 非空。

---

## 7. 建议的路线

| 轮次 | 目标 | 内容 |
|---|---|---|
| **第 3 轮（建议 2–3 天）** | 主流程在 Windows 上真的能用 | N1、N2（P0）；N3–N8（P1）；每条配一条真实链路测试；顺手把示例 config 改 plan、README 的“默认 mock”改一致 |
| **第 4 轮（建议 3–4 天）** | 数据可信、反馈闭环 | N9–N11、N18、N19（数据类）；N12–N17（体验类）；I1 的 CI |
| **第 5 轮** | 补齐延期项 | B5 规范化哈希 + 迁移命令、E9 包快照、B6 多实现文件、G4 搜索、G6 备注编辑 |
| **持续** | 减法 | 清理 J1–J4 文档矛盾、I6 死代码、G13 写死的示例文案、P3 清单 |

---

## 附录 A 复现摘录

> 全部在仓库外的示例项目副本上进行（`examples/mes-project` → 临时目录，`git init` 后操作），不触碰仓库文件。

**A-1 同名 spec 让 refresh 崩溃（N1）**

```bash
mkdir specs/archive && cp specs/QualityCheck.spec.md specs/archive/qc-template.spec.md   # name: 没改
# 启动：[steamer] 初始 refresh 失败: UNIQUE constraint failed: specs.name
curl -X POST http://127.0.0.1:4399/api/refresh
# {"error":"UNIQUE constraint failed: specs.name"}
```

**A-2 Host 不校验（N7）**

```bash
curl -X PUT http://127.0.0.1:4399/api/settings \
  -H 'Host: evil.example:4399' -H 'Origin: http://evil.example:4399' \
  -H 'Content-Type: application/json' -d '{"theme":"dark"}'      # → 200
curl -X PUT http://127.0.0.1:4399/api/settings \
  -H 'Origin: http://evil.example' -H 'Content-Type: application/json' -d '{"theme":"dark"}'   # → 403
```

**A-3 Windows 下调 CLI（N2）**

```js
// PATH 上放一个 zcode.cmd 之后：
spawn('zcode',      ['--version'], { shell: false })   // → error ENOENT
spawn('zcode.cmd',  ['--version'], { shell: true  })   // → 能跑，但参数不会加引号
// bin 指向一个把 %* 转交给 node argdump.mjs 的 .cmd 时，子进程收到：
// ["…/fake", "--cwd", "<cwd>", "--mode", "plan"]        ← --prompt 及其内容不见了
```

**A-4 必填 + 默认值被报 error（N6）**

```markdown
| status     | enum   | true  | [Draft, Done] | Draft |
| plannedQty | number | true  |               | 0     |
```
```
[error] R-ENUM-01 Alpha.status     :: 必填属性不应有默认值: status
[error] R-ENUM-01 Alpha.plannedQty :: 必填属性不应有默认值: plannedQty
```

**A-5 标题变体不被识别 + patch 造出重复章节（N5）**

```markdown
## 状态转移表

| action | from | to |
|---|---|---|
| Go | Created | Done |
```
对它应用 `applySpecPatch(raw, { transitions: [{ action: 'Back', from: 'Done', to: 'Created' }] })`，文件变成两个章节：

```markdown
## 状态转移表
| Go | Created | Done |

## Transitions
| Back | Done | Created |
```
再次解析，transitions 只剩 `["Back"]`。

**A-6 矛盾转移被静默丢弃（N8）**

```markdown
| Go | Created | Done      |
| Go | Created | Cancelled |
```
解析结果：`["Created-Go->Done"]`；`R-DUP-01` 结果 `[]`。

**A-7 回写盖错实体（N4）**

1. `equipment.ts` 首行 `// @specHash 47e6d1bf714b90b6`，Equipment `sync=done`；
2. 注册一个适配器，返回 `changedFiles: ['src/ts/equipment.ts']`；对 **Lot** 跑 `gen-impl`；
3. 结果：`equipment.ts` 首行变成 `// @specHash bde2aadcff8fd80e`（Lot 的哈希），Equipment `sync=stale`。

**A-8 孙进程拖住任务（N3）**

`.cmd` 垫片 → `node orphan.mjs`（寿命 40s）；`timeoutMs: 1500`：
日志按时出现“CLI 执行超时（>1500ms），终止进程”，但任务到 **≈40.3s** 才变成 failed。

---

## 附录 B 评审环境与清理

- OS：Windows 10.0.26300 ｜ Node v24.15.0 ｜ npm 11.12.1 ｜ TypeScript 5.9.3 ｜ Vite 5.4.21 ｜ vitest 2.1.9
- `zcode` 不在 PATH；真实 CLI 的参数协议未验证。
- 隔离实例：`PORT=4399 npx tsx apps/server/src/index.ts --project <示例项目临时副本>`；浏览器走查覆盖进度看板、AI 任务（含取消）、规格检查、实体（实现/规格/界面设计）、状态机编辑器（连线 → diff → 提交）、实体关系图（拖动/保存/离开确认）、架构设计、设计细节、设置、设计预览（生成草稿、沉淀对话框）、404。
- 清理：测试实例已停止（4399 端口已释放；4317 上原有的实例全程未触碰）；临时探测目录与脚本已删除；`git status --porcelain` 与开始时逐行一致（73 行），本次只新增了本文。
- 构建产物 `packages/web/dist` 是本次 `npm run build` 重新生成的（已被 `.gitignore` 忽略）。
