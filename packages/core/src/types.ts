// Steamer core 类型定义（纯类型，零框架/零 IO，L5）

export type PipelineStage = 'spec' | 'pseudo' | 'impl' | 'test' | 'sync';
export type StageState = 'absent' | 'draft' | 'done' | 'stale' | 'blocked' | 'unknown';
export type Stack = 'ts' | 'python' | 'vue3' | (string & {});

export interface StageRecord {
  state: StageState;
  version?: string;
  path?: string;
  updatedAt?: string;
}

export interface ImplSource {
  path: string;
  content: string;
  stack: string;
  side: 'backend' | 'frontend';
  mtime?: string;
  specHashAtGen?: string;
  declaredEntity?: string;
  declaredCoverage?: { commands?: string[]; invariants?: string[] };
  testResult?: { total: number; passed: number; lastRunAt?: string };
}

export interface ImplRecord {
  side: 'backend' | 'frontend';
  stack: Stack;
  path?: string;
  codeHash?: string;
  specHashAtGen?: string;
  updatedAt?: string;
  declaredCoverage?: { commands?: string[]; invariants?: string[] };
  testResult?: { total: number; passed: number; lastRunAt?: string };
  sync: 'synced' | 'stale' | 'unknown';
  completeness: 'none' | 'partial' | 'complete' | 'unknown';
}

export interface SyncRecord {
  state: 'done' | 'stale' | 'absent' | 'unknown';
  reason?: string;
  currentSpecHash?: string;
  specHashAtGen?: string;
}

export interface FrontendLane {
  uiDetail: StageRecord;
  impl: StageRecord;
  test: StageRecord & { passRate?: number; lastRun?: string };
}

export interface ArchLane {
  design: StageRecord;
  impl: StageRecord;
  check: StageRecord & { depCycle?: boolean; lastRun?: string };
}

export interface TestStageRecord extends StageRecord {
  contractPass?: boolean;
  total?: number;
  passed?: number;
  lastRun?: string;
}

export interface EntityProgress {
  spec: StageRecord;
  pseudo: StageRecord;
  impl: Record<string, ImplRecord>;
  test: TestStageRecord;
  sync: SyncRecord;
  fe: FrontendLane;
  arch: ArchLane;
  owner?: string;
  context?: string;
  tags?: string[];
  staleReason?: string;
  ui?: boolean;
  summary?: string;
}

export interface DetailRecord {
  name: string;
  title?: string;
  status: 'draft' | 'final' | 'deprecated';
  kind: 'behavior' | 'ui' | 'integration';
  bindsTo: string[];
  path: string;
  tension?: string;
  summary?: string;
  category?: string;
  layers?: { semantic?: string; presentation?: string };
  discoveredDuring?: string;
}

export type RelationKind = 'logical-fk' | 'aggregate-ref' | 'bindsTo';

export interface RelationEdge {
  from: string;
  to: string;
  kind: RelationKind;
  field?: string;
}

export interface ArchRecord {
  entityContext: Record<string, string>;
  modules: { name: string; owns: string[]; dependsOn: string[]; description?: string }[];
  crossAggregate: { from: string; to: string; txBoundary?: string; async?: boolean; adr?: string; description?: string }[];
  integration?: { name: string; kind: string }[];
  deployment?: { topology: string };
  adr: { id: string; title: string; status: 'proposed' | 'accepted' | 'deprecated'; path?: string }[];
}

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
  schemaVersion: number;
  pipeline: PipelineStage[];
  stacks: Stack[];
  entities: Record<string, EntityProgress>;
  details: Record<string, DetailRecord>;
  relations: RelationEdge[];
  architecture?: ArchRecord;
}

/* ===== lint ===== */
export type LintLevel = 'error' | 'warn' | 'info' | 'suggestion';
export interface LintIssue {
  ruleId: string;
  level: LintLevel;
  target: string;
  message: string;
  confidence?: number;
  fixable?: boolean;
  entity?: string;
}

export interface SyncLintRule {
  id: string;
  level: LintLevel;
  run(ctx: LintContext): LintIssue[];
}

export interface LintRule {
  id: string;
  level: LintLevel;
  run(ctx: LintContext): LintIssue[] | Promise<LintIssue[]>;
}

export interface ParsedSpec {
  name: string;
  path: string;
  owner?: string;
  context?: string;
  ui?: boolean;
  version?: string;
  summary?: string;
  tags?: string[];
  states: { name: string; kind?: string }[];
  initial: string;
  transitions: { action: string; from: string; to: string; guard?: string; raises?: string[]; sideEffects?: string }[];
  attributes: { name: string; type?: string; required?: boolean; enum?: string[]; default?: any; ref?: string; refKind?: string }[];
  invariants: { id: string; expr: string }[];
  relations: { to: string; kind: RelationKind; field?: string }[];
  sideEffects: string[];
  raw: string;
}

export interface ParsedDetail {
  name: string;
  path: string;
  title?: string;
  kind: 'behavior' | 'ui' | 'integration';
  status: 'draft' | 'final' | 'deprecated';
  bindsTo: string[];
  tension?: string;
  summary?: string;
  category?: string;
  discoveredDuring?: string;
  layers?: { semantic?: string; presentation?: string };
  body: string;
  raw: string;
}

/* ===== 逻辑数据模型（schema/*.model.md） ===== */
export interface SchemaColumnRef {
  model: string;
  column: string;
  raw: string;
}

export interface ParsedSchemaColumn {
  name: string;
  type: string;
  baseType: string;
  typeArgs: string[];
  enumValues?: string[];
  nullable: boolean;
  keyTokens: string[];
  primaryKey: boolean;
  foreignKey: boolean;
  defaultValue?: string;
  ref?: SchemaColumnRef;
  refKind?: string;
  onDelete?: string;
  check?: string;
  comment?: string;
}

export interface ParsedSchemaIndex {
  name: string;
  columns: string[];
  unique: boolean;
  where?: string;
}

export interface ParsedSchemaModel {
  name: string;
  table: string;
  schema?: string;
  mapsTo?: string;
  context?: string;
  kind: string;
  columns: ParsedSchemaColumn[];
  indexes: ParsedSchemaIndex[];
  path: string;
  raw: string;
}

export interface SchemaDialectProfile {
  version?: string;
  defaultSchema?: string;
  types: Record<string, string>;
}

export interface ParsedSchemaConventions {
  kind?: string;
  naming?: string;
  primaryKey?: string;
  physicalFkAcrossModules?: string;
  enumStrategy?: string;
  dialects: Record<string, SchemaDialectProfile>;
  path: string;
  raw: string;
}

/* ===== 物理 DDL（db/ddl/postgresql/*.sql） ===== */
export interface ParsedDdlColumn {
  name: string;
  type: string;
  notNull: boolean;
  defaultValue?: string;
  primaryKey: boolean;
}

export interface ParsedDdlForeignKey {
  columns: string[];
  refSchema?: string;
  refTable: string;
  refColumns: string[];
  onDelete?: string;
}

export interface ParsedDdlTable {
  schema?: string;
  name: string;
  columns: ParsedDdlColumn[];
  primaryKey: string[];
  foreignKeys: ParsedDdlForeignKey[];
  checks: string[];
  uniqueConstraints: { name?: string; columns: string[] }[];
}

export interface ParsedDdlIndex {
  name: string;
  schema?: string;
  table: string;
  columns: string[];
  unique: boolean;
  where?: string;
}

export interface ParsedDdlFile {
  path: string;
  dialect?: string;
  modelHash?: string;
  tables: ParsedDdlTable[];
  indexes: ParsedDdlIndex[];
  raw: string;
}

export interface LintContext {
  manifest: Manifest;
  specs: ParsedSpec[];
  details: ParsedDetail[];
  schemaModels?: ParsedSchemaModel[];
  schemaConventions?: ParsedSchemaConventions;
  ddlFiles?: ParsedDdlFile[];
  repoRoot: string;
  readFile(p: string): string;
  fileExists(p: string): boolean;
  hash(p: string): string;
}

export interface PreflightResult {
  entity: string;
  backendGaps: string[];
  frontendGaps: string[];
  archGaps: string[];
  items: { group: 'backend' | 'frontend' | 'arch'; ok: boolean; label: string; detail?: string }[];
  tensions: { rule: string; note: string }[];
  pass: boolean;
}

export interface SourceFile {
  path: string;
  content: string;
  mtime?: string;
}

export interface ArchFiles {
  architecture: SourceFile[];
  adr: SourceFile[];
}
