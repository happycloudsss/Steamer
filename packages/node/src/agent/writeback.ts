import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashContent, parseSpecFile } from '@steamer/core';
import { scan } from '../scan.js';
import { refresh } from '../refreshRunner.js';
import type { CliResult, ContextTarget } from './types.js';

/** 在实现文件头补/写 @specHash 标记（只写源码，不碰索引） */
export function ensureSpecHashStamp(root: string, relFile: string, specHash: string): void {
  const full = `${root}/${relFile}`;
  let content: string;
  if (existsSync(full)) {
    content = readFileSync(full, 'utf8');
  } else {
    mkdirSync(dirname(full), { recursive: true });
    const ext = relFile.split('.').pop();
    content = ext === 'py' ? `# ${relFile}\n` : `// ${relFile}\n`;
  }
  if (/@specHash\s+[a-f0-9]+/.test(content)) {
    content = content.replace(/@specHash\s+[a-f0-9]+/, `@specHash ${specHash}`);
  } else {
    const isPy = relFile.endsWith('.py') || content.startsWith('#!');
    const line = `${isPy ? '#' : '//'} @specHash ${specHash}\n`;
    // 若已有首行注释，追加在头部
    content = line + content;
  }
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, full);
}

async function currentSpecHash(root: string, entity: string): Promise<string | undefined> {
  const facts = scan(root);
  const specFile = facts.specs.find(f => {
    const parsed = parseSpecFile(f);
    return parsed.name === entity;
  });
  return specFile ? hashContent(specFile.content) : undefined;
}

/**
 * 回写铁律（L6）：CLI 不直接写索引。
 * 1) 代码类意图：缺 @specHash 标记则按当前 spec 哈希补盖；
 * 2) 触发 refresh 从真相源+源码全量重建索引（沙箱 gen-preview 不触发 refresh）。
 */
export async function writeback(root: string, intent: string, target: ContextTarget, cli: CliResult): Promise<string[]> {
  const out: string[] = [];
  if (intent === 'gen-preview') {
    return cli.changedFiles.filter(f => f.startsWith('.steamer/sandbox/'));
  }
  if ((intent === 'gen-impl' || intent === 'replay-entity') && target.entity) {
    const stack = target.stack ?? 'python';
    const ext = stack === 'python' ? 'py' : stack === 'vue3' ? 'vue' : 'ts';
    const rel = `src/${stack}/${target.entity.toLowerCase()}.${ext}`;
    const specHash = await currentSpecHash(root, target.entity);
    if (specHash) {
      ensureSpecHashStamp(root, rel, specHash);
      out.push(rel);
    }
  }
  const res = await refresh(root);
  if (res.refreshed) out.push('.steamer/index.db', '.steamer/manifest/');
  for (const f of cli.changedFiles) {
    if (!f.startsWith('.steamer/sandbox/')) out.push(f);
  }
  return [...new Set(out)];
}
