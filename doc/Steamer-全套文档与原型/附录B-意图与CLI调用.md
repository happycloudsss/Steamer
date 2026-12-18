# 附录 B · 意图封装 + agent CLI 调用（zcode 适配）

> 配套主文档《Steamer 实现规格》v2.0 §7 / §13 / §16。
> 本附录把抽象的「意图封装 + CLI 适配」落到**可运行的脚本 + 上下文包样例 + 命令模板**。
> 铁律 L3：本项目不实现 agent，只封装上下文+意图，命令行调外部 CLI。
> 铁律 L6：CLI 只写**源码与 md**，不写索引；写完源码内 `@specHash` 标记后触发 refresh。
> 铁律 L7：上下文包最小化——按意图裁剪、bindsTo 直达、摘要优先、稳定头可缓存。
> **会话铁律（附属于 L1）**：状态在文件不在对话；会话默认一次性，可随时丢弃。
>
> **v2.0 主要变更**
> 1. 新增 §B.3 会话管理（sessions 表、新开 vs 续聊、项目=cwd 隔离、按项目写锁）。
> 2. §B.4 上下文包构建器改为 L7 最小化（分层加载、按意图裁剪、稳定缓存头、presentation 层默认不带）。
> 3. 回写路径改为「写源码 `@specHash` → 触发 refresh」（不再直接改 manifest）。
> 4. 新增 §B.9 调用日志 `invocation_log`（token 可观测）。

---

## B.1 目录布局

```
packages/agent-cli/            # 可同时作为 packages/apps/cli 的意图子命令
  src/
    types.ts            # 意图、上下文包、结果、会话类型
    packet.ts           # 上下文包构建器（L7 最小化 + 预检缺口注入）
    session.ts          # ★新增 会话管理（sessions 表、新开vs续聊判定）
    contextSelect.ts    # ★新增 选片器：bindsTo 直达 + 摘要分层 + 按意图裁剪
    cacheHead.ts        # ★新增 稳定系统头（字节级稳定，供 CLI 侧 prompt 缓存）
    adapter.ts          # AgentCliAdapter 接口 + 注册表
    zcode.ts            # ZcodeAdapter（真实命令行，参数按实际 CLI 校准）
    mock.ts             # MockAdapter（测试/演示，不真调）
    runner.ts           # 发起意图 → (取/开会话) → 调适配器 → 回写 → 触发 refresh
    writeback.ts        # ★改写 只写源码 @specHash + 触发 refresh，不碰索引
    invocationLog.ts    # ★新增 记录 input_tokens / files_included / intent
  bin/
    steamer.ts            # CLI: steamer intent ... / steamer session ...
  packets/              # 生成的上下文包样例（可检视）
  package.json
```

---

## B.2 types.ts —— 意图、上下文包、会话类型

```ts
// packages/agent-cli/src/types.ts
import type { EntityProgress } from '../../core/src/progress/types.js';

export type Intent =
  | 'revise-detail' | 'gen-pseudo' | 'gen-impl'
  | 'replay-entity' | 'resolve-tension' | 'chat'
  | 'lint-semantic' | 'gen-preview';       // lint-semantic 供语义 lint；gen-preview 见 §B.4.3

/** 一次性任务意图：默认每次新开会话 */
export const TASK_INTENTS: Intent[] =
  ['replay-entity','gen-impl','gen-pseudo','revise-detail','resolve-tension','lint-semantic','gen-preview'];

export interface ContextPacket {
  intent: Intent;
  target: { entity?: string; stack?: string; detail?: string; path?: string };
  /** 稳定头（字节级稳定，可被 CLI 侧 prompt 缓存命中）——放最前 */
  systemHead: string;
  context: {
    spec?: string;                 // spec.md 全文（重活）或摘要（轻活）
    details?: DetailSlice[];       // bindsTo 直达 detail，默认摘要级
    preflight?: {                  // 来自附录A 重放预检（后端/前端两维）
      backendGaps: string[];       // R-COV-01 等
      frontendGaps: string[];      // R-COV-02
      tensions: { rule: string; note: string }[];
    };
    contracts?: string;            // TransitionExecutor 契约摘要
    stackProfile?: string;         // 项目技术栈/组件库摘要（稳定）
    /** 架构切片（§17，跨实体任务才带；单实体任务只带相关模块+跨聚合声明摘要） */
    architecture?: {
      modules?: { name: string; owns: string[]; dependsOn: string[] }[];  // 默认摘要（模块名+归属）
      crossAggregate?: { from: string; to: string; txBoundary?: string; adr?: string }[];
      adr?: { id: string; title: string; level: 'full'|'summary' }[];     // 默认摘要，相关才 full
    };
    /** 人工备注（§3.7，默认只带目标相关条；让 agent 知道「为什么是半成品」） */
    annotations?: { target: string; tags: string[]; text: string }[];
  };
  constraints: string;            // 自然语言约束（只改哪、不动哪）
  outputExpected: string[];       // 期望产物路径
  /** L7 可观测：本包实际含哪些文件、估算 token */
  budget: { filesIncluded: string[]; estimatedTokens: number; level: 'full'|'summary' };
}

export interface DetailSlice {
  name: string;
  kind: 'behavior' | 'ui' | (string & {});
  level: 'summary' | 'full';      // 默认 summary；需要「为什么」/要修订时 full
  content: string;                 // summary 时为一句话摘要
  layer?: 'interaction' | 'presentation'; // kind=ui 时：默认只带 interaction
}

export interface InvokeOpts {
  cwd: string;                     // = 项目根（项目隔离，见 §B.3）
  session?: SessionHandle;         // 续聊时传
  outputFormat?: 'stream-json' | 'text';
}

export interface CliResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  changedFiles: string[];         // CLI 实际改了的文件（git diff 推断）
  sessionId?: string;             // CLI 返回的会话句柄（新会话时回传，供存 sessions）
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number };
  durationMs: number;
}

/* ===== 会话（详见 §B.3） ===== */
export type SessionKind = 'task' | 'chat';
export type SessionStatus = 'running' | 'done' | 'failed';
export interface SessionRow {
  id: string;                     // 工作台会话 id
  projectId: string;
  agentSessionId?: string;        // CLI 的 resume 句柄
  kind: SessionKind;
  intent: Intent;
  entityName?: string;
  status: SessionStatus;
  createdAt: string; updatedAt: string;
}
export interface SessionHandle { agentSessionId: string; }
```

---

## B.3 ★新增 会话与项目隔离（主文档 §7.6 的代码落地）

> **单项目模型（L0/§13）**：工作台一次只服务一个项目文件夹（=cwd），与 zcode 对操作同一份文件。故 `projectId` 恒为 `'default'`（保留字段便于未来多实例，但当前单项目无跨项目调度）。"项目之间隔离"退化为"一个工作台实例=一个文件夹"；多项目=多实例/多窗口，非本工具职责。**写锁仅本地**，跨人协调由 git 承担（§19.5）。

### B.3.1 三层隔离

| 维度 | 机制 | 说明 |
|---|---|---|
| 项目之间 | **cwd = 项目文件夹** | agent 文件读写天然被限制在该根目录；项目=文件夹 |
| 会话之间 | **agentSessionId**（CLI 返回） | 存 `.steamer/sessions`（SQLite 表）；续聊时传 resume |
| 任务之间 | **默认新会话** | 每个离散意图无状态执行，可预测、可复现 |

### B.3.2 新开 vs 续聊（判定口诀）

> 「下一步所需信息**已经都在文件里 + 能重拼上下文包**」→ **新会话**。
> 只有依赖「agent 刚推理出、还没落盘」的东西 → 才续聊。

- **一律新开**：`replay-entity` / `gen-pseudo` / `gen-impl` / `lint-fix` / `resolve-tension`（TASK_INTENTS）。
- **可续聊**：`chat`（UI 交互式追问线程）；单任务内部多轮且中间产物未落盘。

```ts
// packages/agent-cli/src/session.ts
import type { Intent, InvokeOpts, SessionRow } from './types.js';
import { TASK_INTENTS } from './types.js';

export function shouldResume(intent: Intent, hasUncommitted: boolean): boolean {
  if (TASK_INTENTS.includes(intent)) return false;   // 任务意图：永远新开
  return intent === 'chat' || hasUncommitted;        // 交互/未落盘：续聊
}

/** 取会话句柄：新开返回 undefined；续聊查 sessions.agentSessionId */
export async function acquireSession(
  db: Db, projectId: string, intent: Intent, opts: { entity?: string; resumeId?: string }
): Promise<{ handle?: InvokeOpts['session']; row: SessionRow }> { /* 见下表操作 */ }

/** CLI 跑完：新会话则把返回的 agentSessionId 落库（供 UI 展示历史/续聊） */
export async function saveSessionId(db: Db, row: SessionRow, result: CliResult): Promise<void> {}
```

### B.3.3 sessions 表（存 `.steamer/index.db`，与索引同库但语义独立）

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id              TEXT PRIMARY KEY,     -- 工作台会话 id
  project_id      TEXT NOT NULL,
  agent_session_id TEXT,                -- CLI 的 resume 句柄（zcode/claude 等）
  kind            TEXT NOT NULL,        -- 'task' | 'chat'
  intent          TEXT NOT NULL,
  entity_name     TEXT,
  status          TEXT NOT NULL,        -- running/done/failed
  created_at      TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id);
```

### B.3.4 按项目写锁（并发写文件排队，只读可并发）

```ts
// 复用附录A withLock；写类意图按 project 串行，避免两个 agent 同时改同一批文件
export function projectWriteLockPath(root: string){ return `${root}/.steamer/.agent-write.lock`; }
```

> 注意：agent 的**完整权限沙箱**（限制它只能写 cwd 内）取决于具体 CLI 的能力，需按 zcode 文档确认（§B.7 校准项）。

---

## B.4 ★改写 上下文包构建器（L7 最小化 + 预检缺口注入）

> 成本真相：token 大头在**输入**，输入大头在**上下文包**；manifest 不进包。
> 命中=选片器：索引用来**定位要哪几个文件**，不把索引本身喂给 agent。

```ts
// packages/agent-cli/src/packet.ts
import { runLint } from '../../core/src/progress/lint/index.js';
import { selectDetails, summarizeSpec } from './contextSelect.js';
import { STABLE_SYSTEM_HEAD } from './cacheHead.js';

export async function buildPacket(root: string, intent: Intent,
  target: ContextPacket['target']): Promise<ContextPacket> {

  const m = await readIndexFromDb(root);     // 只查 SQLite 索引（派生），不整包塞给 agent
  const entity = target.entity;

  // 1) spec：重活给全文，轻活给摘要（按意图裁剪）
  const level = detailLevelFor(intent);      // replay/gen-impl=full; lint-fix/chat=summary
  const spec = level === 'full' ? readSpecFull(root, entity) : summarizeSpec(root, entity);

  // 2) details：bindsTo 直达（1~2 跳），默认摘要级；要修订/要看「为什么」才 full
  const details = selectDetails(root, m, entity, { level, intent });

  // 3) 重放预检缺口（后端 behavior / 前端 ui 两维）
  const issues = await runLint(buildLintContext(root, m));
  const backendGaps  = issues.filter(i => i.ruleId === 'R-COV-01').map(i => i.message);
  const frontendGaps = issues.filter(i => i.ruleId === 'R-COV-02').map(i => i.message);
  const tensions = Object.values(m.details).filter(d => d.tension)
    .map(d => ({ rule: d.path, note: d.tension! }));

  // 3.5) 架构切片：跨实体意图给全图摘要；单实体意图只带「该实体所属模块 + 相关跨聚合声明」
  const architecture = selectArchSlice(m, {
    scope: entity ? 'entity' : 'cross',
    entity,
    level,
    // 跨聚合重放/生成实现时带 txBoundary；纯问答只给模块摘要
    withTx: intent === 'gen-impl' || intent === 'replay-entity',
  });

  // 4) 契约摘要（代码段才带）；技术栈摘要（稳定）
  const contracts = (intent === 'gen-impl' || intent === 'replay-entity')
    ? readContractsDigest(root) : undefined;

  // 5) 人工备注：只带目标相关条（entity / 实现记录 / 相关 lint 目标），按 L7 控制量
  const annotations = loadAnnotations(root)
    .filter(a => matchAnnTarget(a, { entity, intent }))
    .map(a => ({ target: a.target.ref, tags: a.tags, text: a.body }));

  const filesIncluded = [spec ? `specs/.../${entity}-state.spec.md` : '', ...details.map(d=>d.name),
    ...(architecture?.adr ?? []).map(a=>a.id), ...annotations.map(a=>a.target)]
    .filter(Boolean);

  return {
    intent, target,
    systemHead: STABLE_SYSTEM_HEAD,          // 稳定头放最前（可缓存）
    context: { spec, details,
      preflight: { backendGaps, frontendGaps,
        archGaps: issues.filter(i=>i.ruleId.startsWith('R-ARCH-')).map(i=>i.message),
        tensions },
      contracts, stackProfile: readStackProfile(root), architecture, annotations },
    constraints: constraintsFor(intent, target),
    outputExpected: outputFor(intent, target),
    budget: { filesIncluded, estimatedTokens: estimateTokens(filesIncluded, level), level },
  };
}
```

```ts
// 架构切片选片器（L7：架构层同样「摘要优先、按意图裁剪」）
function selectArchSlice(m: Manifest, o:{scope:'entity'|'cross';entity?:string;level:string;withTx:boolean}) {
  const arch = m.architecture; if(!arch) return undefined;
  if (o.scope === 'entity' && o.entity) {
    const mods = arch.modules.filter(x=>x.owns.includes(o.entity));
    const names = new Set(mods.flatMap(x=>x.dependsOn));
    return { modules: arch.modules.filter(x=>names.has(x.name)||x.owns.includes(o.entity)),
      crossAggregate: arch.crossAggregate.filter(c=>c.from===o.entity||c.to===o.entity)
        .map(c=>({from:c.from,to:c.to,txBoundary:o.withTx?c.txBoundary:undefined,adr:c.adr})),
      adr: (o.level==='full'?arch.adr:arch.adr?.map(a=>({id:a.id,title:a.title,level:'summary'}))) };
  }
  // 跨实体意图（架构重放/依赖检查/全链路生成）：模块全图 + 依赖边（摘要）
  return { modules: arch.modules, crossAggregate: arch.crossAggregate,
    adr: arch.adr?.map(a=>({id:a.id,title:a.title,level:'summary'})) };
}
// 备注匹配：目标实体 / 该实体的实现记录 / 相关 lint 目标；pinned 备注恒带
function matchAnnTarget(a:any,o:{entity?:string;intent:string}):boolean{
  if(a.pinned) return true;
  if(o.entity && (a.target.ref===o.entity || a.target.ref.startsWith(o.entity+'.'))) return true;
  return a.tags?.includes('blocked') || a.tags?.includes('decision-pending');
}
```
> 架构切片同样遵守 L7：单实体重放只带「所属模块 + 与该实体相关的跨聚合交互 + 相关 ADR」，
> 不把整张架构图塞进每个包；跨聚合交互带 `txBoundary`，避免 agent 再猜跨聚合怎么调（§17）。
> **"按上下文"的两个不同含义（勿混）**：此处 `arch.entityContext`（实体→所属模块/限界上下文归属表）是**后端选片与架构切片**的依据，与 `arch.modules[].owns` 同源；而《UI 落地方案》§7.4 实体关系图顶部的"上下文下拉"只是拿同一张归属表做**前端视图过滤**，不触发 refresh、不写 SQLite、**不改变上下文包的选片结果**。两个"上下文"共享数据源，但一个是计算逻辑、一个是展示过滤。

### B.4.1 省 token 六招（实现约束）

| # | 招 | 落地 |
|---|---|---|
| 1 | bindsTo 直达选片，不全仓库搜 | `contextSelect.selectDetails`：只取目标实体绑定的 detail，最多 1~2 跳 |
| 2 | 摘要优先、按需展开 | `DetailSlice.level` 默认 `summary`；全文只在需要「为什么」/修订时给 |
| 3 | 按意图裁剪深度 | `replay-entity` 全量；`lint-fix` 只带报错片段；`chat` 摘要级 |
| 4 | 稳定系统头可缓存 | `cacheHead.ts` 字节级稳定（不变措辞放最前），命中 CLI 侧 prompt 缓存 |
| 5 | UI 呈现层默认不带 | `kind=ui` 只带 `layer=interaction`；`presentation` 仅生成前端代码时带 |
| 6 | 限定输出 | `constraints` 要求「只输出改了哪些文件 + diff 摘要」，不复述大段代码 |

```ts
// packages/agent-cli/src/cacheHead.ts
// 注意：这段措辞一旦上线尽量不改（改了缓存失效）；放包最前，变化的 spec 放后面
export const STABLE_SYSTEM_HEAD = [
  '你是Steamer 工作台的编码执行器。只按约束改指定文件；不改真相源 md 的规则语义。',
  '输出格式：先给「改动文件清单 + 每文件一句摘要」，再给 diff。不要复述全文。',
].join('\n');
```

### B.4.2 constraintsFor / outputFor（修订：不再回写 manifest）

```ts
function constraintsFor(intent: Intent, t: ContextPacket['target']): string {
  const table: Record<Intent, string> = {
    'replay-entity': `只改 src/${t.stack}/，不动 specs/；完成后在各实现文件头写 // @specHash <当前spec哈希>`,
    'gen-impl':      `基于伪代码生成 ${t.stack} 实现，不改 spec；产物放 src/${t.stack}/，写 @specHash 标记`,
    'gen-pseudo':    `仅生成/更新 assets/pdl/${t.entity}.pdl.md，不改 spec`,
    'revise-detail': `修订 detail ${t.detail}，保留「为什么」论证，标 status`,
    'resolve-tension':`对矛盾给出定稿建议，不改 spec（交人拍板）`,
    'chat':          `只回答，不落盘`,
    'lint-semantic': `只输出 suggestion（含 confidence），不落盘`,
    // ★ 预览草稿（§8.6 L2）：只画效果，不执行/不复制产物业务规则；绝不写真相源
    'gen-preview':   `仅生成一次性前端预览草稿到 .steamer/sandbox/${t.path ?? 'preview'}/；只画效果、不做业务判定；不改 specs/ details/ architecture/ adr/ src/；不写 index.db`,
  };
  return table[intent];
}
function outputFor(intent: Intent, t: ContextPacket['target']): string[] {
  const table: Record<Intent, string[]> = {
    'replay-entity': [`src/${t.stack}/${(t.entity ?? '').toLowerCase()}.ts`],
    'gen-impl':      [`src/${t.stack}/`],
    'gen-pseudo':    [`assets/pdl/${t.entity}.pdl.md`],
    'revise-detail': [`details/${t.detail}.detail.md`],
    'resolve-tension': [], 'chat': [], 'lint-semantic': [],
    'gen-preview':   [`.steamer/sandbox/${t.path ?? 'preview'}/`],   // gitignore, 非真相源
  };
  return table[intent];
}
```

### B.4.3 gen-preview 的上下文包与草稿隔离（§8.6 落地）

```ts
// 上下文包内容：目标 spec + UI detail「交互语义层」+ 目标栈 + 用户描述的"想看什么效果"
//   → buildPacket 中：details 仅取 kind=ui 且 layer=interaction 的切片（L7，presentation 默认不带）
//   → architecture / annotations / preflight 缺口对草稿非必需，可不带（进一步省 token）
//   → 新增字段 effectWish?: string（用户自然语言描述想看的效果）

// 草稿身份：scratch（第四类数据），.steamer/sandbox/<name>/，gitignore，可随时清空。
// 前端 iframe 隔离（不给 allow-same-origin）：规格数据由主应用 postMessage 传入，
// 预览代码不直接读文件系统、不触发 refresh、不进 invocation 之外的任何判定。
// 沉淀走 revise-detail 意图（显式动作，L3），草稿本身不自动升级为 UI detail/资产。
```

> **白名单约束（对附录A）**：`scan()` 仅扫 `specs/ details/ architecture/ adr/ src/ assets/pdl/`；`.steamer/sandbox/` 永不在白名单内，故草稿不会被 refresh 当真相源、也不会被 zcode 读到。

---

## B.5 adapter.ts —— 适配层接口

```ts
// packages/agent-cli/src/adapter.ts
import type { ContextPacket, CliResult, InvokeOpts } from './types.js';

export interface AgentCliAdapter {
  readonly name: string;
  invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult>;
}

const registry = new Map<string, AgentCliAdapter>();
export function registerAdapter(a: AgentCliAdapter) { registry.set(a.name, a); }
export function getAdapter(name: string): AgentCliAdapter {
  const a = registry.get(name); if (!a) throw new Error(`未注册适配器: ${name}`);
  return a;
}
```

---

## B.6 zcode.ts —— 真实 CLI 适配（**参数已按 ZCode 官方文档校准**）

> **来源**：ZCode（Z.ai ADE）官方 CLI 文档。以下参数名为真实值，非占位。
> **安装**：`npm i -g zcode`（⚠️ 不要装成 `zcode-agent-cli`，那是同名无关工具）。
> **注意**：zcode 自己的会话库在 `~/.zcode/cli/db/db.sqlite`，表结构是实现细节，**不要依赖**，我们只在 `sessions` 表存它返回的 `sessionId`。

### B.6.1 官方参数映射（我们用到 / 不用到的）

| 我们的概念 | zcode 真实参数 | 说明 |
|---|---|---|
| 项目隔离（cwd） | `--cwd <绝对路径>` | 官方：有效工作目录，用于项目配置、技能发现、**会话归属** |
| 任务内容（上下文包） | `--prompt <文本>`（短）／建议写文件后 `@file` 或读文件 | `-p` 不能当开关；**不要用裸位置参数**代替 prompt |
| 新会话 | （默认）`--prompt` 默认创建新会话 | 返回 JSON 含 `sessionId` |
| 续聊 | `--resume <sessionId>` | 与 `--continue` 互斥 |
| 续"最近会话" | `--continue` / `-c` | ⚠️ 并发任务**不要**依赖"最近"关联结果，我们一律用 `--resume` 显式 id |
| 权限模式 | `--mode plan\|build\|edit\|yolo\|guarded` | 生成代码写文件→`yolo`/`edit`；只读问答→`plan` |
| 结构化输出 | `--output-format text\|json\|stream-json` | 进度推送用 `stream-json`；一次性结果用 `json` |
| 简化 JSON | `--json` | 子命令支持时用；`--output-format` 优先 |
| 无彩色（机器解析） | `--no-color` | 官方非交互首调样例带此参数 |
| 目标模式（暂不用） | `--target` / `--target-replace` | 与 `--prompt` 互斥；持续推进目标才用 |
| 附件（暂不用） | `--attach <path>`（可重复） | 受模型媒体限制 |

**官方非交互首调样例**（我们 `plan` 模式自检可照抄）：
```bash
zcode --prompt "只用一句话回复 ready，不调用工具" --cwd /abs/project --mode plan --json --no-color
```

### B.6.2 适配器实现

```ts
// packages/agent-cli/src/zcode.ts
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentCliAdapter } from './adapter.js';
import type { ContextPacket, CliResult, InvokeOpts } from './types.js';

export interface ZcodeOptions {
  bin?: string;                 // 默认 'zcode'（npm i -g zcode；勿用 zcode-agent-cli）
  mode?: 'plan'|'build'|'edit'|'yolo'|'guarded';  // 默认 'yolo'（生成需写文件）
  outputFormat?: 'text'|'json'|'stream-json';      // 默认 'stream-json'
  timeoutMs?: number;
  packetAsFile?: boolean;       // 上下文包写临时文件，prompt 指向该文件（避免命令行超长）
}

export class ZcodeAdapter implements AgentCliAdapter {
  readonly name = 'zcode';
  constructor(private opt: ZcodeOptions = {}) {}

  invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult> {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const bin = this.opt.bin ?? 'zcode';
      const cwd = opts.cwd;                          // 项目隔离：cwd=项目根（官方会话归属依据）

      // 上下文包：写临时文件，prompt 让 agent 读取它（包大，不塞命令行）
      let promptText: string;
      if (this.opt.packetAsFile !== false) {
        const f = join(mkdtempSync(join(tmpdir(), 'steamer-')), 'packet.json');
        writeFileSync(f, JSON.stringify(packet, null, 2));
        promptText = `请读取上下文包文件 ${f} ，严格按其中 intent 与约束执行；只在其 cwd=${cwd} 范围内改动文件。`;
      } else {
        promptText = JSON.stringify(packet);
      }

      const args: string[] = [
        '--prompt', promptText,
        '--cwd', cwd,
        '--mode', this.opt.mode ?? 'yolo',
        '--output-format', this.opt.outputFormat ?? 'stream-json',
        '--no-color',
      ];
      // 续聊：显式 --resume <sessionId>（绝不用 --continue，避免并发错配）
      if (opts.session?.agentSessionId) args.push('--resume', opts.session.agentSessionId);

      const child = spawn(bin, args, { cwd, shell: false });
      let stdout = '', stderr = '';
      child.stdout.on('data', d => { stdout += d; opts.onChunk?.(String(d)); }); // stream-json 逐块上抛→SSE
      child.stderr.on('data', d => stderr += d);
      const timer = this.opt.timeoutMs ? setTimeout(() => child.kill('SIGTERM'), this.opt.timeoutMs) : undefined;

      child.on('close', code => { clearTimeout(timer);
        resolve({ ok: code === 0, exitCode: code ?? -1, stdout, stderr,
          changedFiles: [], sessionId: parseSessionId(stdout), durationMs: Date.now() - t0 }); });
      child.on('error', err => { clearTimeout(timer);
        resolve({ ok:false, exitCode:-1, stdout, stderr, changedFiles:[],
          durationMs: Date.now()-t0, ...({error:String(err)} as any) }); });
    });
  }
}

/**
 * 从 zcode 输出解析 sessionId。
 * 官方：--prompt 成功返回 JSON 含 sessionId（--output-format json / stream-json）。
 * 实现时按真实返回体取：json→直接读 .sessionId；stream-json→扫描事件流里含 sessionId 的首条。
 */
function parseSessionId(stdout: string): string | undefined {
  try { const j = JSON.parse(stdout); return j?.sessionId ?? j?.session?.id; }
  catch { const m = stdout.match(/"sessionId"\s*:\s*"([^"]+)"/); return m?.[1]; }
}
```

### B.6.3 config.json（可提交，不含密钥）

```json
{
  "bin": "zcode",
  "mode": "yolo",
  "outputFormat": "stream-json",
  "packetAsFile": true,
  "timeoutMs": 600000,
  "_comment": "参数名已按 ZCode 官方 CLI 校准。凭证由 `zcode login` 写入 ~/.zcode，不进本文件。"
}
```

---

## B.7 mock.ts —— 离线可跑（演示/测试不依赖真实 CLI）

```ts
// packages/agent-cli/src/mock.ts
import type { AgentCliAdapter } from './adapter.js';
import type { ContextPacket, CliResult } from './types.js';

export class MockAdapter implements AgentCliAdapter {
  readonly name = 'mock';
  constructor(private delayMs = 100) {}
  async invoke(p: ContextPacket): Promise<CliResult> {
    await new Promise(r => setTimeout(r, this.delayMs));
    const fakeFile = p.outputExpected[0] ?? 'mock.out';
    return { ok:true, exitCode:0, sessionId:`mock-${Date.now()}`,
      stdout:`[mock] ${p.intent} target=${JSON.stringify(p.target)} gaps=${p.context.preflight?.backendGaps.length??0}/${p.context.preflight?.frontendGaps.length??0} tokens≈${p.budget.estimatedTokens}`,
      stderr:'', changedFiles:[fakeFile], durationMs:this.delayMs };
  }
}
```

---

## B.8 runner.ts —— 发起 → (会话) → 调用 → 回写 → 触发 refresh

```ts
// packages/agent-cli/src/runner.ts
import { getAdapter } from './adapter.js';
import { buildPacket } from './packet.js';
import { writeback } from './writeback.js';
import { acquireSession, saveSessionId, shouldResume } from './session.js';
import { withLock, projectWriteLockPath } from '../../node/src/lock.js';
import { logInvocation } from './invocationLog.js';

export interface RunResult { packet: any; cli: any; written: string[]; }

export async function runIntent(root: string, adapterName: string, projectId: string,
  intent: any, target: any, opts: { resumeId?: string } = {}): Promise<RunResult> {

  const isWrite = intent !== 'chat' && intent !== 'lint-semantic';
  const runOnce = async () => {
    const { handle, row } = await acquireSession(dbOf(root), projectId, intent,
      { entity: target.entity, resumeId: opts.resumeId });
    const packet = await buildPacket(root, intent, target);
    const cli = await getAdapter(adapterName).invoke(packet, { cwd: root, session: handle });
    await saveSessionId(dbOf(root), row, cli);
    await logInvocation(root, { intent, target, packet, cli });     // §B.9
    const written = cli.ok ? await writeback(root, intent, target, cli) : [];
    return { packet, cli, written };
  };
  // 写类意图按项目串行；只读可并发
  return isWrite ? withLock(projectWriteLockPath(root), runOnce) : runOnce();
}
```

### B.8.1 ★改写 writeback.ts —— 只写源码标记 + 触发 refresh（L6）

```ts
// packages/agent-cli/src/writeback.ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

/**
 * 回写铁律：CLI 不直接改索引(manifest/index.db/分片)。
 * 1) 代码类意图：agent 已在源码写 @specHash 标记（若没写，这里按当前 spec 哈希补盖）
 * 2) 调 `steamer manifest refresh` 从真相源+源码全量重建索引（声明依赖见主文档 §3）
 */
export async function writeback(root: string, intent: string, t: any, cli: any): Promise<string[]> {
  const out: string[] = [];
  if ((intent === 'gen-impl' || intent === 'replay-entity') && t.entity && t.stack) {
    const f = `src/${t.stack}/${t.entity.toLowerCase()}.${t.stack === 'python' ? 'py' : 'ts'}`;
    const specHash = await currentSpecHash(root, t.entity);
    await ensureSpecHashStamp(root, f, specHash);   // 缺标记则补；已有则不动
    out.push(f);
  }
  // revise-detail / resolve-tension：CLI 已改 md；索引里 detail 的 kind/bindsTo/status 由 refresh 重扫
  await exec('node', ['bin/steamer.js', 'manifest', 'refresh'], { cwd: root }); // 触发重建
  out.push('.steamer/index.db', '.steamer/manifest/');
  return out;
}
```

---

## B.9 ★新增 invocation_log —— token 成本可观测（主文档 §16）

```sql
CREATE TABLE IF NOT EXISTS invocation_log (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL,
  intent           TEXT NOT NULL,
  entity_name      TEXT,
  files_included   TEXT NOT NULL,   -- JSON 数组
  budget_level     TEXT,            -- full | summary
  estimated_tokens INTEGER,
  input_tokens     INTEGER,         -- CLI 实际回报（usage）
  output_tokens    INTEGER,
  cache_read_tokens INTEGER,
  duration_ms      INTEGER,
  ok               INTEGER,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invocation_project ON invocation_log(project_id, created_at);
```

用途：跑一段时间后按 intent 聚合，看「哪类意图包太大/太贵」，针对性调选片策略。

---

## B.10 bin/steamer.ts —— 命令行入口

```ts
#!/usr/bin/env node
// 用法:
//   steamer intent replay-entity --entity Lot --stack python [--adapter zcode] [--resume <id>]
//   steamer session list --project <id>        查看历史会话
//   steamer manifest refresh                    重建索引（附录A）
import { runIntent } from '../src/runner.js';
import { registerAdapter } from '../src/adapter.js';
import { ZcodeAdapter } from '../src/zcode.js';
import { MockAdapter } from '../src/mock.js';

registerAdapter(new ZcodeAdapter());
registerAdapter(new MockAdapter());

const [, , cmd, subOrIntent, ...rest] = process.argv;
const arg = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i+1] : undefined; };

if (cmd === 'intent') {
  const adapter = arg('adapter') ?? 'zcode';
  runIntent(process.cwd(), adapter, arg('project') ?? 'default', subOrIntent as any,
    { entity: arg('entity'), stack: arg('stack'), detail: arg('detail'), path: arg('path') },
    { resumeId: arg('resume') }
  ).then(r => {
    console.log('ok:', r.cli.ok, 'exit:', r.cli.exitCode);
    console.log('stdout:', r.cli.stdout.slice(0, 500));
    console.log('written:', r.written);
    process.exit(r.cli.ok ? 0 : 1);
  });
} else { console.error('用法: steamer intent <intent> ... | steamer session list | steamer manifest refresh'); process.exit(1); }
```

---

## B.11 网站侧调用（意图按钮 → 后端 API）

```ts
// 网站：/progress/:entity 页「重放此实体」按钮
async function replay(entity: string, stack: string) {
  const res = await fetch('/api/intent', { method:'POST',
    headers:{'content-type':'application/json'},
    body: JSON.stringify({ intent:'replay-entity', entity, stack, adapter:'zcode' }) });
  const json = await res.json();
  // 后端 SSE 推送 CLI 进度（stream-json）；完成后前端刷新工作区
  await loadWorkspace();
  return json;
}
```

```ts
// 后端 Hono 路由（SSE 流式推送 CLI 进度）
// POST /api/intent      → 异步跑 steamer intent ...，立即返回 taskId
// GET  /api/intent/:id/events → SSE（Hono streamSSE），转发 CLI stream-json
// GET  /api/sessions?project=  → 历史会话列表（续聊入口）
// 会话线程面板：chat 意图传 sessionId 续聊；「重置对话」= 不传 resume 直接新开（零成本）
```

---

## B.12 配置与校验

```json
// packages/agent-cli/config.json（可提交，不含密钥）
{
  "defaultAdapter": "zcode",
  "adapters": {
    "zcode": {
      "bin": "zcode",
      "mode": "yolo",
      "outputFormat": "stream-json",
      "packetAsFile": true,
      "timeoutMs": 600000,
      "_comment": "参数已按 ZCode 官方 CLI 校准：--prompt/--cwd/--mode/--output-format/--resume/--no-color。凭证由 `zcode login` 写入 ~/.zcode，不进本文件。勿装 zcode-agent-cli（同名无关工具）。"
    }
  }
}
```

- **上下文包 schema 校验**：用 zod/JSON Schema 校验 `ContextPacket`（intent 枚举、target 必填项、outputExpected 非空、budget 必填）。
- **✅ zcode 参数已按官方文档校准**（不再是占位）：`--prompt`（非开关、非位置参数）、`--cwd`（项目隔离+会话归属）、`--mode plan|build|edit|yolo|guarded`、`--output-format text|json|stream-json`、`--resume <id>`（与 `--continue` 互斥，我们只用显式 resume）、`--json`、`--no-color`。sessionId 从 `--output-format json|stream-json` 的返回体 `.sessionId` 读取。
- **仍需在目标机器实测确认的（不影响上层代码）**：① `stream-json` 事件流里 `sessionId` 具体出现在哪条事件（首次 `system` 事件 or 结束事件）；② `--mode guarded` 在目标 zcode 版本是否可用（旧构建可能缺）；③ 上下文包若超 `--prompt` 长度上限，改用"agent 读文件"模式（当前 `packetAsFile=true` 已规避）。这三点只改 `parseSessionId`/config，不动接口。

---

## B.13 验收（对应主文档 D5 验收项）

- [ ] `buildPacket` 默认只含目标 spec + bindsTo 直达 detail（摘要级），不整仓库扫。
- [ ] 单实体包只带相关模块+跨聚合摘要；跨实体包才带模块全图；`txBoundary` 在重放/生成实现时注入。
- [ ] 人工备注只带目标相关条 + pinned/blocked/decision-pending；agent 只读不改原话（§3.7）。
- [ ] 预检缺口含 `archGaps`（R-ARCH-01~04）。
- [ ] 不同 intent 的包大小有明显差异（replay 全量 > lint-fix 片段）。
- [ ] `kind=ui` detail 默认只带 interaction 层；presentation 层仅在生成前端时带。
- [ ] 系统头字节级稳定（连续两次生成 diff 为空）。
- [ ] 任务意图（replay/gen-impl/...）每次都新开会话；chat 可续聊。
- [ ] 项目 A 的 agent 进程 cwd=项目A，读写不到项目 B。
- [ ] 两个写类意图并发：第二个排队等锁；只读意图不被锁阻塞。
- [ ] CLI 完成后**索引未被直接写**；源码出现/补上 `@specHash`；refresh 后 sync 正确。
- [ ] `invocation_log` 每次调用都记录 files_included 与 token 数。
- [ ] MockAdapter 可在无 zcode 环境跑通全链路（演示/测试）。
- [ ] `gen-preview` 输出落在 `.steamer/sandbox/<name>/`（gitignore），不改任何真相源目录；包只带 spec + UI 交互语义层 + 目标栈 + 效果描述。
- [ ] 草稿经 iframe（无 allow-same-origin）+ postMessage 渲染，`git status` 无真相源变更，refresh 不扫到草稿（§8.6）。
