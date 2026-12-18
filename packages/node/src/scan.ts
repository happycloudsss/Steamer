import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import type { ImplSource } from '@steamer/core';
import type { SourceFile } from '@steamer/core';

export interface ScanResult {
  specs: SourceFile[];
  details: SourceFile[];
  pseudos: SourceFile[];
  impls: ImplSource[];
  archFiles: SourceFile[];
  adrFiles: SourceFile[];
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function walk(root: string, relDir: string, filter: (rel: string, name: string) => boolean): string[] {
  const start = join(root, relDir);
  if (!existsSync(start)) return [];
  const out: string[] = [];
  const visit = (dir: string) => {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries.sort()) {
      if (name === 'node_modules' || name === '.git' || name.startsWith('.')) continue;
      const full = join(dir, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        visit(full);
      } else if (st.isFile()) {
        const rel = toPosix(relative(root, full));
        if (filter(rel, name)) out.push(full);
      }
    }
  };
  visit(start);
  return out.sort();
}

function readSource(root: string, full: string): SourceFile {
  const st = statSync(full);
  return {
    path: toPosix(relative(root, full)),
    content: readFileSync(full, 'utf8'),
    mtime: st.mtime.toISOString(),
  };
}

export function readSpecHashAtGen(content: string): string | undefined {
  const m = content.match(/@specHash\s+([a-f0-9]+)/);
  return m?.[1];
}

function parseCoverage(content: string): { commands?: string[]; invariants?: string[] } | undefined {
  const m = content.match(/@coverage\s+(?:commands=([^\s]+))?\s*(?:invariants=([^\s]+))?/);
  if (!m || (!m[1] && !m[2])) return undefined;
  const split = (s?: string) => s ? s.replace(/^\[|\]$/g, '').split(/[|,]/).map(x => x.trim()).filter(Boolean) : [];
  return { commands: split(m[1]), invariants: split(m[2]) };
}

function parseTestResult(content: string): { total: number; passed: number; lastRunAt?: string } | undefined {
  const m = content.match(/@test\s+total=(\d+)\s+passed=(\d+)/);
  if (!m) return undefined;
  return { total: Number(m[1]), passed: Number(m[2]), lastRunAt: new Date(0).toISOString() };
}

/** 白名单扫描：specs/ details/ architecture/ adr/ src/ assets/pdl/（.steamer/ 永不在内） */
export function scan(root: string): ScanResult {
  const specs = walk(root, 'specs', (_r, n) => n.endsWith('.spec.md')).map(f => readSource(root, f));
  const details = walk(root, 'details', (_r, n) => n.endsWith('.detail.md')).map(f => readSource(root, f));
  const pseudos = walk(root, 'assets/pdl', (_r, n) => n.endsWith('.pdl.md')).map(f => readSource(root, f));
  const archFiles = walk(root, 'architecture', (_r, n) => n.endsWith('.md') || n.endsWith('.json')).map(f => readSource(root, f));
  const adrFiles = walk(root, 'adr', (_r, n) => n.endsWith('.md')).map(f => readSource(root, f));

  const codeExt = new Set(['.ts', '.tsx', '.js', '.mjs', '.py', '.go', '.java', '.kt', '.rs', '.cs', '.vue']);
  const implPaths = walk(root, 'src', (_r, n) => codeExt.has(extname(n).toLowerCase()) && !n.endsWith('.d.ts'));
  const impls: ImplSource[] = implPaths.map(full => {
    const src = readSource(root, full);
    const segs = src.path.split('/');
    const seg = (segs[1] ?? 'ts').toLowerCase();
    const isFe = /frontend|vue|web|ui/.test(seg) || /@side\s+frontend/.test(src.content);
    const stack = seg === 'frontend' || seg === 'vue' || seg === 'web' ? 'vue3' : seg;
    return {
      path: src.path,
      content: src.content,
      stack,
      side: isFe ? 'frontend' : 'backend',
      mtime: src.mtime,
      specHashAtGen: readSpecHashAtGen(src.content),
      declaredCoverage: parseCoverage(src.content),
      testResult: parseTestResult(src.content),
    };
  });
  return { specs, details, pseudos, impls, archFiles, adrFiles };
}

/** 盖章 @specHash（CLI 回写源码内标记，不碰索引） */
export function stampSpecHashContent(content: string, specHash: string): string {
  const re = /@specHash\s+[a-f0-9]+/;
  if (re.test(content)) return content.replace(re, `@specHash ${specHash}`);
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const comment = /\.py$/.test(content) || /^#!/.test(content) ? `# @specHash ${specHash}` : `// @specHash ${specHash}`;
  return `${comment}${nl}${content}`;
}
