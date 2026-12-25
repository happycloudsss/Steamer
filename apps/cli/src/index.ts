#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSchemaMigrationDraft, defaultConfig, ensureDefaultAdapters, isIntent, lintRoot, listSessions,
  loadManifest, refresh, runIntent,
} from '@steamer/node';

ensureDefaultAdapters();

const USAGE = `用法:
  steamer init [--project <dir>]
  steamer manifest refresh [--project <dir>]
  steamer lint [--project <dir>]
  steamer intent <intent> --entity Lot --stack python [--detail <name>] [--path <name>] [--wish <text>] [--adapter mock] [--resume <id>] [--project <dir>]
  steamer schema diff [--out <file>] [--project <dir>]
  steamer session list [--projectId <id>] [--project <dir>]
选项:
  -h, --help       显示帮助
  -v, --version    显示版本
  --key=value      支持的参数写法（等价于 --key value）`;

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'));
    return String(pkg.version ?? '0.0.0');
  } catch {
    return '0.0.0';
  }
}

interface Parsed {
  flags: Record<string, string | boolean>;
  positional: string[];
}

function parseArgs(argv: string[]): Parsed {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (a === '-h' || a === '-v') { flags[a.slice(1)] = true; continue; }
    if (a.startsWith('--')) {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[body] = next;
          i++;
        } else {
          flags[body] = true;
        }
      }
      continue;
    }
    positional.push(a);
  }
  return { flags, positional };
}

const { flags, positional } = parseArgs(process.argv.slice(2));

function opt(k: string): string | undefined {
  const v = flags[k];
  return typeof v === 'string' ? v : undefined;
}

const INIT_GITIGNORE = [
  '.steamer/index.db',
  '.steamer/index.db-*',
  '.steamer/sessions.db',
  '.steamer/sessions.db-*',
  '.steamer/manifest/',
  '.steamer/sandbox/',
  '.steamer/layout/',
  '.steamer/.refresh.lock',
  '.steamer/.agent-write.lock',
  '.steamer/annotations/',
  '.steamer/packets/',
  'node_modules/',
];

/** init 补齐 .gitignore 中缺失的运行时目录（幂等，兼容既有项目） */
function ensureInitGitignore(root: string): void {
  const p = `${root}/.gitignore`;
  if (!existsSync(p)) {
    writeFileSync(p, INIT_GITIGNORE.join('\n') + '\n', 'utf8');
    console.log(`已创建 ${p}`);
    return;
  }
  const raw = readFileSync(p, 'utf8');
  const lines = new Set(raw.split(/\r?\n/).map(l => l.trim()));
  const missing = INIT_GITIGNORE.filter(entry => !lines.has(entry));
  if (!missing.length) return;
  const nl = raw.length && !raw.endsWith('\n') ? '\n' : '';
  writeFileSync(p, `${raw}${nl}${missing.join('\n')}\n`, 'utf8');
  console.log(`已更新 ${p}（追加 ${missing.join('、')}）`);
}

const project = resolve(opt('project') ?? process.cwd());
const cmd = positional[0];
const sub = positional[1];

async function main(): Promise<number> {
  if (flags.help || flags.h) {
    console.log(USAGE);
    return 0;
  }
  if (flags.version || flags.v) {
    console.log(version());
    return 0;
  }
  if (!cmd) {
    console.error(USAGE);
    return 2;
  }

  if (cmd === 'init') {
    const dir = `${project}/.steamer`;
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const specsDir = `${project}/specs`;
    if (!existsSync(specsDir)) {
      mkdirSync(specsDir, { recursive: true });
      console.log(`已创建 ${specsDir}`);
    }
    const cfgPath = `${dir}/config.json`;
    if (!existsSync(cfgPath)) {
      const cfg = defaultConfig();
      cfg.cli = { ...cfg.cli, adapter: 'mock', mode: 'plan' };
      writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
      console.log(`已创建 ${cfgPath}`);
    } else {
      console.log(`${cfgPath} 已存在，跳过`);
    }
    ensureInitGitignore(project);
    const r = await refresh(project);
    console.log(`refresh ok=${r.refreshed} version=${r.version} stale=${r.stale} lint=${JSON.stringify(r.lint)}`);
    return 0;
  }

  if (cmd === 'manifest') {
    if (sub !== 'refresh') {
      console.error(`manifest 需要子命令 refresh\n${USAGE}`);
      return 2;
    }
    const r = await refresh(project);
    console.log(`refresh ok=${r.refreshed} version=${r.version} stale=${r.stale} lint=${JSON.stringify(r.lint)}`);
    if (r.issues?.length) {
      for (const i of r.issues) console.log(`  [${i.level}] ${i.ruleId} ${i.target}: ${i.message}`);
    }
    return 0;
  }

  if (cmd === 'lint') {
    let issues: Awaited<ReturnType<typeof lintRoot>>['issues'] = [];
    if (existsSync(`${project}/.steamer/index.db`)) {
      const r = await refresh(project, { silent: true });
      if (r.issues) {
        issues = r.issues;
      } else {
        issues = (await lintRoot(project)).issues;
      }
    } else {
      issues = (await lintRoot(project)).issues;
    }
    const errors = issues.filter(i => i.level === 'error').length;
    const warns = issues.filter(i => i.level === 'warn').length;
    const suggests = issues.filter(i => i.level === 'suggestion').length;
    console.log(`lint: error=${errors} warn=${warns} suggestion=${suggests}`);
    for (const i of issues) {
      console.log(`  [${i.level}] ${i.ruleId} ${i.target}: ${i.message}${i.confidence ? ` (confidence=${i.confidence})` : ''}`);
    }
    const stale = loadManifest(project)?.entities ?? {};
    const staleCount = Object.values(stale).filter(e => e.sync.state === 'stale').length;
    console.log(`stale: ${staleCount}`);
    // H1：存在 error 级别问题时以非零退出，便于 CI 当门禁
    return errors > 0 ? 1 : 0;
  }

  if (cmd === 'session') {
    if (sub !== 'list') {
      console.error(`session 需要子命令 list\n${USAGE}`);
      return 2;
    }
    const list = listSessions(project, opt('projectId') ?? 'default');
    if (!list.length) console.log('（暂无会话）');
    for (const s of list) console.log(`${s.id}  ${s.intent.padEnd(16)} ${s.entity_name ?? '-'}  ${s.status}  ${s.created_at}`);
    return 0;
  }

  if (cmd === 'schema') {
    if (sub !== 'diff') {
      console.error(`schema 需要子命令 diff\n${USAGE}`);
      return 2;
    }
    const draft = buildSchemaMigrationDraft(project);
    const out = opt('out');
    if (out) {
      const target = resolve(project, out);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, draft.sql, 'utf8');
      console.log(`已写入 ${target}`);
    } else {
      console.log(draft.sql);
    }
    if (draft.manualNotes.length) {
      console.log('人工确认项:');
      for (const note of draft.manualNotes) console.log(`  - ${note}`);
    }
    return 0;
  }

  if (cmd === 'intent') {
    if (!sub) {
      console.error(`intent 需要意图名\n${USAGE}`);
      return 2;
    }
    if (!isIntent(sub)) {
      console.error(`未知意图: ${sub}\n${USAGE}`);
      return 2;
    }
    const r = await runIntent(project, opt('adapter'), 'default', sub, {
      entity: opt('entity'), stack: opt('stack'), detail: opt('detail'), path: opt('path'), effectWish: opt('wish'),
    }, { resumeId: opt('resume') });
    console.log('ok:', r.cli.ok, 'exit:', r.cli.exitCode, 'task:', r.taskId);
    console.log('stdout:', r.cli.stdout.slice(0, 500));
    console.log('written:', r.written);
    return r.cli.ok ? 0 : 1;
  }

  console.error(`未知命令: ${cmd}\n${USAGE}`);
  return 2;
}

main()
  .then(code => {
    if (code) process.exitCode = code;
  })
  .catch(err => {
    console.error(err?.message ?? err);
    process.exitCode = 1;
  });
