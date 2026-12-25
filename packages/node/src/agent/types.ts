import type { ArchRecord, EntityProgress, Manifest } from '@steamer/core';
import type { CliConfig } from '../projectConfig.js';

export type Intent =
  | 'revise-detail' | 'gen-pseudo' | 'gen-impl'
  | 'replay-entity' | 'resolve-tension' | 'chat'
  | 'lint-semantic' | 'gen-preview' | 'lint-fix'
  | 'gen-ddl';

export const TASK_INTENTS: Intent[] = [
  'replay-entity', 'gen-impl', 'gen-pseudo', 'revise-detail', 'resolve-tension',
  'lint-semantic', 'gen-preview', 'gen-ddl',
];

export const ALL_INTENTS: Intent[] = [
  ...TASK_INTENTS, 'chat', 'lint-fix',
];

export function isIntent(s: string): s is Intent {
  return (ALL_INTENTS as string[]).includes(s);
}

export interface ContextTarget {
  entity?: string;
  stack?: string;
  detail?: string;
  path?: string;
  effectWish?: string;
  /** gen-ddl 目标方言；当前仅支持 postgresql */
  dialect?: string;
}

export interface SchemaContextModel {
  name: string;
  table: string;
  schema?: string;
  path: string;
  content: string;
}

export interface SchemaContext {
  dialect: string;
  modelHash: string;
  conventionsPath?: string;
  conventions?: string;
  models: SchemaContextModel[];
}

export interface ExistingDdlFile {
  path: string;
  content: string;
}

export interface DetailSlice {
  name: string;
  kind: 'behavior' | 'ui' | (string & {});
  level: 'summary' | 'full';
  content: string;
  layer?: 'interaction' | 'presentation';
  path?: string;
}

export interface ContextPacket {
  intent: Intent;
  target: ContextTarget;
  systemHead: string;
  context: {
    spec?: string;
    specPath?: string;
    pseudo?: string;
    pseudoPath?: string;
    details?: DetailSlice[];
    adr?: { id: string; title: string; path: string; content: string }[];
    preflight?: {
      backendGaps: string[];
      frontendGaps: string[];
      archGaps?: string[];
      tensions: { rule: string; note: string }[];
    };
    contracts?: string;
    stackProfile?: string;
    architecture?: {
      modules?: { name: string; owns: string[]; dependsOn: string[] }[];
      crossAggregate?: { from: string; to: string; txBoundary?: string; adr?: string }[];
      adr?: { id: string; title: string; level: 'full' | 'summary' }[];
    };
    annotations?: { target: string; tags: string[]; text: string }[];
    effectWish?: string;
    schema?: SchemaContext;
    existingDdl?: ExistingDdlFile[];
    /** gen-ddl 修复轮：注入上一轮 R-DDL 校验问题 */
    ddlIssues?: { ruleId: string; level: string; target: string; message: string }[];
  };
  constraints: string;
  outputExpected: string[];
  budget: { filesIncluded: string[]; estimatedTokens: number; level: 'full' | 'summary' };
}

export interface SessionHandle {
  agentSessionId: string;
}

export interface InvokeOpts {
  cwd: string;
  session?: SessionHandle;
  outputFormat?: 'stream-json' | 'text' | 'json';
  timeoutMs?: number;
  cli?: CliConfig;
  signal?: AbortSignal;
  onChunk?: (chunk: string) => void;
  onLog?: (line: string) => void;
}

export interface CliResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  changedFiles: string[];
  sessionId?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number };
  durationMs: number;
  error?: string;
}

export type SessionKind = 'task' | 'chat';
export type SessionStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

export interface SessionRow {
  id: string;
  project_id: string;
  agent_session_id?: string;
  kind: SessionKind;
  intent: Intent;
  entity_name?: string;
  status: SessionStatus;
  created_at: string;
  updated_at: string;
  params?: Record<string, unknown>;
}

export interface TaskView extends SessionRow {
  files_included?: string[];
  estimated_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  duration_ms?: number;
  ok?: number;
  budget_level?: string;
  params?: Record<string, unknown>;
  logs?: string[];
  isNewSession?: boolean;
}

export type { ArchRecord, EntityProgress, Manifest };
