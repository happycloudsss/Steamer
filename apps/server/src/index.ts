import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { app } from './app.js';
import { getRoot, initWorkspace } from './state.js';
import { cleanupOrphanSessions, refresh } from '@steamer/node';

function isProjectDir(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false;
    return existsSync(resolve(dir, 'specs')) || existsSync(resolve(dir, '.steamer'));
  } catch {
    return false;
  }
}

function resolveProjectRoot(): string {
  const args = process.argv.slice(2);
  const argIdx = args.findIndex(a => a === '--project' || a.startsWith('--project='));
  const fromArg = argIdx >= 0
    ? (args[argIdx].includes('=') ? args[argIdx].slice(args[argIdx].indexOf('=') + 1) : args[argIdx + 1])
    : undefined;
  const explicit = fromArg ?? process.env.STEAMER_PROJECT;
  if (explicit !== undefined) {
    if (!explicit.trim()) throw new Error('--project / STEAMER_PROJECT 不能为空');
    const abs = resolve(explicit.trim());
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      throw new Error(`项目目录不存在：${abs}`);
    }
    if (!isProjectDir(abs)) {
      throw new Error(`不是 Steamer 项目（缺少 specs/ 或 .steamer/）：${abs}`);
    }
    return abs;
  }
  const cwd = process.cwd();
  if (isProjectDir(cwd)) return cwd;
  const example = resolve(cwd, 'examples/mes-project');
  if (isProjectDir(example)) {
    console.warn(`[steamer] 当前目录不是 Steamer 项目，回退到示例项目：${example}`);
    return example;
  }
  throw new Error('当前目录不是 Steamer 项目；请使用 --project <目录> 或设置 STEAMER_PROJECT');
}

let projectRoot: string;
try {
  projectRoot = resolveProjectRoot();
} catch (e: any) {
  console.error(`[steamer] 启动失败：${e?.message ?? e}`);
  process.exit(1);
}
initWorkspace(projectRoot);
try { cleanupOrphanSessions(getRoot()); } catch { /* 优化项，失败不阻断启动 */ }

const port = Number(process.env.PORT ?? 4317);
const hostname = process.env.HOST ?? '127.0.0.1';

// 启动时重建一次索引（若失败不阻断服务启动）
refresh(getRoot())
  .then(r => {
    console.log(`[steamer] project=${getRoot()} refresh=${r.refreshed ? 'ok' : 'skipped'} version=${r.version} stale=${r.stale}`);
  })
  .catch(err => {
    console.error('[steamer] 初始 refresh 失败:', err?.message ?? err);
  })
  .finally(() => {
    const server = serve({ fetch: app.fetch, port, hostname }, info => {
      console.log(`[steamer] server listening on http://${hostname}:${info.port}`);
      console.log(`[steamer] workspace: ${getRoot()}`);
    });
    server.on('error', (err: any) => {
      if (err?.code === 'EADDRINUSE') {
        console.error(`[steamer] 端口 ${port} 已被占用；请释放端口或通过 PORT=xxxx 指定其他端口`);
      } else {
        console.error('[steamer] 服务启动失败:', err?.message ?? err);
      }
      process.exitCode = 1;
    });
    const shutdown = () => {
      try { server.close(); } finally { process.exit(0); }
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
