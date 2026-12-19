import { spawn, execFile } from 'node:child_process';
import {
  accessSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AgentCliAdapter } from './adapter.js';
import type { CliResult, ContextPacket, InvokeOpts } from './types.js';
import { defaultConfig, readProjectConfig, type CliConfig } from '../projectConfig.js';

export type ZcodeOptions = CliConfig;

/** 解析当前调用应使用的 CLI 配置：文件配置 < 构造参数 < 本次调用显式传入（每次 invoke 重新读取） */
export function resolveZcodeConfig(cwd: string, base: ZcodeOptions, opts: InvokeOpts): CliConfig {
  let fileCfg: CliConfig = {};
  try { fileCfg = readProjectConfig(cwd).cli ?? {}; } catch { /* ignore */ }
  return {
    ...defaultConfig().cli,
    ...fileCfg,
    ...base,
    ...(opts.cli ?? {}),
    ...(opts.outputFormat ? { outputFormat: opts.outputFormat } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  };
}

/* ============ N2：跨平台二进制解析（永不走 shell） ============ */

export interface CliBinaryResolution {
  ok: boolean;
  /** 实际 spawn 的可执行文件（Windows .cmd/.bat 解析为 node） */
  command?: string;
  /** 追加在模板参数之前的参数（如入口脚本） */
  argsPrefix?: string[];
  /** 磁盘上解析到的真实路径 */
  resolved?: string;
  error?: string;
}

export interface ResolveCliBinaryOptions {
  cwd?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

function envPathValue(env: NodeJS.ProcessEnv): string {
  for (const k of ['PATH', 'Path', 'path']) {
    const v = env[k];
    if (typeof v === 'string' && v) return v;
  }
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path');
  return key ? String(env[key] ?? '') : '';
}

function windowsPathExts(env: NodeJS.ProcessEnv): string[] {
  const raw = env.PATHEXT ?? env.PathExt ?? '.COM;.EXE;.BAT;.CMD';
  const exts = raw.split(';').map(x => x.trim()).filter(Boolean);
  for (const e of ['.COM', '.EXE', '.BAT', '.CMD']) {
    if (!exts.some(x => x.toLowerCase() === e.toLowerCase())) exts.push(e);
  }
  return exts;
}

function candidateNames(bin: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform !== 'win32') return [bin];
  if (extname(bin)) return [bin];
  const exts = windowsPathExts(env);
  // 先精确匹配（无扩展名文件），再按 PATHEXT 顺序
  return [bin, ...exts.map(e => bin + e)];
}

function findBinaryOnDisk(
  bin: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, cwd: string,
): string | undefined {
  const hasSep = /[\\/]/.test(bin) || isAbsolute(bin);
  const names = candidateNames(bin, platform, env);
  if (hasSep) {
    const candidates = names.map(n => resolve(cwd, n));
    for (const c of candidates) if (isFile(c)) return c;
    return undefined;
  }
  const dirs = [
    ...(platform === 'win32' ? [cwd] : []),
    ...envPathValue(env).split(delimiter).map(d => d.trim().replace(/^"|"$/g, '')).filter(Boolean),
  ];
  for (const dir of dirs) {
    for (const name of names) {
      const cand = join(dir, name);
      if (!isFile(cand)) continue;
      if (platform !== 'win32') {
        try { accessSync(cand, constants.X_OK); } catch { continue; }
      }
      return cand;
    }
  }
  return undefined;
}

function expandShimToken(token: string, shimDir: string): string {
  let t = token.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) t = t.slice(1, -1);
  const dirWithSep = shimDir.endsWith(sep) ? shimDir : shimDir + sep;
  t = t.replace(/(?:%%~dp0%?|%~dp0|%dp0%)/gi, dirWithSep);
  return resolve(isAbsolute(t) ? t : resolve(shimDir, t));
}

/**
 * 解析 Windows .cmd/.bat 垫片中的 node 入口脚本。
 * 支持 npm 风格 `"%_prog%" "%dp0%\...js"` / `%dp0%`，以及 `node "%~dp0\...js"`。
 */
export function parseWindowsShim(content: string, shimPath: string): string | undefined {
  const shimDir = dirname(shimPath);
  const tokenRe = /"([^"\r\n]+?\.(?:js|mjs|cjs))"|((?:%~?dp0[\\/]?|%%~?dp0%?[\\/]?|%dp0%[\\/]?|\.{0,2}[\\/])?[^\s"'()&|<>]+?\.(?:js|mjs|cjs))/gi;
  const candidates: string[] = [];
  for (const rawLine of content.replace(/\r/g, '').split('\n')) {
    const line = rawLine.trim();
    if (!line || /^(rem\b|::)/i.test(line)) continue;
    tokenRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(line))) {
      const tok = (m[1] ?? m[2] ?? '').trim();
      if (tok) candidates.push(tok);
    }
  }
  const hasDp0 = /dp0/i;
  candidates.sort((a, b) => Number(hasDp0.test(b)) - Number(hasDp0.test(a)));
  for (const tok of candidates) {
    const expanded = expandShimToken(tok, shimDir);
    if (isFile(expanded)) return expanded;
  }
  return undefined;
}

/** N2：解析 CLI 二进制；Windows 下搜索 PATH + PATHEXT，.cmd/.bat 解析为 node + 入口脚本 */
export function resolveCliBinary(bin: string, opts: ResolveCliBinaryOptions = {}): CliBinaryResolution {
  const raw = (bin ?? '').trim();
  if (!raw) return { ok: false, error: 'cli.bin 不能为空，请检查 PATH 或改用 mock' };
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? process.cwd();
  const found = findBinaryOnDisk(raw, platform, env, cwd);
  if (!found) return { ok: false, error: `未找到 ${raw}，请检查 PATH 或改用 mock` };
  const ext = extname(found).toLowerCase();
  if (platform === 'win32') {
    if (ext === '.cmd' || ext === '.bat') {
      let content = '';
      try { content = readFileSync(found, 'utf8'); } catch (err: any) {
        return { ok: false, error: `无法读取 Windows 脚本 ${found}：${err?.message ?? err}` };
      }
      const script = parseWindowsShim(content, found);
      if (!script) {
        return {
          ok: false,
          resolved: found,
          error: `无法解析 Windows 脚本垫片 ${found}：请在 .steamer/config.json 中配置 cli.bin 为 "node"，并把入口脚本作为 cli.argsTemplate 的首项；或改用 adapter: "mock"`,
        };
      }
      return { ok: true, command: process.execPath, argsPrefix: [script], resolved: script };
    }
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      return { ok: true, command: process.execPath, argsPrefix: [found], resolved: found };
    }
    if (ext === '.exe' || ext === '.com' || ext === '') {
      return { ok: true, command: found, argsPrefix: [], resolved: found };
    }
    return { ok: false, resolved: found, error: `不支持的 CLI 入口类型: ${found}（请配置可执行文件或 node 入口脚本）` };
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return { ok: true, command: process.execPath, argsPrefix: [found], resolved: found };
  }
  return { ok: true, command: found, argsPrefix: [], resolved: found };
}

export interface CliHealth {
  adapter: string;
  bin: string;
  available: boolean;
  resolved?: string;
  message?: string;
}

/** N14：适配器健康检查（只做解析，不 spawn） */
export function checkCliHealth(root: string): CliHealth {
  const cfg = readProjectConfig(root);
  const adapter = String(cfg.cli?.adapter ?? 'mock');
  const bin = String(cfg.cli?.bin ?? 'zcode').trim() || 'zcode';
  if (adapter === 'mock') {
    return { adapter, bin, available: true, message: 'Mock 适配器可用（演示模式，不调用真实 CLI、不写入磁盘）' };
  }
  const res = resolveCliBinary(bin, { cwd: root });
  if (res.ok) {
    return {
      adapter, bin, available: true, resolved: res.resolved ?? res.command,
      message: `已找到 ${bin}（${res.resolved ?? res.command}）`,
    };
  }
  return {
    adapter, bin, available: false, resolved: res.resolved,
    message: res.error ?? `未找到 ${bin}，请检查 PATH 或改用 mock`,
  };
}

function tokenizeTemplate(t: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let has = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) { tokens.push(cur); cur = ''; has = false; }
    } else if (ch === '[' || ch === ']') {
      if (cur || has) { tokens.push(cur); cur = ''; has = false; }
      tokens.push(ch);
    } else {
      cur += ch;
      has = true;
    }
  }
  if (cur || has) tokens.push(cur);
  return tokens;
}

function expandArgsTemplate(template: string, vars: Record<string, string | undefined>): string[] {
  const toks = tokenizeTemplate(template);
  const out: string[] = [];
  const substitute = (tok: string) => tok.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? '');
  const groupHasValue = (grp: string[]) => {
    for (const tok of grp) {
      for (const m of tok.matchAll(/\{(\w+)\}/g)) {
        if (!vars[m[1]]) return false;
      }
    }
    return true;
  };
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    if (tok === '[') {
      let j = i + 1;
      const grp: string[] = [];
      while (j < toks.length && toks[j] !== ']') { grp.push(toks[j]); j++; }
      if (j < toks.length) {
        if (groupHasValue(grp)) {
          for (const g of grp) {
            const s = substitute(g);
            if (s !== '') out.push(s);
          }
        }
        i = j;
        continue;
      }
    }
    if (tok === ']') continue;
    const pure = /^\{(\w+)\}$/.exec(tok);
    if (pure) {
      const v = vars[pure[1]];
      if (v) out.push(v);
      else if (out.length && out[out.length - 1].startsWith('-')) out.pop();
      continue;
    }
    out.push(substitute(tok));
  }
  return out;
}

export interface ZcodeArgVars {
  prompt: string;
  cwd: string;
  sessionId?: string;
}

/** 按 argsTemplate 展开 CLI 参数；resumeFlag / sessionId 都会实际生效（E2） */
export function buildZcodeArgs(cfg: CliConfig, vars: ZcodeArgVars): string[] {
  const defaults = defaultConfig().cli ?? {};
  const mode = cfg.mode ?? defaults.mode ?? 'plan';
  const outputFormat = cfg.outputFormat ?? defaults.outputFormat ?? 'stream-json';
  const resumeFlag = cfg.resumeFlag ?? defaults.resumeFlag ?? '--resume';
  const template = cfg.argsTemplate ?? defaults.argsTemplate ?? '--prompt {prompt} --cwd {cwd} --mode {mode} --output-format {outputFormat} --no-color [{resumeFlag} {sessionId}]';
  const placeholderVars: Record<string, string | undefined> = {
    prompt: vars.prompt,
    cwd: vars.cwd,
    mode,
    outputFormat,
    sessionId: vars.sessionId,
    resumeFlag,
    bin: cfg.bin,
    sessionIdPath: cfg.sessionIdPath,
  };
  const args = expandArgsTemplate(template, placeholderVars);
  // 兼容旧模板里硬编码的 --resume：resumeFlag 设置必须生效
  const renamed = args.map(a => (a === '--resume' && resumeFlag !== '--resume' ? resumeFlag : a));
  if (vars.sessionId && !renamed.includes(resumeFlag)) {
    renamed.push(resumeFlag, vars.sessionId);
  }
  return renamed;
}

interface GitEntry { status: string; mtimeMs: number | null; size: number | null }
interface GitSnapshot { top: string; entries: Map<string, GitEntry> }

function runGit(cwd: string, args: string[], timeout = 5000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise(resolveP => {
    execFile('git', args, { cwd, timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolveP({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/** 通过 git status --porcelain -z 获取当前脏文件快照（非 git 仓库返回 null，不抛错） */
export async function snapshotGitChanges(cwd: string): Promise<GitSnapshot | null> {
  const inside = await runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') return null;
  const topRes = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  const top = topRes.ok ? topRes.stdout.trim() : cwd;
  const st = await runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain', '-z', '--untracked-files=all']);
  if (!st.ok) return null;
  const entries = new Map<string, GitEntry>();
  const parts = st.stdout.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec || rec.length < 4) continue;
    const status = rec.slice(0, 2);
    let p = rec.slice(3);
    if (status.includes('R') || status.includes('C')) i += 1; // 重命名/复制附带原路径
    const full = resolve(top, p);
    const rel = relative(cwd, full).replace(/\\/g, '/');
    if (rel.startsWith('..')) continue;
    let mtimeMs: number | null = null;
    let size: number | null = null;
    try {
      const s = statSync(full);
      mtimeMs = s.mtimeMs;
      size = s.size;
    } catch { /* 已删除 */ }
    entries.set(rel, { status, mtimeMs, size });
  }
  return { top, entries };
}

export function diffGitSnapshots(before: GitSnapshot | null, after: GitSnapshot | null): string[] {
  if (!before || !after || before.top !== after.top) return [];
  const out: string[] = [];
  const all = new Set([...before.entries.keys(), ...after.entries.keys()]);
  for (const p of all) {
    const b = before.entries.get(p);
    const a = after.entries.get(p);
    if (!b || !a) { out.push(p); continue; }
    if (b.status !== a.status || b.mtimeMs !== a.mtimeMs || b.size !== a.size) out.push(p);
  }
  return out.sort();
}

/* ============ N10：文件系统快照变更检测（不依赖 git，覆盖沙箱产物） ============ */

export const FS_WATCH_DIRS = ['src', 'specs', 'details', 'architecture', 'adr', 'assets', '.steamer/sandbox'] as const;

export interface FsEntry { mtimeMs: number; size: number }
export type FsSnapshot = Map<string, FsEntry>;

function walkWatchDir(root: string, relDir: string, out: FsSnapshot): void {
  const start = join(root, relDir);
  try { if (!statSync(start).isDirectory()) return; } catch { return; }
  const visit = (dir: string) => {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (name === '.git' || name === 'node_modules') continue;
      const full = join(dir, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        visit(full);
      } else if (st.isFile()) {
        const rel = relative(root, full).replace(/\\/g, '/');
        out.set(rel, { mtimeMs: st.mtimeMs, size: st.size });
      }
    }
  };
  visit(start);
}

export function snapshotFsChanges(cwd: string): FsSnapshot {
  const snap: FsSnapshot = new Map();
  for (const dir of FS_WATCH_DIRS) walkWatchDir(cwd, dir, snap);
  return snap;
}

export function diffFsSnapshots(before: FsSnapshot, after: FsSnapshot): string[] {
  const out: string[] = [];
  const all = new Set([...before.keys(), ...after.keys()]);
  for (const p of all) {
    const b = before.get(p);
    const a = after.get(p);
    if (!b || !a) { out.push(p); continue; }
    if (b.mtimeMs !== a.mtimeMs || b.size !== a.size) out.push(p);
  }
  return out.sort();
}

export function mergeChangedFiles(...groups: string[][]): string[] {
  return [...new Set(groups.flat())].sort();
}

/**
 * 真实 CLI 适配器（参数按 ZCode 官方文档校准）：
 * zcode --prompt <text> --cwd <abs> --mode plan|build|... --output-format stream-json --no-color [--resume <sessionId>]
 * 每次 invoke 按当前工作区配置构造参数；上下文包写文件传路径并在运行后清理临时目录。
 */
export class ZcodeAdapter implements AgentCliAdapter {
  readonly name = 'zcode';
  constructor(private opt: ZcodeOptions = {}) {}

  async invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult> {
    const t0 = Date.now();
    const cfg = resolveZcodeConfig(opts.cwd, this.opt, opts);
    const bin = (cfg.bin ?? 'zcode').trim();
    const cwd = opts.cwd;
    const timeoutMs = cfg.timeoutMs ?? 600000;

    if (opts.signal?.aborted) {
      return { ok: false, exitCode: -1, stdout: '', stderr: '', changedFiles: [], durationMs: 0, error: '已取消' };
    }

    // N2：先解析二进制（Windows .cmd/.bat 垫片转为 node + 入口脚本），解析失败直接友好报错
    const resolvedBin = resolveCliBinary(bin, { cwd });
    if (!resolvedBin.ok) {
      return {
        ok: false, exitCode: -1, stdout: '', stderr: '', changedFiles: [],
        durationMs: Date.now() - t0,
        error: resolvedBin.error ?? `未找到 ${bin}，请检查 PATH 或改用 mock`,
      };
    }

    let tmpDir: string | undefined;
    let promptText: string;
    if (cfg.packetAsFile !== false) {
      try {
        tmpDir = mkdtempSync(join(tmpdir(), 'steamer-'));
        const f = join(tmpDir, 'packet.json');
        writeFileSync(f, JSON.stringify(packet, null, 2), 'utf8');
        promptText = `请读取上下文包文件 ${f} ，严格按其中 intent 与约束执行；只在其 cwd=${cwd} 范围内改动文件。`;
      } catch {
        promptText = JSON.stringify(packet);
      }
    } else {
      promptText = JSON.stringify(packet);
    }
    const cleanupTmp = () => {
      if (!tmpDir) return;
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
      tmpDir = undefined;
    };

    const args = buildZcodeArgs(cfg, { prompt: promptText, cwd, sessionId: opts.session?.agentSessionId });

    const beforeFs = snapshotFsChanges(cwd);
    const before = await snapshotGitChanges(cwd);
    if (opts.signal?.aborted) {
      cleanupTmp();
      return { ok: false, exitCode: -1, stdout: '', stderr: '', changedFiles: [], durationMs: Date.now() - t0, error: '已取消' };
    }

    return new Promise<CliResult>(resolveP => {
      let settled = false;
      let stdout = '';
      let stderr = '';
      let lineBuf = '';
      let timer: NodeJS.Timeout | undefined;
      let killTimer: NodeJS.Timeout | undefined;
      let forceTimer: NodeJS.Timeout | undefined;
      let closeFallback: NodeJS.Timeout | undefined;
      let timedOut = false;
      let aborted = false;
      let child: ReturnType<typeof spawn> | undefined;
      const isWin = process.platform === 'win32';

      const finish = async (extra: Partial<CliResult> & { ok: boolean; exitCode: number }) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        if (forceTimer) clearTimeout(forceTimer);
        if (closeFallback) clearTimeout(closeFallback);
        opts.signal?.removeEventListener('abort', onAbort);
        cleanupTmp();
        const afterGit = await snapshotGitChanges(cwd);
        const afterFs = snapshotFsChanges(cwd);
        const changedFiles = mergeChangedFiles(diffFsSnapshots(beforeFs, afterFs), diffGitSnapshots(before, afterGit));
        resolveP({
          stdout, stderr,
          changedFiles,
          sessionId: parseSessionId(stdout, cfg.sessionIdPath),
          usage: parseUsage(stdout),
          durationMs: Date.now() - t0,
          ...extra,
        });
      };

      // N3：杀整棵进程树（Windows taskkill /T /F；POSIX 进程组负号信号）
      const killTree = () => {
        const pid = child?.pid;
        if (!pid) return;
        if (isWin) {
          try {
            const tk = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
              windowsHide: true, stdio: 'ignore', shell: false,
            });
            tk.on('error', () => { try { child?.kill(); } catch { /* ignore */ } });
          } catch {
            try { child?.kill(); } catch { /* ignore */ }
          }
        } else {
          try { process.kill(-pid, 'SIGTERM'); } catch { try { child?.kill('SIGTERM'); } catch { /* ignore */ } }
          killTimer = setTimeout(() => {
            try { process.kill(-pid, 'SIGKILL'); } catch { try { child?.kill('SIGKILL'); } catch { /* ignore */ } }
          }, 500);
          killTimer.unref?.();
        }
      };

      const scheduleForceFinish = (extra: Partial<CliResult> & { ok: boolean; exitCode: number }) => {
        if (forceTimer) clearTimeout(forceTimer);
        forceTimer = setTimeout(() => { void finish(extra); }, 250);
        forceTimer.unref?.();
      };

      const onAbort = () => {
        if (settled) return;
        aborted = true;
        opts.onLog?.('任务已取消，终止 CLI 进程');
        killTree();
        scheduleForceFinish({ ok: false, exitCode: -1, error: '已取消' });
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });

      try {
        child = spawn(resolvedBin.command!, [...(resolvedBin.argsPrefix ?? []), ...args], {
          cwd,
          shell: false,
          windowsHide: true,
          detached: !isWin,
        });
      } catch (err: any) {
        void finish({ ok: false, exitCode: -1, error: String(err) });
        return;
      }
      child.stdout?.on('data', (d: Buffer) => {
        const s = String(d);
        stdout += s;
        opts.onChunk?.(s);
        lineBuf += s;
        let idx;
        while ((idx = lineBuf.indexOf('\n')) >= 0) {
          const line = lineBuf.slice(0, idx).trim();
          lineBuf = lineBuf.slice(idx + 1);
          if (line) opts.onLog?.(summarizeEvent(line));
        }
      });
      child.stderr?.on('data', (d: Buffer) => {
        const s = String(d);
        stderr += s;
        opts.onLog?.(`[stderr] ${s.trim()}`);
      });
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          opts.onLog?.(`CLI 执行超时（>${timeoutMs}ms），终止进程`);
          killTree();
          scheduleForceFinish({
            ok: false, exitCode: -1,
            error: `执行超时（${timeoutMs}ms）`,
            stderr: stderr || `执行超时（${timeoutMs}ms）`,
          });
        }, timeoutMs);
      }

      let exitCode: number | null = null;
      const finishByState = (code: number | null) => {
        if (timedOut) {
          void finish({
            ok: false, exitCode: code ?? -1,
            error: `执行超时（${timeoutMs}ms）`,
            stderr: stderr || `执行超时（${timeoutMs}ms）`,
          });
          return;
        }
        if (aborted) {
          void finish({ ok: false, exitCode: code ?? -1, error: '已取消' });
          return;
        }
        void finish({ ok: code === 0, exitCode: code ?? -1 });
      };
      // N3：同时监听 exit —— 孙进程继承 stdio 时 close 可能迟迟不触发
      child.on('exit', code => {
        exitCode = code;
        if (settled) return;
        if (timedOut || aborted) { finishByState(code); return; }
        if (closeFallback) clearTimeout(closeFallback);
        closeFallback = setTimeout(() => finishByState(exitCode), 400);
        closeFallback.unref?.();
      });
      child.on('close', code => {
        if (closeFallback) { clearTimeout(closeFallback); closeFallback = undefined; }
        finishByState(code ?? exitCode);
      });
      child.on('error', (err: any) => {
        const msg = err?.code === 'ENOENT'
          ? `未找到 ${bin}，请检查 PATH 或改用 mock`
          : String(err);
        void finish({
          ok: false,
          exitCode: -1,
          stderr: stderr + msg,
          error: msg,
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

function getByPath(obj: any, path: string | undefined): any {
  if (!obj || !path) return undefined;
  let cur = obj;
  for (const seg of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (cur == null) return undefined;
    cur = cur[seg];
  }
  return cur;
}

export function parseSessionId(stdout: string, sessionIdPath = 'sessionId'): string | undefined {
  const trimmed = stdout.trim();
  if (trimmed) {
    try {
      const direct = JSON.parse(trimmed);
      const byPath = getByPath(direct, sessionIdPath);
      if (byPath != null && byPath !== '') return String(byPath);
      if (direct?.sessionId) return String(direct.sessionId);
      if (direct?.session?.id) return String(direct.session.id);
    } catch { /* stream-json */ }
  }
  for (const line of stdout.split(/\r?\n/)) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try {
      const j = JSON.parse(l);
      const byPath = getByPath(j, sessionIdPath);
      if (byPath != null && byPath !== '') return String(byPath);
    } catch { /* ignore */ }
  }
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
