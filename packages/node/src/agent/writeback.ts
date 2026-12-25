import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { hashContent, matchEntity, parseSpecFile } from '@steamer/core';
import { scan, stampSpecHashContent } from '../scan.js';
import { refresh } from '../refreshRunner.js';
import { verifyPostgresDdl } from '../ddlVerify.js';
import type { CliResult, ContextTarget } from './types.js';

function normalizeRel(relFile: string): string {
  return relFile.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * 在已存在的实现文件头补/写 @specHash 标记（只写源码，不碰索引）。
 * 绝不创建目录/文件；目标不存在返回 false（B3）。
 */
export function ensureSpecHashStamp(root: string, relFile: string, specHash: string): boolean {
  const rel = normalizeRel(relFile);
  if (!rel || rel.split('/').includes('..')) return false;
  const full = `${root}/${rel}`;
  if (!existsSync(full)) return false;
  let st;
  try { st = statSync(full); } catch { return false; }
  if (!st.isFile()) return false;
  const content = readFileSync(full, 'utf8');
  const next = stampSpecHashContent(content, specHash, rel);
  if (next === content) return false;
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, next, 'utf8');
  renameSync(tmp, full);
  return true;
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
 * 1) 仅当 CLI 实际改动/创建了目标实现文件（cli.changedFiles）时才补盖 @specHash；空跑不盖章、不新建文件（B3）；
 * 2) 触发 refresh 从真相源+源码全量重建索引（沙箱 gen-preview 不触发 refresh）。
 */
export async function writeback(
  root: string,
  intent: string,
  target: ContextTarget,
  cli: CliResult,
  opts: { onLog?: (line: string) => void } = {},
): Promise<string[]> {
  const log = opts.onLog ?? (() => { /* noop */ });
  const out: string[] = [];
  const changed = [...new Set((cli.changedFiles ?? []).map(normalizeRel).filter(Boolean))];
  if (intent === 'gen-preview') {
    return changed.filter(f => f.startsWith('.steamer/sandbox/'));
  }
  const stampIntents = new Set(['gen-impl', 'replay-entity', 'lint-fix']);
  if (stampIntents.has(intent) && target.entity) {
    const specHash = await currentSpecHash(root, target.entity);
    if (specHash) {
      const incidental: string[] = [];
      for (const f of changed) {
        if (f.startsWith('.steamer/sandbox/')) continue;
        if (!f.startsWith('src/')) { incidental.push(f); continue; }
        let content: string;
        try {
          const full = `${root}/${f}`;
          if (!existsSync(full) || !statSync(full).isFile()) continue;
          content = readFileSync(full, 'utf8');
        } catch { continue; }
        // N4：只有归属目标实体的文件才盖目标 specHash；其它实体/公共文件原样保留
        if (!matchEntity({ path: f, content }, target.entity)) {
          incidental.push(f);
          continue;
        }
        if (ensureSpecHashStamp(root, f, specHash)) out.push(f);
      }
      if (incidental.length) {
        log(`顺带改动（不属于目标实体 ${target.entity}，未盖 @specHash）：${incidental.join(', ')}`);
      }
    }
  }
  const res = await refresh(root);
  if (res.refreshed) out.push('.steamer/index.db', '.steamer/manifest/');
  if (intent === 'gen-ddl' && process.env.STEAMER_PG_URL) {
    const ddl = scan(root).ddlFiles.map(f => f.path);
    if (ddl.length) {
      const verify = await verifyPostgresDdl(root, ddl);
      log(verify.ok
        ? `PostgreSQL 真实验证通过：${verify.tables.length} 张表（事务内回滚，无残留）`
        : `PostgreSQL 真实验证失败：${verify.error ?? verify.reason ?? '未知错误'}`);
    }
  }
  for (const f of changed) {
    if (!f.startsWith('.steamer/sandbox/')) out.push(f);
  }
  return [...new Set(out)];
}
