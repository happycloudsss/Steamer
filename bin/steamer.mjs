#!/usr/bin/env node
// steamer CLI 启动器：通过本地 tsx 运行 apps/cli/src/index.ts，参数原样透传。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const tsxDir = dirname(require.resolve('tsx/package.json'));
const tsxCli = join(tsxDir, 'dist', 'cli.mjs');
const cliEntry = fileURLToPath(new URL('../apps/cli/src/index.ts', import.meta.url));

const child = spawn(process.execPath, [tsxCli, cliEntry, ...process.argv.slice(2)], {
  stdio: 'inherit',
  windowsHide: false,
});
child.on('error', err => {
  console.error(`[steamer] 启动 CLI 失败：${err?.message ?? err}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 1);
  }
});
