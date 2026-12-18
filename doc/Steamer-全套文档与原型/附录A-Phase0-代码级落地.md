# 附录 A · Phase 0 代码级落地（manifest=派生索引 + refresh 引擎 + lint 规则）

> 配套主文档《Steamer 实现规格》v2.0。
> 本附录把 Phase 0（D1 进度索引 + D2 lint 规则层）细化到**类型定义 + 函数签名 + 判定逻辑伪实现**，agent 可直接据此编码，无需再设计。
> **v2.0 关键变更**：manifest 从「维护型资产」改为「**refresh 从真相源重建的派生缓存**」(L6)；存储改为 **SQLite 权威(`core/`纯逻辑 + `node/`适配) + 分片 JSON 导出**；新增 refresh 引擎(事务/WAL/单飞锁/原子导出/确定性输出)。
> 约定：TypeScript，ES2022，`strict`。路径相对**项目根**（项目自包含于 `.steamer/`）。

---

## A.1 目录与文件布局（遵循 L5 分层：core 纯逻辑 / node 适配）

```
packages/
  core/                         # 零框架、零 node:IO 副作用（可单测、可复用）
    src/
      progress/
        types.ts               # 索引与 lint 的全部类型（纯类型）
        hash.ts                # 稳定哈希（仅用纯函数；node:crypto 的 hashFile 由 node 层注入）
        refresh.ts             # refresh 纯逻辑：facts→索引 的重建/差量计算（不碰IO）
        sync.ts                # sync=stale 判定纯函数
        lint/
          index.ts  rules/...  semantic.ts（同下）
    package.json
  node/                         # 唯一碰 node: 内置模块处
    src/
      scan.ts                  # 扫 specs/details/src → ScanFacts
      sqlite.ts                # SQLite 索引读写(WAL)、分片JSON导出(tmp+rename)
      lock.ts                  # advisory 单飞锁(.steamer/.refresh.lock, pid)
      refreshRunner.ts         # 编排: 加锁→事务→调core.refresh→提交→导出分片
    package.json
.steamer/
  index.db                     # SQLite 权威索引（gitignore）
  manifest/                    # 分片导出（进git, 可diff）
    index.json                 # 摘要: 实体名→状态→路径
    entities/Lot.json ...
  .refresh.lock                # 单飞锁（运行时）
```

---

## A.2 types.ts —— manifest 与 lint 类型（完整定义）

```ts
// packages/progress/src/types.ts

/** 链路 5 段，顺序固定 */
export type PipelineStage = 'spec' | 'pseudo' | 'impl' | 'test' | 'sync';

/** 每段状态 */
export type StageState = 'absent' | 'draft' | 'done' | 'stale' | 'blocked' | 'unknown';

/** 支持的栈（可扩 python 等） */
export type Stack = 'ts' | 'python' | 'vue3' | (string & {});

export interface StageRecord {
  state: StageState;
  version?: string;        // spec 段用，如 v1
  path?: string;           // 产物相对路径
  updatedAt?: string;      // ISO8601
}

/** 前后端分别记录；同一实体可多条（backend-ts / frontend-vue3 ...） */
export interface ImplRecord {
  side: 'backend' | 'frontend';
  stack: Stack;
  path?: string;
  codeHash?: string;       // 实现文件哈希
  specHashAtGen?: string;  // 生成时依据的 spec 哈希（sync 判定用）
  updatedAt?: string;
  // 覆盖面：实现方声明（可选，越全越准）
  declaredCoverage?: { commands?: string[]; invariants?: string[] };
  // 测试结果：完整度/正确度最可信判据
  testResult?: { total: number; passed: number; lastRunAt?: string };
  // —— 以下 refresh 派生，不手填 ——
  sync: 'synced' | 'stale' | 'unknown';
  completeness: 'none' | 'partial' | 'complete' | 'unknown';
}

export interface SyncRecord {
  state: Extract<StageState, 'done' | 'stale' | 'absent' | 'unknown'>;
  reason?: string;         // stale 时：如 "spec 改于 impl 之后"
  currentSpecHash?: string;
  specHashAtGen?: string;
}

/** 前端泳道（UI detail → 前端实现 → 交互测试） */
export interface FrontendLane {
  uiDetail: StageRecord;
  impl: StageRecord;
  test: StageRecord & { passRate?: number; lastRun?: string };
}

/** 架构泳道（arch-design → arch-impl → arch-check），见主规格 §17 */
export interface ArchLane {
  design: StageRecord;     // architecture/ + adr/ 是否齐
  impl: StageRecord;       // 模块/集成代码是否实现
  check: StageRecord & { depCycle?: boolean; lastRun?: string };
}

export interface EntityProgress {
  spec: StageRecord;
  pseudo: StageRecord;
  impl: Record<string, ImplRecord>;   // key = `${side}:${stack}`
  test: StageRecord & { contractPass?: boolean; total?: number; passed?: number; lastRun?: string };
  sync: SyncRecord;
  fe?: FrontendLane;      // 前端泳道（有 ui detail 时）
  arch?: ArchLane;         // 架构泳道（跨实体，实体侧只放引用摘要）
}

export interface DetailRecord {
  status: 'draft' | 'final' | 'deprecated';
  kind: 'behavior' | 'ui' | 'integration';   // 见主规格 §14/§17
  bindsTo: string[];       // 绑定的实体名
  path: string;
  tension?: string;        // 未决张力简述（存在即提示）
  summary?: string;        // 一句话摘要（L7 分层加载，默认进包）
  // ui 专用：交互语义层 vs 呈现层分离
  layers?: { semantic?: string; presentation?: string };
}

/** 实体关联边（refresh 解析 spec 声明得到，派生、只读），见《UI 落地方案》§7.4 关系图 */
export type RelationKind = 'logical-fk' | 'aggregate-ref' | 'bindsTo';
export interface RelationEdge {
  from: string;            // 实体名
  to: string;              // 实体名
  kind: RelationKind;      // 逻辑外键 / 聚合引用 / bindsTo（线型区分）
  field?: string;          // 触发关联的字段/引用点
}

/** 架构层记录（architecture/ 索引，跨实体），见主规格 §17 */
export interface ArchRecord {
  /** 实体 → 所属模块/限界上下文（来源：spec frontmatter 或 architecture 声明） */
  entityContext: Record<string, string>;
  modules: { name: string; owns: string[]; dependsOn: string[] }[];
  crossAggregate: { from: string; to: string; txBoundary?: string; async?: boolean }[];
  integration?: { name: string; kind: string }[];
  deployment?: { topology: string };
  adr: { id: string; title: string; status: 'proposed' | 'accepted' | 'deprecated' }[];
}

/** 人工备注（注解层，独立存储，refresh 不清空），见主规格 §3.7 */
export interface Annotation {
  id: string;
  target: { type: 'entity' | 'impl' | 'lint' | 'progress'; ref: string };
  body: string;
  author: string;
  createdAt: string;
  updatedAt?: string;
  tags: ('wip' | 'blocked' | 'decision-pending' | 'known-issue' | 'note')[];
  pinned?: boolean;
}

export interface Manifest {
  version: 1;
  updatedAt: string;
  schemaVersion: number;   // 结构变更触发全量重建
  pipeline: PipelineStage[];
  stacks: Stack[];
  entities: Record<string, EntityProgress>;
  details: Record<string, DetailRecord>;
  relations: RelationEdge[];   // 实体关联边（refresh 从 spec 声明解析，供 /api/relations 渲染，只读）
  architecture?: ArchRecord;   // 架构层索引（refresh 扫 architecture/ + adr/），含 entityContext
  // 注：annotations 不进 Manifest（独立文件 .steamer/annotations.jsonl，JSONL 追加式，refresh 不重建）
  // 注：.steamer/sandbox/（agent 生成预览草稿,§8.6）永不被 scan 扫到——白名单只含下列目录
}

/** ===== lint 类型 ===== */
export type LintLevel = 'error' | 'warn' | 'info' | 'suggestion';
export interface LintIssue {
  ruleId: string;
  level: LintLevel;
  target: string;          // 文件/实体/字段定位
  message: string;
  confidence?: number;     // 语义层 0~1
  fixable?: boolean;       // 是否可自动修复
}
export interface LintRule {
  id: string;
  level: LintLevel;
  run(ctx: LintContext): LintIssue[] | Promise<LintIssue[]>;
}
export interface LintContext {
  manifest: Manifest;
  specs: ParsedSpec[];     // 解析器产物
  details: ParsedDetail[];
  repoRoot: string;
  readFile(p: string): string;
  fileExists(p: string): boolean;
  hash(p: string): string; // 稳定哈希
}
```

---

## A.3 hash.ts —— 稳定哈希（sync 判定的地基）

```ts
// packages/progress/src/hash.ts
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** 规范化：统一换行为 LF、去行尾空格、去 BOM。避免跨平台误报 stale */
export function normalize(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
          .replace(/[ \t]+$/gm, '').replace(/^\uFEFF/, '');
}

export function hashContent(content: string): string {
  return createHash('sha256').update(normalize(content)).digest('hex').slice(0, 16);
}

export function hashFile(path: string): string {
  return hashContent(readFileSync(path, 'utf8'));
}
```

> **开放问题落地（主文档 §12.3）**：键序问题只影响 JSON；md 是文本，规范化换行+行尾空格即足够。若将来对 JSON 段落哈希，需递归排序键。

---

## A.4 scan + refresh 引擎 —— manifest 是 rebuild 出来的，不是维护出来的（L6）

> **核心**：manifest/索引无人手改。它 = refresh 从真相源 **全量重建**的派生缓存。以下分「core 纯逻辑」与「node 适配」两层（L5）。

### A.4.1 node/scan.ts —— 扫原始事实（唯一碰 IO 的扫描）

```ts
// packages/node/src/scan.ts
import { globSync } from 'node:fs';
import { readFileSync } from 'node:fs';

export interface ScanFacts {
  specFiles: string[];                 // specs/**/*.spec.md
  pseudoFiles: string[];               // assets/pdl/*.pdl.md
  implFiles: Record<string, string[]>; // stack -> 实现文件
  detailFiles: string[];               // details/**/*.detail.md
  archFiles: string[];                 // architecture/**/*.md（架构层，§17）
  adrFiles: string[];                  // adr/**/*.md
}
// ★ scan 白名单：仅下列真相源/资产目录。.steamer/ 下一切（含 sandbox/ 草稿）都不在白名单内，
//   故临时预览草稿绝不会被当真相源、不会污染索引、不会被 zcode 误读（§8.6 边界2）。
export function scan(root: string): ScanFacts {
  return {
    specFiles:   globSync(`${root}/specs/**/*.spec.md`),
    pseudoFiles: globSync(`${root}/assets/pdl/*.pdl.md`),
    implFiles:   { ts: globSync(`${root}/src/**/*.ts`) },
    detailFiles: globSync(`${root}/details/**/*.detail.md`),
    archFiles:   globSync(`${root}/architecture/**/*.md`),
    adrFiles:    globSync(`${root}/adr/**/*.md`),
  };
}
/** 读实现文件内嵌的 specHashAtGen 标记（CLI 生成代码时写入，如: // @specHash xxxxx） */
export function readSpecHashAtGen(implFile: string): string | undefined {
  const m = readFileSync(implFile,'utf8').match(/@specHash\s+([a-f0-9]+)/);
  return m?.[1];
}
```

### A.4.2 core/refresh.ts —— 纯重建逻辑（无 IO，可单测）

```ts
// packages/core/src/progress/refresh.ts
import type { Manifest, EntityProgress, SyncRecord } from './types.js';
import { decideSync } from './sync.js';

export interface RefreshInput {
  facts: { specFiles:string[]; pseudoFiles:string[];
           implFiles:Record<string,string[]>; detailFiles:string[] };
  hashFile: (p:string)=>string;          // 由 node 层注入（core 不碰 fs）
  readSpecHashAtGen: (p:string)=>string|undefined;
  now: ()=>string;
  entityNameOf: (p:string)=>string;
}
/** 纯函数：facts → 全新 Manifest。不读旧 manifest 的状态字段（全量重建），
 *  仅可参考旧 updatedAt 之类非判定字段——判定字段一律重算，杜绝陈旧。 */
export function rebuildIndex(inp: RefreshInput): Manifest {
  const m = blankManifest(inp.now);
  for (const specPath of inp.facts.specFiles.sort()) {     // 排序→确定性输出
    const name = inp.entityNameOf(specPath);
    const cur = inp.hashFile(specPath);
    const e: EntityProgress = blankEntity();
    e.spec = { state:'done', path:specPath, updatedAt:inp.now() };
    // 各 stack 实现 + sync 判定
    for (const stack of Object.keys(inp.facts.implFiles)) {
      const implFile = inp.facts.implFiles[stack].find(f=>f.includes(name));
      if (implFile) {
        const atGen = inp.readSpecHashAtGen(implFile);
        e.impl[stack] = { state:'done', path:implFile,
          codeHash:inp.hashFile(implFile), specHashAtGen:atGen, updatedAt:inp.now() };
      }
    }
    e.sync = decideSync(e, cur);
    m.entities[name] = e;
  }
  // details（含 kind 维度，见 §14）
  for (const dp of inp.facts.detailFiles.sort()) { /* 解析 kind/bindsTo/status/tension */ }
  // architecture：实体→上下文归属 + 模块/跨聚合/ADR（见主规格 §17）
  m.architecture = inp.parseArchitecture(inp.facts.archFiles, inp.facts.adrFiles, m.entities);
  // relations：仅从 spec 的关联声明 + detail 的 bindsTo 派生，不手画、不落真相源（L6）
  m.relations = inp.parseRelations(inp.facts.specFiles, m.details, m.architecture?.entityContext ?? {});
  return m;
}
```

```ts
// packages/node/src/relations.ts —— 实体关联边解析器（refresh 时调用，纯派生）
// 三条硬约束：
//  1) 只读 spec 的关联声明（逻辑外键/聚合引用）与 detail.bindsTo，不读任何"画好的图"
//  2) 输出的边只进 SQLite 索引，绝不反向写 specs/
//  3) 边带 kind 供前端用线型区分；context 取自 architecture.entityContext（同一张归属表）
export function parseRelations(
  specFiles: string[], details: Manifest['details'], entityContext: Record<string,string>
): RelationEdge[] {
  const out: RelationEdge[] = [];
  const known = new Set(Object.keys(entityContext)); // 归属表即实体名集合（兜底再并上 spec 文件名）
  for (const sf of specFiles) {
    const from = inp.entityNameOf(sf);
    for (const r of inp.parseFieldRefs(sf)) {          // spec 里声明的逻辑外键/聚合引用
      out.push({ from, to:r.to, kind:r.kind, field:r.field });
    }
  }
  // bindsTo：同一 detail 绑定到多个实体 → 这些实体之间建"共绑定规则"边（节点集仍只含实体）
  for (const d of Object.values(details)) {
    const es = [...new Set(d.bindsTo)].filter(e=>known.has(e));
    for (let i=0;i<es.length;i++) for (let j=i+1;j<es.length;j++)
      out.push({ from:es[i], to:es[j], kind:'bindsTo', field:d.path });
  }
  // 确定性输出：排序去重（与 §3.4 确定性输出一致，保证 git diff 干净）
  return out.filter(e=>e.from && e.to && e.from!==e.to)
            .filter((e,i,a)=>a.findIndex(x=>x.from===e.from&&x.to===e.to&&x.kind===e.kind&&x.field===e.field)===i)
            .sort((a,b)=>(a.from+a.kind+a.to+(a.field??'')).localeCompare(b.from+b.kind+b.to+(b.field??'')));
}
```

> **前端消费**：`/api/relations?context=` 读 `m.relations` + `m.architecture.entityContext` 渲染；`context` 仅做**视图过滤**，不触发 refresh、不写库、不与 L7 上下文包选片混用（同名"上下文"是两件事）。

```ts
// packages/core/src/progress/sync.ts —— 有代码≠同步的唯一判据
export function decideSync(e: EntityProgress, curSpecHash: string): SyncRecord {
  const doneImpl = Object.values(e.impl).find(i=>i.state==='done' && i.specHashAtGen);
  if (!doneImpl) return { state:'absent', };
  return doneImpl.specHashAtGen === curSpecHash
    ? { state:'done', currentSpecHash:curSpecHash, specHashAtGen:doneImpl.specHashAtGen }
    : { state:'stale', reason:'spec 改于 impl 之后',
        currentSpecHash:curSpecHash, specHashAtGen:doneImpl.specHashAtGen };
}
```

```ts
// packages/core/src/progress/completeness.ts —— "实现到一半"判定（确定性）
// 双维度: sync(结构性/同步性, decideSync 管) + completeness(完整性/正确性, 本文件管)
import type { ImplRecord } from './types.js';

export function decideCompleteness(rec: {
  hasImplFile: boolean;
  testResult?: { total: number; passed: number };
  declaredCoverage?: { commands?: string[]; invariants?: string[] };
  specDeclared?: { commands?: string[]; invariants?: string[] }; // spec 声明面
}): ImplRecord['completeness'] {
  if (!rec.hasImplFile) return 'none';
  const testAllPass = rec.testResult
    && rec.testResult.total > 0 && rec.testResult.passed >= rec.testResult.total;
  const covComplete = coverageEquals(rec.declaredCoverage, rec.specDeclared);
  if (testAllPass && covComplete) return 'complete';
  if (!rec.testResult && !rec.declaredCoverage) return 'unknown'; // 无测试无声明面→不猜
  return 'partial';   // 有文件但测试红 或 覆盖面<声明面
}

function coverageEquals(
  declared?: { commands?: string[]; invariants?: string[] },
  spec?: { commands?: string[]; invariants?: string[] },
): boolean {
  if (!spec) return false;
  const dCmd = new Set(declared?.commands ?? []);
  const dInv = new Set(declared?.invariants ?? []);
  return (spec.commands ?? []).every(c => dCmd.has(c))
      && (spec.invariants ?? []).every(i => dInv.has(i));
}

// 汇总展示: 同一实体的多条 ImplRecord(前后端各栈) 取"最差"作为该实体完成度
export function rollupCompleteness(list: ImplRecord['completeness'][]): ImplRecord['completeness'] {
  const rank = { none:0, unknown:1, partial:2, complete:3 } as const;
  if (list.length === 0) return 'none';
  return list.reduce((a, b) => rank[a] <= rank[b] ? a : b);
}
```

### A.4.3 node/refreshRunner.ts —— 编排：锁 + 事务 + 导出（原子性）

```ts
// packages/node/src/refreshRunner.ts
import { scan, readSpecHashAtGen } from './scan.js';
import { rebuildIndex } from '@steamer/core/progress/refresh.js';
import { hashFile } from '@steamer/core/progress/hash.js';
import { withLock } from './lock.js';
import { openDb, txn, exportShards } from './sqlite.js';

/**
 * 全量 refresh：单飞锁 + SQLite 事务 + 原子导出分片。
 * 崩溃不留半成品；WAL 下看板读旧快照不阻塞。
 */
export async function refresh(projectRoot: string): Promise<void> {
  await withLock(`${projectRoot}/.steamer/.refresh.lock`, async () => {
    const facts = scan(projectRoot);
    const manifest = rebuildIndex({
      facts, hashFile:(p)=>hashFile(`${projectRoot}/${p}`),
      readSpecHashAtGen:(p)=>readSpecHashAtGen(`${projectRoot}/${p}`),
      now:()=>new Date().toISOString(), entityNameOf,
    });
    const db = openDb(`${projectRoot}/.steamer/index.db`);
    txn(db, ()=>{                        // 事务: commit 前对外不可见
      db.exec('DELETE FROM entities');   // 全量重建（规模小，不做增量）
      for (const [name,e] of Object.entries(manifest.entities))
        insertEntity(db, name, e);       // 排序后写入→确定性
      setMeta(db, 'schemaVersion', 1);
      setMeta(db, 'updatedAt', manifest.updatedAt);
    });
    await exportShards(projectRoot, manifest);   // SQLite 提交后再导出分片(tmp+rename)
  });
}
```

```ts
// packages/node/src/lock.ts —— advisory 单飞锁（两次 refresh 重叠则跳过）
import { openSync, closeSync, writeSync, readFileSync } from 'node:fs';
export async function withLock(lockPath:string, fn:()=>Promise<void>):Promise<void>{
  try {
    const fd = openSync(lockPath, 'wx');         // 排他创建，已存在则抛
    writeSync(fd, String(process.pid)); closeSync(fd);
    try { await fn(); } finally { /* unlink lockPath */ }
  } catch { /* 拿不到锁: 已有 refresh 在跑，直接跳过（反正马上刷完） */ }
}
```

```ts
// packages/node/src/sqlite.ts —— WAL + 分片原子导出
import Database from 'node:sqlite';            // Node 内置 node:sqlite（或 better-sqlite3）
export function openDb(p:string){ const db=new Database(p); db.exec('PRAGMA journal_mode=WAL'); return db; }
export function txn(db,tx){ db.exec('BEGIN'); try{ tx(); db.exec('COMMIT'); }catch(e){ db.exec('ROLLBACK'); throw e; } }
export async function exportShards(root:string, m:Manifest){
  // 每实体: 写 entities/<Name>.json.tmp → rename 覆盖；index.json 最后写(提交点)
  for(const [n,e] of Object.entries(m.entities)) await atomicWriteJson(`${root}/.steamer/manifest/entities/${n}.json`, e);
  await atomicWriteJson(`${root}/.steamer/manifest/index.json`, summaryOf(m));
}
// atomicWriteJson: write .tmp → rename（同文件系统 rename 原子）
```

> **为将来增量预留（现在不做）**：`file_state(path,mtime,hash)` 水印表、`detail→实体` 反向索引（级联失效）、`schemaVersion`（结构变更触发一次全量）。当前一律全量重建。

### A.4.4 CLI 回写只写源码标记，不写索引（L6 关键）

```ts
// CLI 完成代码生成后：把 specHashAtGen 写进源码，再触发 refresh。绝不直接改索引。
export function stampSpecHash(implFile:string, specHash:string){
  // 在文件头插入/更新: // @specHash <hash>
}
// 流程: CLI 写源码+stampSpecHash → steamer manifest refresh → 索引自动重算 sync
```

---

## A.5 lint 规则层 —— 9 条纯函数规则

### A.5.1 运行器 index.ts

```ts
// packages/progress/src/lint/index.ts
import type { LintRule, LintIssue, LintContext } from '../types.js';
import { R_LINK_01 } from './rules/R-LINK-01.js';
import { R_STATE_01 } from './rules/R-STATE-01.js';
import { R_REACH_01 } from './rules/R-REACH-01.js';
import { R_INV_01 } from './rules/R-INV-01.js';
import { R_SYNC_01 } from './rules/R-SYNC-01.js';
import { R_COV_01 } from './rules/R-COV-01.js';
import { R_PIPE_01 } from './rules/R-PIPE-01.js';
import { R_ENUM_01 } from './rules/R-ENUM-01.js';
import { R_DUP_01 } from './rules/R-DUP-01.js';

export const RULES: LintRule[] =
  [R_LINK_01,R_STATE_01,R_REACH_01,R_INV_01,R_SYNC_01,R_COV_01,R_PIPE_01,R_ENUM_01,R_DUP_01];

export async function runLint(ctx: LintContext): Promise<LintIssue[]> {
  const out: LintIssue[] = [];
  for (const r of RULES) out.push(...(await r.run(ctx)));
  return out;
}
```

### A.5.2 各规则实现（判定逻辑）

```ts
// R-LINK-01: bindsTo 指向的 detail 文件存在
export const R_LINK_01: LintRule = { id:'R-LINK-01', level:'error', run(ctx){
  const issues=[];
  for(const [name,d] of Object.entries(ctx.manifest.details))
    for(const b of d.bindsTo)
      if(!ctx.fileExists(`specs/core/${b.toLowerCase()}-state.spec.md`))
        issues.push({ruleId:'R-LINK-01',level:'error',target:`details/${name}`,
          message:`bindsTo 指向不存在的实体 spec: ${b}`});
  return issues;
}};
```

```ts
// R-STATE-01: 转移 from/to 在状态集合内
export const R_STATE_01: LintRule = { id:'R-STATE-01', level:'error', run(ctx){
  const issues=[];
  for(const s of ctx.specs){ const set=new Set(s.states.map(x=>x.name));
    for(const t of s.transitions){
      if(!set.has(t.from)) issues.push({ruleId:'R-STATE-01',level:'error',
        target:`${s.name}.${t.action}`,message:`from 状态不存在: ${t.from}`});
      if(!set.has(t.to)) issues.push({ruleId:'R-STATE-01',level:'error',
        target:`${s.name}.${t.action}`,message:`to 状态不存在: ${t.to}`});
    }}
  return issues;
}};
```

```ts
// R-REACH-01: 初始态不可达的死状态
export const R_REACH_01: LintRule = { id:'R-REACH-01', level:'warn', run(ctx){
  const issues=[];
  for(const s of ctx.specs){
    const adj=new Map<string,string[]>(); s.transitions.forEach(t=>
      (adj.get(t.from)??adj.set(t.from,[]).get(t.from)!).push(t.to));
    const seen=new Set<string>(); const stack=[s.initial];
    while(stack.length){const c=stack.pop()!; if(seen.has(c))continue; seen.add(c);
      (adj.get(c)??[]).forEach(n=>stack.push(n));}
    s.states.map(x=>x.name).filter(n=>!seen.has(n)).forEach(n=>
      issues.push({ruleId:'R-REACH-01',level:'warn',target:`${s.name}.${n}`,
        message:`从初始态 ${s.initial} 不可达的死状态: ${n}`}));
  return issues;
}};
```

```ts
// R-INV-01: 不变式引用的字段在实体属性中存在
export const R_INV_01: LintRule = { id:'R-INV-01', level:'error', run(ctx){
  const issues=[];
  for(const s of ctx.specs){ const fields=new Set(s.attributes.map(a=>a.name));
    for(const inv of s.invariants??[])
      for(const ref of extractFieldRefs(inv.expr))     // 从表达式抽字段名
        if(!fields.has(ref)) issues.push({ruleId:'R-INV-01',level:'error',
          target:`${s.name}.${inv.id}`,message:`不变式引用不存在字段: ${ref}`});
  return issues;
}};
```

```ts
// R-SYNC-01: impl.codeHash 对应 spec 版本 == 当前 spec 版本（回写 manifest.sync）
export const R_SYNC_01: LintRule = { id:'R-SYNC-01', level:'warn', run(ctx){
  const issues=[];
  for(const [name,e] of Object.entries(ctx.manifest.entities)){
    for(const [stack,impl] of Object.entries(e.impl)){
      if(impl.state!=='done'||!impl.specHashAtGen) continue;
      const cur=ctx.hash(e.spec.path!);
      if(cur!==impl.specHashAtGen){ issues.push({ruleId:'R-SYNC-01',level:'warn',
        target:`${name}.impl.${stack}`,fixable:true,
        message:`实现基于的 spec 已变更，需重放 (specHashAtGen=${impl.specHashAtGen} cur=${cur})`});
        e.sync={state:'stale',reason:'spec 改于 impl 之后',
          currentSpecHash:cur,specHashAtGen:impl.specHashAtGen};
      }
    }}
  return issues;
}};
```

```ts
// R-COV-01: 聚合缺「事务边界/并发/查询」三类运行语义 detail（仅 kind=behavior）
const RUNTIME_KINDS=['transaction-boundary','concurrency-retry','query-semantics'];
export const R_COV_01: LintRule = { id:'R-COV-01', level:'warn', run(ctx){
  const issues=[];
  const byEntity=new Map<string,Set<string>>();
  for(const d of Object.values(ctx.manifest.details)){
    if((d.kind ?? 'behavior')!=='behavior') continue;   // ui/integration 不计入后端运行语义
    for(const b of d.bindsTo)
      (byEntity.get(b)??byEntity.set(b,new Set()).get(b)!).add(d.kind??d.path);
  }
  for(const name of Object.keys(ctx.manifest.entities)){
    const have=byEntity.get(name)??new Set();
    for(const k of RUNTIME_KINDS) if(![...have].some(h=>h.includes(k)))
      issues.push({ruleId:'R-COV-01',level:'warn',target:name,
        message:`缺运行语义 detail: ${k}（后端重放会在此缺口猜错）`});
  }
  return issues;
}};

// R-COV-02: 有界面需求的实体缺 UI design detail（前端重放缺口）
export const R_COV_02: LintRule = { id:'R-COV-02', level:'warn', run(ctx){
  const issues=[];
  const uiByEntity=new Set<string>();
  for(const d of Object.values(ctx.manifest.details))
    if(d.kind==='ui') d.bindsTo.forEach(b=>uiByEntity.add(b));
  for(const [name,e] of Object.entries(ctx.manifest.entities)){
    if(e.spec?.state!=='done') continue;
    // 需要界面的实体（非纯领域服务）应有 ui detail，至少含交互语义层
    if(needsUi(name,e) && !uiByEntity.has(name))
      issues.push({ruleId:'R-COV-02',level:'warn',target:name,
        message:`缺 UI design detail（前端重放会靠猜）；如为纯后端实体可在 spec 标 ui:false 豁免`});
  }
  return issues;
}};
function needsUi(name:string,e:EntityProgress):boolean{ return true; /* 暂默认；spec 标 ui:false 可豁免 */ }
```

```ts
// R-PIPE-01: 实体 pipeline 覆盖率（info）
export const R_PIPE_01: LintRule = { id:'R-PIPE-01', level:'info', run(ctx){
  const issues=[];
  for(const [name,e] of Object.entries(ctx.manifest.entities)){
    const done=['spec','pseudo','impl','test','sync'].filter(k=>{
      if(k==='impl') return Object.values(e.impl).some(i=>i.state==='done');
      return (e as any)[k].state==='done';}).length;
    issues.push({ruleId:'R-PIPE-01',level:'info',target:name,
      message:`pipeline 覆盖 ${done}/5 段`});
  }
  return issues;
}};
```

```ts
// R-ENUM-01: 枚举字段取值合法、必填非空
export const R_ENUM_01: LintRule = { id:'R-ENUM-01', level:'error', run(ctx){
  const issues=[];
  for(const s of ctx.specs) for(const a of s.attributes){
    if(a.required && (a.default===undefined||a.default===null||a.default===''))
      issues.push({ruleId:'R-ENUM-01',level:'error',target:`${s.name}.${a.name}`,
        message:`必填属性缺默认值: ${a.name}`});
    if(a.enum && !a.enum.includes(a.default))
      issues.push({ruleId:'R-ENUM-01',level:'error',target:`${s.name}.${a.name}`,
        message:`默认值不在枚举内: ${a.default}`});
  }
  return issues;
}};
```

```ts
// R-DUP-01: 重名状态/转移/属性
export const R_DUP_01: LintRule = { id:'R-DUP-01', level:'error', run(ctx){
  const issues=[];
  for(const s of ctx.specs){
    const sc=new Set<string>(); s.states.forEach(x=>
      sc.has(x.name)&&issues.push({ruleId:'R-DUP-01',level:'error',
        target:`${s.name}.${x.name}`,message:`重名状态: ${x.name}`}),sc.add(x.name));
    const tc=new Set<string>(); s.transitions.forEach(t=>
      tc.has(t.action)&&issues.push({ruleId:'R-DUP-01',level:'error',
        target:`${s.name}.${t.action}`,message:`重名转移: ${t.action}`}),tc.add(t.action));
    const ac=new Set<string>(); s.attributes.forEach(a=>
      ac.has(a.name)&&issues.push({ruleId:'R-DUP-01',level:'error',
        target:`${s.name}.${a.name}`,message:`重名属性: ${a.name}`}),ac.add(a.name));
  }
  return issues;
}};
```

```ts
// ===== 架构层规则 R-ARCH-01~04（§17，跨实体，消费 manifest.architecture）=====

// R-ARCH-01: 模块依赖图存在环（有向图环检测）
export const R_ARCH_01: LintRule = { id:'R-ARCH-01', level:'error', run(ctx){
  const arch = ctx.manifest.architecture; if(!arch) return [];
  const graph = new Map(arch.modules.map(m=>[m.name, m.dependsOn]));
  const cycles = findCycles(graph);
  return cycles.map(c=>({ruleId:'R-ARCH-01',level:'error' as const,
    target:`module:${c.join('→')}`, message:`模块依赖成环: ${c.join(' → ')}`}));
}};

// R-ARCH-02: 实体未归属模块 / 引用了不存在的模块
export const R_ARCH_02: LintRule = { id:'R-ARCH-02', level:'warn', run(ctx){
  const arch = ctx.manifest.architecture; if(!arch) return [];
  const owned = new Set(arch.modules.flatMap(m=>m.owns));
  const modNames = new Set(arch.modules.map(m=>m.name));
  const issues=[];
  for(const name of Object.keys(ctx.manifest.entities))
    if(!owned.has(name)) issues.push({ruleId:'R-ARCH-02',level:'warn',target:name,
      message:`实体未归属任何模块（architecture/modules.owns 缺失）`});
  for(const m of arch.modules) for(const d of m.dependsOn)
    if(!modNames.has(d)) issues.push({ruleId:'R-ARCH-02',level:'warn',
      target:`module:${m.name}`,message:`依赖了不存在的模块: ${d}`});
  return issues;
}};

// R-ARCH-03: 跨聚合交互(X调Y)无对应架构决策/声明
export const R_ARCH_03: LintRule = { id:'R-ARCH-03', level:'warn', run(ctx){
  const arch = ctx.manifest.architecture; if(!arch) return [];
  const declared = new Set(arch.crossAggregate.map(c=>`${c.from}->${c.to}`));
  const issues=[];
  for(const s of ctx.specs) for(const ref of extractCrossAggregateRefs(s))
    if(!declared.has(ref)) issues.push({ruleId:'R-ARCH-03',level:'warn',
      target:`${s.name}→${ref.split('->')[1]}`,
      message:`跨聚合交互 ${ref} 未在 architecture/crossAggregate 声明`});
  return issues;
}};

// R-ARCH-04: 跨聚合副作用缺事务边界声明(outbox/一致性)
export const R_ARCH_04: LintRule = { id:'R-ARCH-04', level:'warn', run(ctx){
  const arch = ctx.manifest.architecture; if(!arch) return [];
  return arch.crossAggregate.filter(c=>!c.txBoundary).map(c=>({
    ruleId:'R-ARCH-04',level:'warn' as const,target:`${c.from}->${c.to}`,
    message:`跨聚合交互缺事务边界声明(outbox/一致性/崩溃恢复)`}));
}};

function findCycles(g: Map<string,string[]>): string[][] {
  const cycles:string[][]=[]; const color=new Map<string,number>(); const stack:string[]=[];
  const dfs=(n:string)=>{ color.set(n,1); stack.push(n);
    for(const nb of g.get(n)??[]){ if(color.get(nb)===1){
      cycles.push([...stack.slice(stack.indexOf(nb)),nb]); }
      else if(!color.get(nb)) dfs(nb); }
    stack.pop(); color.set(n,2); };
  for(const n of g.keys()) if(!color.get(n)) dfs(n);
  return cycles;
}
function extractCrossAggregateRefs(s: any): string[] { return []; /* 从 sideEffects/调用抽取 X->Y */ }
```

### A.5.4 annotations.ts —— 人工备注（注解层，独立存储，refresh 不清空）

```ts
// packages/node/src/annotations.ts —— 备注读写（与索引分离，L6/§3.7）
// 存储: .steamer/annotations.jsonl（JSONL，一行一条）——协作接缝(§19.5)：按行追加合并友好，
//   避免单 JSON 整体改写导致的 git 合并冲突。多人可各写 annotations/<author>.jsonl。
// 不进 Manifest，refresh 重建索引时绝不触碰本文件。
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import type { Annotation } from '@steamer/core/progress/types.js';

const MAIN = '.steamer/annotations.jsonl';
const DIR  = '.steamer/annotations';   // 可选: 一人一文件 <author>.jsonl

// 读取: 汇总主文件 + 目录内所有 *.jsonl
export function loadAnnotations(root: string): Annotation[] {
  const out: Annotation[] = [];
  const main = `${root}/${MAIN}`;
  if (existsSync(main)) parseLines(readFileSync(main,'utf8'), out);
  const d = `${root}/${DIR}`;
  if (existsSync(d)) for (const f of readdirSync(d).filter(x=>x.endsWith('.jsonl')))
    parseLines(readFileSync(`${d}/${f}`,'utf8'), out);
  return out.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
}
// ★追加式：只 append 一行，绝不"读整表→改→整体写回"（协作下免冲突）。
//   单人写主文件；多人建议传 author 落到 annotations/<author>.jsonl。
export function addAnnotation(root: string, a: Omit<Annotation,'id'|'createdAt'>): Annotation {
  const rec: Annotation = { ...a, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  const line = JSON.stringify(rec) + '\n';
  if (a.author) {
    const d = `${root}/${DIR}`; if(!existsSync(d)) mkdirSync(d,{recursive:true});
    appendFileSync(`${d}/${sanitize(a.author)}.jsonl`, line);   // 一人一文件,追加
  } else {
    appendFileSync(`${root}/${MAIN}`, line);                    // 单人:主文件追加
  }
  return rec;
}
function parseLines(t:string,out:Annotation[]){for(const l of t.split(/\r?\n/)){if(l.trim()){try{out.push(JSON.parse(l))}catch{}}}}
function sanitize(s:string){return s.replace(/[^\w.-]/g,'_')}
// agent 可追加(带上自己的 author)、不改人原话; refresh 只在展示层按 target.ref 关联,不改内容。
// 看板按 tags 过滤: wip/blocked/decision-pending/known-issue/note。
```

> **协作接缝（§19.5）**：备注用 **JSONL 追加式**（非整体改写 JSON），多人按 `author` 落到 `annotations/<author>.jsonl`，git 按行合并几乎不冲突。`addAnnotation` 只 append，不实现"改/删他人备注"（编辑走人工）。

> **负责人（owner）不存 SQLite**：记在实体 spec frontmatter `owner: @alice`，或仓库根 `OWNERS`（类 CODEOWNERS）。refresh 时读入索引仅供看板展示，非权威（§19.3）。SQLite/索引内**所有路径一律相对项目根**，禁存绝对路径（跨机合并会脏）。**写锁仅本地**，跨人协调由 git 承担（§19.5）。
```

### A.5.3 语义层占位 semantic.ts（交 CLI，非纯函数）

```ts
// packages/progress/src/lint/semantic.ts
// 语义规则 S-CONTRA-01 / S-AMBIG-01 / S-GAP-01 / S-COMPLETE-01
// 不在本模块实现判定，只负责「封装上下文 → 调 CLI → 收 suggestion」。
// 复用附录 B 的 buildContextPacket + invokeCli，intent='lint-semantic'。
export async function runSemanticLint(ctx: LintContext) {
  // 返回 LintIssue[]（level='suggestion'，带 confidence）
  return [];
}
```

---

## A.6 解析器产物类型（lint 依赖，与现有 spec 解析器对齐）

```ts
// 供 lint 消费的已解析结构（从现有 packages/spec 解析器映射而来）
export interface ParsedSpec {
  name: string;
  states: { name: string }[];
  initial: string;
  transitions: { action: string; from: string; to: string;
                 guard?: string; raises?: string[] }[];
  attributes: { name: string; required?: boolean;
                enum?: string[]; default?: any }[];
  invariants: { id: string; expr: string }[];
}
export interface ParsedDetail {
  name: string; kind?: string; bindsTo: string[];
  status: 'draft'|'final'; tension?: string; body: string;
}
function extractFieldRefs(expr: string): string[] { return []; /* 表达式字段抽取 */ }
```

---

## A.7 单元测试要点（Vitest）

```ts
// hash.spec.ts
test('normalize 抹平 CRLF 与行尾空格', () => {
  expect(normalize('a\r\n b \n')).toBe('a\n b\n');
});
test('同内容不同换行哈希一致', () => {
  expect(hashContent('a\r\nb')).toBe(hashContent('a\nb'));
});

// rules.spec.ts
test('R-STATE-01 检出指向不存在状态的转移', () => {
  const ctx = mockCtx({ specs:[{ name:'Lot', states:[{name:'Idle'}], initial:'Idle',
    transitions:[{action:'Begin',from:'Idle',to:'Ghost'}], attributes:[], invariants:[] }] });
  expect(R_STATE_01.run(ctx)).toHaveLength(1);
});
test('R-SYNC-01 在 spec 变更后置 stale（specHashAtGen 来自源码内标记）', () => {
  const ctx = mockCtx({ manifest: manifestWithImpl({specHashAtGen:'old'}) });
  // 当前 spec hash 返回 'new' ≠ 'old'
  const issues = R_SYNC_01.run(ctx);
  expect(issues[0].ruleId).toBe('R-SYNC-01');
  expect(ctx.manifest.entities.Lot.sync.state).toBe('stale');
});
test('decideSync: 源码无 @specHash 标记 → absent（不算同步）');
test('rebuildIndex 确定性: 同 facts 两次重建产出字节级一致（含顺序）');
test('R-REACH-01 检出不可达死状态', () => { /* Idle→Run，Dead 不可达 */ });
test('R-DUP-01 检出重名状态', () => { /* 两个 Idle */ });
test('refresh 拿不到锁时直接跳过，不抛异常');
test('R-COV-01 不把 kind=ui 的 detail 算作后端运行语义');
test('R-COV-02 缺 UI detail 报警，spec 标 ui:false 可豁免');
test('R-ARCH-01 检出 A→B→A 与 A→B→C→A 两类环，无环不报');
test('R-ARCH-02 实体未归属模块 / 依赖不存在模块 各报一条');
test('R-ARCH-03 spec 有跨聚合 sideEffects 但 architecture 未声明 → warn');
test('R-ARCH-04 crossAggregate 缺 txBoundary → warn');
test('decideCompleteness: 无文件→none；测试全过且覆盖面=声明面→complete；测试红或缺面→partial；无测试无声明→unknown');
test('rollupCompleteness 取最差：backend=complete,frontend=partial → partial');
test('annotations: refresh 重建两次后备注条数与内容不变；addAnnotation 追加不改原话');
```

---

## A.8 Phase 0 完成自检（对应主文档 D1/D2 验收）

- [ ] `refresh()` 能对现有仓库生成首版索引（SQLite + 分片），含 done / stale 示例各一。
- [ ] 索引全部字段由重建得出；无任何手改入口（L6）。
- [ ] 10 条确定性规则全部为纯函数、可单测，同输入结论稳定。
- [ ] `decideSync` 读源码内 `@specHash` 标记；无标记视为 absent。
- [ ] 两次 refresh 产出的分片 JSON 字节级一致（确定性输出）。
- [ ] refresh 中途 kill，SQLite 与分片不出现半成品（事务 + tmp/rename）。
- [ ] 能扫出仓库已知 2 处矛盾（走 semantic，标 suggestion）。
- [ ] `Lot` 后端预检（R-COV-01）报「缺 transaction-boundary」；前端预检（R-COV-02）报缺 UI detail。
- [ ] `stampSpecHash()` 可由 CLI 回写源码标记，触发 refresh 后 sync 自动更新。
- [ ] 进度矩阵含前端泳道与架构泳道；`completeness` 四态（none/partial/complete/unknown）有示例各一。
- [ ] 14 条确定性规则（10 条原规则 + R-ARCH-01~04）全部为纯函数、可单测。
- [ ] `architecture/` 与 `adr/` 被 scan 并进索引；架构图可复用 D4 图能力渲染。
- [ ] `parseRelations` 产出三类边（logical-fk / aggregate-ref / bindsTo 共绑定），排序去稳、只读 spec+detail、不写 specs/；`entityContext` 覆盖全部实体；`context` 仅做视图过滤不触发 refresh。
- [ ] `.steamer/annotations.jsonl` 独立于索引；refresh 重建后备注不丢、不被改写；追加式(非整体改写)，多人可按 author 落 `annotations/<author>.jsonl`（§19.5）；
- [ ] 索引内所有路径相对项目根，无绝对路径；写锁仅本地，跨人协调由 git 承担（§19）；
      看板可按 tags（wip/blocked/decision-pending/known-issue/note）过滤。
