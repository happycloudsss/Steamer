import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { app } from './app.js';
import { getRoot, initWorkspace } from './state.js';
import { refresh } from '@steamer/node';

function resolveProjectRoot(): string {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--project');
  const fromArg = idx >= 0 ? args[idx + 1] : undefined;
  const fromEnv = process.env.STEAMER_PROJECT;
  const cwd = process.cwd();
  const candidates = [fromArg, fromEnv, cwd + '/specs' ? cwd : '', resolve(cwd, 'examples/mes-project')];
  for (const c of candidates) {
    if (!c) continue;
    const abs = resolve(c);
    if (existsSync(abs)) {
      if (c === cwd && !existsSync(abs + '/specs') && !existsSync(abs + '/.steamer')) {
        // 仓库根没有 specs 时优先示例项目，便于开箱演示
        const example = resolve(cwd, 'examples/mes-project');
        if (existsSync(example)) return example;
      }
      return abs;
    }
  }
  return cwd;
}

const projectRoot = resolveProjectRoot();
initWorkspace(projectRoot);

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
    serve({ fetch: app.fetch, port, hostname }, info => {
      console.log(`[steamer] server listening on http://${hostname}:${info.port}`);
      console.log(`[steamer] workspace: ${getRoot()}`);
    });
  });
