#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  defaultConfig, ensureDefaultAdapters, lintRoot, listSessions, loadManifest, refresh, runIntent,
  type Intent,
} from '@steamer/node';

ensureDefaultAdapters();

const argv = process.argv.slice(2);
function arg(k: string): string | undefined {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
const projectIdx = argv.indexOf('--project');
const project = resolve(projectIdx >= 0 && argv[projectIdx + 1] ? argv[projectIdx + 1] : process.cwd());
const args = argv.filter((a, i) => {
  if (i === projectIdx || i === projectIdx + 1) return false;
  if (a.startsWith('--')) return i === 0 || !argv[i - 1]?.startsWith('--');
  return true;
});
// 简单稳健的参数清洗
const clean: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--project') { i++; continue; }
  if (a.startsWith('--')) { clean.push(a); i++; continue; }
  clean.push(a);
}

const cmd = clean[0];
const sub = clean[1];

async function main() {
  if (cmd === 'init') {
    const dir = `${project}/.steamer`;
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const cfgPath = `${dir}/config.json`;
    if (!existsSync(cfgPath)) {
      writeFileSync(cfgPath, JSON.stringify(defaultConfig(), null, 2) + '\n', 'utf8');
      console.log(`已创建 ${cfgPath}`);
    } else {
      console.log(`${cfgPath} 已存在，跳过`);
    }
    const r = await refresh(project);
    console.log(`refresh ok=${r.refreshed} version=${r.version} stale=${r.stale} lint=${JSON.stringify(r.lint)}`);
    return;
  }

  if (cmd === 'manifest' && sub === 'refresh') {
    const r = await refresh(project);
    console.log(`refresh ok=${r.refreshed} version=${r.version} stale=${r.stale} lint=${JSON.stringify(r.lint)}`);
    if (r.issues?.length) {
      for (const i of r.issues) console.log(`  [${i.level}] ${i.ruleId} ${i.target}: ${i.message}`);
    }
    return;
  }

  if (cmd === 'lint') {
    if (existsSync(`${project}/.steamer/index.db`)) {
      const r = await refresh(project, { silent: true });
      const issues = r.issues ?? [];
      console.log(`lint: error=${r.lint.red} warn=${r.lint.yellow} suggestion=${r.lint.suggest}`);
      for (const i of issues) console.log(`  [${i.level}] ${i.ruleId} ${i.target}: ${i.message}${i.confidence ? ` (confidence=${i.confidence})` : ''}`);
    } else {
      const { issues } = await lintRoot(project);
      console.log(`lint: ${issues.length} issues`);
      for (const i of issues) console.log(`  [${i.level}] ${i.ruleId} ${i.target}: ${i.message}`);
    }
    const stale = loadManifest(project)?.entities ?? {};
    const staleCount = Object.values(stale).filter(e => e.sync.state === 'stale').length;
    console.log(`stale: ${staleCount}`);
    return;
  }

  if (cmd === 'session' && sub === 'list') {
    const list = listSessions(project, arg('projectId') ?? 'default');
    if (!list.length) console.log('（暂无会话）');
    for (const s of list) console.log(`${s.id}  ${s.intent.padEnd(16)} ${s.entity_name ?? '-'}  ${s.status}  ${s.created_at}`);
    return;
  }

  if (cmd === 'intent' && sub) {
    const intent = sub as Intent;
    const r = await runIntent(project, arg('adapter'), 'default', intent, {
      entity: arg('entity'), stack: arg('stack'), detail: arg('detail'), path: arg('path'), effectWish: arg('wish'),
    }, { resumeId: arg('resume') });
    console.log('ok:', r.cli.ok, 'exit:', r.cli.exitCode, 'task:', r.taskId);
    console.log('stdout:', r.cli.stdout.slice(0, 500));
    console.log('written:', r.written);
    process.exit(r.cli.ok ? 0 : 1);
  }

  console.error('用法: steamer init | steamer manifest refresh | steamer lint | steamer intent <intent> --entity Lot --stack python [--adapter mock] | steamer session list');
  process.exit(1);
}

main().catch(err => {
  console.error(err?.message ?? err);
  process.exit(1);
});

void args;
