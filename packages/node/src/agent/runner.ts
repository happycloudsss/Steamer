import { getAdapter, registerAdapter, hasAdapter } from './adapter.js';
import { MockAdapter } from './mock.js';

// 保证 mock 适配器始终可用（离线演示/单测不依赖服务端初始化）
if (!hasAdapter('mock')) registerAdapter(new MockAdapter());
import { buildPacket, validatePacket } from './packet.js';
import { writeback } from './writeback.js';
import { TASK_INTENTS, type CliResult, type ContextPacket, type ContextTarget, type Intent, type SessionHandle } from './types.js';
import {
  appendTaskLog, createSession, finishInvocation, getAgentSessionId, startInvocation, updateSession,
} from './sessions.js';
import { withWriteLock, projectWriteLockPath } from '../lock.js';
import { emitEvent } from '../events.js';
import { readProjectConfig } from '../projectConfig.js';
import { refresh } from '../refreshRunner.js';

export interface RunResult {
  taskId: string;
  packet: ContextPacket;
  cli: CliResult;
  written: string[];
}

export interface StartOptions {
  resumeId?: string;
  effectWish?: string;
  adapterOverride?: string;
}

export function shouldResume(intent: Intent, hasUncommitted: boolean): boolean {
  if (TASK_INTENTS.includes(intent)) return false;
  return intent === 'chat' || hasUncommitted;
}

function resolveAdapterName(root: string, explicit?: string): string {
  if (explicit) return explicit;
  const cfg = readProjectConfig(root);
  return cfg.cli?.adapter ?? 'zcode';
}

export function startIntent(
  root: string,
  adapterName: string | undefined,
  projectId: string,
  intent: Intent,
  target: ContextTarget,
  opts: StartOptions = {},
): { taskId: string; promise: Promise<RunResult> } {
  const row = createSession(root, projectId, intent, target.entity, intent === 'chat' ? 'chat' : 'task');
  const taskId = row.id;
  const promise = executeIntent(root, taskId, adapterName, projectId, intent, target, opts);
  return { taskId, promise };
}

export async function runIntent(
  root: string, adapterName: string | undefined, projectId: string,
  intent: Intent, target: ContextTarget, opts: StartOptions = {},
): Promise<RunResult> {
  const { promise } = startIntent(root, adapterName, projectId, intent, target, opts);
  return promise;
}

async function executeIntent(
  root: string, taskId: string, adapterName: string | undefined, projectId: string,
  intent: Intent, target: ContextTarget, opts: StartOptions,
): Promise<RunResult> {
  const t0 = Date.now();
  const log = (line: string) => {
    appendTaskLog(root, taskId, line);
    emitEvent('task.log', { taskId, line });
  };
  const progress = (percent: number) => emitEvent('task.progress', { taskId, percent });
  const isWrite = intent !== 'chat' && intent !== 'lint-semantic';
  const doRun = async (): Promise<RunResult> => {
    let written: string[] = [];
    let cli!: CliResult;
    let packet!: ContextPacket;
    try {
      progress(5);
      log(`任务开始：意图=${intent} 实体=${target.entity ?? '-'} 栈=${target.stack ?? '-'}`);
      const adapter = resolveAdapterName(root, adapterName ?? opts.adapterOverride);
      let sessionHandle: SessionHandle | undefined;
      if (shouldResume(intent, false) && opts.resumeId) {
        const agentSessionId = getAgentSessionId(root, opts.resumeId) ?? opts.resumeId;
        if (agentSessionId) {
          sessionHandle = { agentSessionId };
          log(`续聊会话：${agentSessionId}`);
        }
      } else {
        log('新会话（默认一次性，状态在文件不在对话）');
      }
      packet = await buildPacket(root, intent, { ...target, effectWish: opts.effectWish ?? target.effectWish });
      const v = validatePacket(packet);
      if (!v.ok) throw new Error(`上下文包校验失败: ${v.errors.join('; ')}`);
      startInvocation(root, taskId, projectId || 'default', intent, target.entity,
        packet.budget.filesIncluded, packet.budget.level, packet.budget.estimatedTokens);
      log(`上下文包文件 (${packet.budget.filesIncluded.length})：${packet.budget.filesIncluded.join(', ') || '(空)'}；估算 ${packet.budget.estimatedTokens} tokens`);
      progress(20);
      const adapterImpl = (() => {
        try { return getAdapter(adapter); } catch {
          log(`未找到适配器 ${adapter}，回退 mock`);
          return getAdapter('mock');
        }
      })();
      cli = await adapterImpl.invoke(packet, {
        cwd: root,
        session: sessionHandle,
        outputFormat: 'stream-json',
        onLog: line => log(line),
        onChunk: () => { /* 细粒度日志由 onLog 统一入流 */ },
      });
      progress(75);
      if (cli.sessionId) updateSession(root, taskId, { agentSessionId: cli.sessionId });
      finishInvocation(root, taskId, {
        inputTokens: cli.usage?.inputTokens ?? packet.budget.estimatedTokens,
        outputTokens: cli.usage?.outputTokens ?? 0,
        cacheReadTokens: cli.usage?.cacheReadTokens ?? 0,
        durationMs: cli.durationMs || Date.now() - t0,
        ok: cli.ok,
      });
      if (!cli.ok) {
        log(`执行失败：exit=${cli.exitCode} ${cli.stderr || cli.error || ''}`.trim());
        updateSession(root, taskId, { status: 'failed' });
        emitEvent('task.progress', { taskId, percent: 100 });
        emitEvent('task.done', { taskId, ok: false, written: [] });
        return { taskId, packet, cli, written: [] };
      }
      written = await writeback(root, intent, { ...target, entity: packet.target.entity }, cli);
      progress(95);
      log(`回写完成：${written.join(', ') || '(无文件变更)'}`);
      updateSession(root, taskId, { status: 'done' });
      emitEvent('task.progress', { taskId, percent: 100 });
      emitEvent('task.done', { taskId, ok: true, written });
      return { taskId, packet, cli, written };
    } catch (err: any) {
      log(`任务异常：${err?.message ?? String(err)}`);
      updateSession(root, taskId, { status: 'failed' });
      try { finishInvocation(root, taskId, { durationMs: Date.now() - t0, ok: false }); } catch { /* ignore */ }
      const fallbackCli: CliResult = {
        ok: false, exitCode: -1, stdout: '', stderr: String(err?.message ?? err),
        changedFiles: [], durationMs: Date.now() - t0, error: String(err),
      };
      emitEvent('task.done', { taskId, ok: false, written: [] });
      throw new Error(`intent ${intent} failed: ${err?.message ?? err}`);
    }
  };
  try {
    return await (isWrite ? withWriteLock(projectWriteLockPath(root), doRun) : doRun());
  } catch (err: any) {
    // 保证未捕获拒绝不拖垮调用方（server 后台任务会 catch）
    throw err;
  }
}

export { refresh };
