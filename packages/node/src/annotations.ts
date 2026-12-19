import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Annotation } from '@steamer/core';

const MAIN = 'annotations.jsonl';
const STEAMER_MAIN = '.steamer/annotations.jsonl';
const DIR = '.steamer/annotations';

function parseLines(text: string, out: Annotation[]): void {
  for (const l of text.split(/\r?\n/)) {
    if (!l.trim()) continue;
    try {
      const obj = JSON.parse(l);
      if (obj && obj.id) out.push(obj);
    } catch { /* ignore malformed line */ }
  }
}

/** 读取：根 annotations.jsonl + .steamer/annotations.jsonl + .steamer/annotations/*.jsonl */
export function loadAnnotations(root: string): Annotation[] {
  const out: Annotation[] = [];
  for (const rel of [MAIN, STEAMER_MAIN]) {
    const p = `${root}/${rel}`;
    if (existsSync(p)) {
      try { parseLines(readFileSync(p, 'utf8'), out); } catch { /* ignore */ }
    }
  }
  const d = `${root}/${DIR}`;
  if (existsSync(d)) {
    try {
      for (const f of readdirSync(d).filter(x => x.endsWith('.jsonl')).sort()) {
        parseLines(readFileSync(`${d}/${f}`, 'utf8'), out);
      }
    } catch { /* ignore */ }
  }
  // 去重（同 id 保留最新）
  const map = new Map<string, Annotation>();
  for (const a of out) map.set(a.id, a);
  return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 追加式：统一写入根目录 annotations.jsonl（可提交、可协作）；refresh 不触碰本文件 */
export function addAnnotation(root: string, a: Omit<Annotation, 'id' | 'createdAt'>): Annotation {
  const rec: Annotation = { ...a, id: randomUUID(), createdAt: new Date().toISOString() };
  const line = JSON.stringify(rec) + '\n';
  appendFileSync(`${root}/${MAIN}`, line, 'utf8');
  return rec;
}
