import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashContent, type Manifest } from '@steamer/core';
import { unifiedDiff, diffStats, type DiffResult } from './diff.js';
import { safeResolve } from './indexReader.js';

/**
 * 唯一允许写 specs/ details/ architecture/ adr/ 的模块（L1/L2）。
 * 网站只能经 proposeDiff → 人工确认 → commitDiff 落盘（L2）。
 * 沙箱目录(.steamer/sandbox/)零写入，不走本模块。
 */
const WRITABLE_PREFIXES = ['specs/', 'details/', 'architecture/', 'adr/'];

function assertWritable(relPath: string): void {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!WRITABLE_PREFIXES.some(p => rel.startsWith(p))) {
    throw new Error(`拒绝写入：仅允许 specs/ details/ architecture/ adr/ 下的文件（${rel}）`);
  }
  if (!/\.(md|json)$/i.test(rel)) throw new Error(`拒绝写入：仅允许 md/json 文件（${rel}）`);
  if (rel.split('/').includes('..')) throw new Error('拒绝写入：路径包含 ..');
}

export function proposeDiff(root: string, relPath: string, newContent: string): DiffResult {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  assertWritable(rel);
  const full = safeResolve(root, rel);
  const oldContent = existsSync(full) ? readFileSync(full, 'utf8') : '';
  const diff = unifiedDiff(oldContent, newContent, `a/${rel}`, `b/${rel}`);
  const stats = diffStats(diff);
  return {
    path: rel,
    oldContent,
    newContent,
    diff,
    additions: stats.additions,
    deletions: stats.deletions,
  };
}

export interface CascadeImpact {
  affectedEntities: { name: string; reason: string; from: string; to: string }[];
  message: string;
}

/** L6 级联影响：改 spec 会让基于旧 specHash 的实现变 stale；改 detail 影响绑定实体预检 */
export function computeCascadeImpact(manifest: Manifest, relPath: string, newContent: string): CascadeImpact {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const affected: CascadeImpact['affectedEntities'] = [];
  if (rel.startsWith('specs/')) {
    const entity = Object.entries(manifest.entities).find(([, e]) => e.spec.path === rel);
    if (entity) {
      const [name, e] = entity;
      const currentSync = e.sync.state;
      const newHash = hashContent(newContent);
      for (const impl of Object.values(e.impl)) {
        if (impl.specHashAtGen && impl.specHashAtGen !== newHash) {
          const willStale = currentSync === 'done';
          affected.push({ name, reason: `实现基于旧 specHash，将变为 stale`, from: currentSync, to: 'stale' });
          void willStale;
          break;
        }
      }
      // 该实体引用的 detail 绑定的其他实体
    }
  } else if (rel.startsWith('details/')) {
    // 从新旧内容匹配 bindsTo 粗略判断
    const m = newContent.match(/bindsTo:\s*\[([^\]]+)\]/);
    const ents = m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [];
    for (const ent of ents) {
      if (manifest.entities[ent]) {
        affected.push({ name: ent, reason: '绑定的 detail 变更，预检/lint 结果将变化', from: 'ready', to: 'recheck' });
      }
    }
  }
  const unique = affected.filter((a, i, arr) => arr.findIndex(x => x.name === a.name && x.reason === a.reason) === i);
  let message = '无级联影响';
  if (unique.length) {
    const staleCount = unique.filter(a => a.to === 'stale').length;
    if (staleCount) message = `此改动将使 ${staleCount} 个实体 sync 变 stale`;
    else message = `此改动将影响 ${unique.length} 个实体的预检/lint`;
  }
  return { affectedEntities: unique, message };
}

export interface CommitResult {
  path: string;
  written: true;
  additions: number;
  deletions: number;
}

/** 校验 + 原子写 + 记账（调用方随后触发 refresh + SSE） */
export function commitDiff(root: string, relPath: string, newContent: string, author = 'web'): CommitResult {
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const preview = proposeDiff(root, rel, newContent);
  if (!preview.diff) {
    return { path: rel, written: true, additions: 0, deletions: 0 };
  }
  const full = safeResolve(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, newContent, 'utf8');
  renameSync(tmp, full);
  void author;
  return { path: rel, written: true, additions: preview.additions, deletions: preview.deletions };
}
