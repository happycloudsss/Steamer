import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentCliAdapter } from './adapter.js';
import type { CliResult, ContextPacket, InvokeOpts } from './types.js';

export interface ZcodeOptions {
  bin?: string;
  mode?: 'plan' | 'build' | 'edit' | 'yolo' | 'guarded';
  outputFormat?: 'text' | 'json' | 'stream-json';
  timeoutMs?: number;
  packetAsFile?: boolean;
}

/**
 * 真实 CLI 适配器（参数按 ZCode 官方文档校准）：
 * zcode --prompt <text> --cwd <abs> --mode yolo|plan --output-format stream-json --no-color [--resume <sessionId>]
 * 上下文包写文件传路径（避免命令行超长）；会话默认新开，续聊显式 --resume（不用 --continue）。
 */
export class ZcodeAdapter implements AgentCliAdapter {
  readonly name = 'zcode';
  constructor(private opt: ZcodeOptions = {}) {}

  invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult> {
    return new Promise(resolve => {
      const t0 = Date.now();
      const bin = this.opt.bin ?? 'zcode';
      const cwd = opts.cwd;
      let promptText: string;
      if (this.opt.packetAsFile !== false) {
        try {
          const f = join(mkdtempSync(join(tmpdir(), 'steamer-')), 'packet.json');
          writeFileSync(f, JSON.stringify(packet, null, 2), 'utf8');
          promptText = `请读取上下文包文件 ${f} ，严格按其中 intent 与约束执行；只在其 cwd=${cwd} 范围内改动文件。`;
        } catch {
          promptText = JSON.stringify(packet);
        }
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
      if (opts.session?.agentSessionId) args.push('--resume', opts.session.agentSessionId);

      let child;
      try {
        child = spawn(bin, args, { cwd, shell: false });
      } catch (err: any) {
        resolve({ ok: false, exitCode: -1, stdout: '', stderr: '', changedFiles: [], durationMs: Date.now() - t0, error: String(err) });
        return;
      }
      let stdout = '', stderr = '';
      let lineBuf = '';
      child.stdout?.on('data', (d: Buffer) => {
        const s = String(d);
        stdout += s;
        opts.onChunk?.(s);
        // stream-json / ndjson 逐行转日志
        lineBuf += s;
        let idx;
        while ((idx = lineBuf.indexOf('\n')) >= 0) {
          const line = lineBuf.slice(0, idx).trim();
          lineBuf = lineBuf.slice(idx + 1);
          if (line) opts.onLog?.(summarizeEvent(line));
        }
      });
      child.stderr?.on('data', (d: Buffer) => { const s = String(d); stderr += s; opts.onLog?.(`[stderr] ${s.trim()}`); });
      let timer: NodeJS.Timeout | undefined;
      if (this.opt.timeoutMs) timer = setTimeout(() => child.kill('SIGTERM'), this.opt.timeoutMs);
      child.on('close', code => {
        if (timer) clearTimeout(timer);
        const usage = parseUsage(stdout);
        resolve({
          ok: code === 0,
          exitCode: code ?? -1,
          stdout, stderr,
          changedFiles: [],
          sessionId: parseSessionId(stdout),
          usage,
          durationMs: Date.now() - t0,
        });
      });
      child.on('error', (err: any) => {
        if (timer) clearTimeout(timer);
        resolve({
          ok: false, exitCode: -1, stdout, stderr: stderr + String(err), changedFiles: [],
          durationMs: Date.now() - t0, error: String(err),
        });
      });
    });
  }
}

function summarizeEvent(line: string): string {
  try {
    const j = JSON.parse(line);
    if (typeof j === 'string') return j;
    if (j.type || j.event) return `[${j.type ?? j.event}] ${(j.message ?? j.text ?? j.content ?? '').toString().slice(0, 200)}`;
    return JSON.stringify(j).slice(0, 200);
  } catch {
    return line.slice(0, 200);
  }
}

export function parseSessionId(stdout: string): string | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  try {
    const direct = JSON.parse(trimmed);
    if (direct?.sessionId) return String(direct.sessionId);
    if (direct?.session?.id) return String(direct.session.id);
  } catch { /* stream-json */ }
  const m = stdout.match(/"sessionId"\s*:\s*"([^"]+)"/) ?? stdout.match(/"session_id"\s*:\s*"([^"]+)"/);
  return m?.[1];
}

function parseUsage(stdout: string): CliResult['usage'] | undefined {
  const m = stdout.match(/"input[_-]?tokens"\s*:\s*(\d+)/i);
  const o = stdout.match(/"output[_-]?tokens"\s*:\s*(\d+)/i);
  const c = stdout.match(/"cache[_-]?read[_-]?tokens"\s*:\s*(\d+)/i);
  if (!m && !o && !c) return undefined;
  return {
    inputTokens: m ? Number(m[1]) : undefined,
    outputTokens: o ? Number(o[1]) : undefined,
    cacheReadTokens: c ? Number(c[1]) : undefined,
  };
}
