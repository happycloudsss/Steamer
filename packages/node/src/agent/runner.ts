import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { runLint } from '@steamer/core';
import { getAdapter, registerAdapter, hasAdapter } from './adapter.js';
import { buildLintContext } from '../indexReader.js';

// 保证 mock 适配器始终可用（离线演示/单测不依赖服务端初始化）
import { MockAdapter } from './mock.js';
if (!hasAdapter('mock')) registerAdapter(new MockAdapter());
import { buildPacket, validatePacket } from './packet.js';
import { writeback } from './writeback.js';
import { TASK_INTENTS, type CliResult, type ContextPacket, type ContextTarget, type Intent, type SessionHandle } from './types.js';
import {
  appendTaskLog, createSession, finishInvocation, getAgentSessionId, getSessionRow, startInvocation, updateSession,
  markSessionActive, markSessionInactive,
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
  /** N18：完整请求参数（target 字段之外的原样请求参数也会落库） */
  params?: Record<string, unknown>;
}

const activeControllers = new Map<string, AbortController>();

export function shouldResume(intent: Intent, hasUncommitted: boolean): boolean {
  if (TASK_INTENTS.includes(intent)) return false;
  return intent === 'chat' || hasUncommitted;
}

function resolveAdapterName(root: string, explicit?: string): string {
  if (explicit) return explicit;
  const cfg = readProjectConfig(root);
  return cfg.cli?.adapter ?? 'mock';
}

function buildTaskParams(target: ContextTarget, opts: StartOptions): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  if (opts.params && typeof opts.params === 'object' && !Array.isArray(opts.params)) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v !== undefined) params[k] = v;
    }
  }
  for (const k of ['entity', 'stack', 'detail', 'path', 'effectWish', 'dialect'] as const) {
    const v = target[k];
    if (v !== undefined) params[k] = v;
  }
  if (opts.effectWish !== undefined) params.effectWish = opts.effectWish;
  if (opts.resumeId !== undefined) params.resumeId = opts.resumeId;
  if (opts.adapterOverride !== undefined) params.adapterOverride = opts.adapterOverride;
  return params;
}

/** E9：上下文包快照落盘，供事后审计（.steamer/packets/<taskId>.json） */
function writePacketSnapshot(root: string, taskId: string, packet: ContextPacket): string {
  const rel = `.steamer/packets/${taskId}.json`;
  const dir = `${root}/.steamer/packets`;
  mkdirSync(dir, { recursive: true });
  const full = `${root}/${rel}`;
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(packet, null, 2) + '\n', 'utf8');
  renameSync(tmp, full);
  return rel;
}

/** 取消任务：中止活跃子进程并标记 sessions 状态；对残留 running 会话也允许标记取消（E7） */
export function cancelTask(root: string, taskId: string): { ok: boolean; status?: string; error?: string } {
  const row = getSessionRow(root, taskId);
  if (!row) return { ok: false, error: '任务不存在' };
  const ctrl = activeControllers.get(taskId);
  if (!ctrl) {
    if (row.status === 'running') {
      updateSession(root, taskId, { status: 'cancelled' });
      appendTaskLog(root, taskId, '收到取消请求（任务无活跃进程，直接标记为已取消）');
      emitEvent('task.log', { taskId, line: '收到取消请求（任务无活跃进程，直接标记为已取消）' });
      return { ok: true, status: 'cancelled' };
    }
    return { ok: true, status: row.status };
  }
  const line = `收到取消请求：task=${taskId}`;
  appendTaskLog(root, taskId, line);
  emitEvent('task.log', { taskId, line });
  ctrl.abort();
  updateSession(root, taskId, { status: 'cancelled' });
  return { ok: true, status: 'cancelled' };
}

export function startIntent(
  root: string,
  adapterName: string | undefined,
  projectId: string,
  intent: Intent,
  target: ContextTarget,
  opts: StartOptions = {},
): { taskId: string; promise: Promise<RunResult> } {
  const params = buildTaskParams(target, opts);
  const row = createSession(root, projectId, intent, target.entity, intent === 'chat' ? 'chat' : 'task', params);
  const taskId = row.id;
  markSessionActive(taskId);
  const promise = executeIntent(root, taskId, adapterName, projectId, intent, target, opts)
    .finally(() => {
      activeControllers.delete(taskId);
      markSessionInactive(taskId);
    });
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
  const controller = new AbortController();
  activeControllers.set(taskId, controller);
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
      if (controller.signal.aborted) throw new Error('任务已取消');
      progress(5);
      log(`任务开始：意图=${intent} 实体=${target.entity ?? '-'} 栈=${target.stack ?? '-'}`);
      // E1：每次调用重新读取项目配置，设置页修改立即生效
      const config = readProjectConfig(root);
      const adapter = adapterName ?? opts.adapterOverride ?? config.cli?.adapter ?? 'mock';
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
      try {
        const snap = writePacketSnapshot(root, taskId, packet);
        log(`上下文包快照：${snap}`);
      } catch (e: any) {
        log(`上下文包快照写入失败：${e?.message ?? String(e)}`);
      }
      startInvocation(root, taskId, projectId || 'default', intent, packet.target.entity,
        packet.budget.filesIncluded, packet.budget.level, packet.budget.estimatedTokens);
      log(`上下文包文件 (${packet.budget.filesIncluded.length})：${packet.budget.filesIncluded.join(', ') || '(空)'}；估算 ${packet.budget.estimatedTokens} tokens`);
      progress(20);
      // 未注册适配器直接报错，不再静默回退 mock（A3/E1）
      const adapterImpl = getAdapter(adapter);
      cli = await adapterImpl.invoke(packet, {
        cwd: root,
        session: sessionHandle,
        outputFormat: config.cli?.outputFormat,
        timeoutMs: config.cli?.timeoutMs,
        cli: config.cli,
        signal: controller.signal,
        onLog: line => log(line),
        onChunk: () => { /* 细粒度日志由 onLog 统一入流 */ },
      });
      progress(75);
      if (cli.sessionId) updateSession(root, taskId, { agentSessionId: cli.sessionId });
      if (controller.signal.aborted) {
        finishInvocation(root, taskId, {
          inputTokens: cli.usage?.inputTokens ?? packet.budget.estimatedTokens,
          outputTokens: cli.usage?.outputTokens ?? 0,
          cacheReadTokens: cli.usage?.cacheReadTokens ?? 0,
          durationMs: cli.durationMs || Date.now() - t0,
          ok: false,
        });
        log('任务已取消');
        updateSession(root, taskId, { status: 'cancelled' });
        emitEvent('task.progress', { taskId, percent: 100 });
        emitEvent('task.done', { taskId, ok: false, written: [], cancelled: true });
        return { taskId, packet, cli: { ...cli, ok: false, error: '已取消' }, written: [] };
      }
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
      written = await writeback(root, intent, { ...target, entity: packet.target.entity, detail: packet.target.detail }, cli, { onLog: log });
      // P3：gen-ddl 校验修复回路（有界，默认 1 轮；可用 params.ddlFixRounds 调整，0 关闭）
      if (intent === 'gen-ddl') {
        const rawRounds = (opts.params as any)?.ddlFixRounds;
        const parsedRounds = Number(rawRounds);
        const maxRounds = rawRounds === undefined || !Number.isFinite(parsedRounds)
          ? 1
          : Math.max(0, Math.min(3, Math.floor(parsedRounds)));
        let ddlErrors = await collectDdlErrors(root);
        if (!ddlErrors.length) {
          log('DDL 校验：R-DDL-* 零 error');
        } else {
          log(`DDL 校验：${ddlErrors.length} 个 error（R-DDL-*）`);
        }
        let round = 0;
        while (ddlErrors.length && round < maxRounds && !controller.signal.aborted) {
          round++;
          log(`发起 DDL 修复（第 ${round}/${maxRounds} 轮），注入 ${ddlErrors.length} 条 R-DDL 问题`);
          const fixPacket = await buildPacket(root, 'gen-ddl', { ...target, dialect: 'postgresql' });
          fixPacket.context = {
            ...fixPacket.context,
            ddlIssues: ddlErrors.map(i => ({ ruleId: i.ruleId, level: i.level, target: i.target, message: i.message })),
          };
          const fixCli = await adapterImpl.invoke(fixPacket, {
            cwd: root,
            session: sessionHandle,
            outputFormat: config.cli?.outputFormat,
            timeoutMs: config.cli?.timeoutMs,
            cli: config.cli,
            signal: controller.signal,
            onLog: line => log(line),
            onChunk: () => { /* 细粒度日志由 onLog 统一入流 */ },
          });
          packet = fixPacket;
          if (!fixCli.ok) {
            log(`DDL 修复调用失败：${fixCli.stderr || fixCli.error || ''}`.trim());
            cli = fixCli;
            break;
          }
          const fixWritten = await writeback(root, intent, { ...target, entity: fixPacket.target.entity }, fixCli, { onLog: log });
          written = [...new Set([...written, ...fixWritten])];
          cli = {
            ...fixCli,
            changedFiles: [...new Set([...(cli.changedFiles ?? []), ...(fixCli.changedFiles ?? [])])],
          };
          ddlErrors = await collectDdlErrors(root);
          if (ddlErrors.length) log(`DDL 修复第 ${round} 轮后仍有 ${ddlErrors.length} 个 error`);
          else log('DDL 校验通过：R-DDL-* 零 error');
        }
        if (ddlErrors.length && cli.ok) {
          log(`DDL 校验未通过（剩余 ${ddlErrors.length} 个 error），需人工处理或再次运行 gen-ddl`);
        }
      }
      progress(95);
      log(`回写完成：${written.join(', ') || '(无文件变更)'}`);
      updateSession(root, taskId, { status: 'done' });
      emitEvent('task.progress', { taskId, percent: 100 });
      emitEvent('task.done', { taskId, ok: true, written });
      return { taskId, packet, cli, written };
    } catch (err: any) {
      const cancelled = controller.signal.aborted || /已取消/.test(String(err?.message ?? ''));
      log(cancelled ? '任务已取消' : `任务异常：${err?.message ?? String(err)}`);
      updateSession(root, taskId, { status: cancelled ? 'cancelled' : 'failed' });
      try { finishInvocation(root, taskId, { durationMs: Date.now() - t0, ok: false }); } catch { /* ignore */ }
      emitEvent('task.done', { taskId, ok: false, written: [], cancelled });
      if (cancelled) throw new Error('任务已取消');
      throw new Error(`intent ${intent} failed: ${err?.message ?? err}`);
    }
  };
  const timeoutMs = readProjectConfig(root).cli?.timeoutMs ?? 600000;
  return await (isWrite ? withWriteLock(projectWriteLockPath(root), doRun, timeoutMs) : doRun());
}

async function collectDdlErrors(root: string) {
  const issues = await runLint(buildLintContext(root).ctx);
  return issues.filter(i => i.ruleId.startsWith('R-DDL-') && i.level === 'error');
}

export { refresh };
