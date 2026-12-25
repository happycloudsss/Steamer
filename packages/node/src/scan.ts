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
  schemaModels: SourceFile[];
  schemaConventions?: SourceFile;
  ddlFiles: SourceFile[];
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

function parseTestResult(content: string, mtime?: string): { total: number; passed: number; lastRunAt?: string } | undefined {
  const m = content.match(/@test\s+total=(\d+)\s+passed=(\d+)/);
  if (!m) return undefined;
  return { total: Number(m[1]), passed: Number(m[2]), lastRunAt: mtime ?? new Date(0).toISOString() };
}

function readDeclaredEntity(content: string): string | undefined {
  const m = content.match(/@entity\s+([A-Za-z_][\w-]*)/);
  return m?.[1];
}

const EXT_STACK: Record<string, string> = {
  '.py': 'python', '.ts': 'ts', '.tsx': 'ts', '.js': 'ts', '.mjs': 'ts', '.jsx': 'ts',
  '.go': 'go', '.java': 'java', '.kt': 'kotlin', '.rs': 'rust', '.cs': 'cs', '.vue': 'vue3',
};

/** 白名单扫描：specs/ details/ schema/ architecture/ adr/ src/ assets/pdl/（.steamer/ 永不在内） */
export function scan(root: string): ScanResult {
  const specs = walk(root, 'specs', (_r, n) => n.endsWith('.spec.md')).map(f => readSource(root, f));
  const details = walk(root, 'details', (_r, n) => n.endsWith('.detail.md')).map(f => readSource(root, f));
  const pseudos = walk(root, 'assets/pdl', (_r, n) => n.endsWith('.pdl.md')).map(f => readSource(root, f));
  const schemaModels = walk(root, 'schema', (_r, n) => n.endsWith('.model.md')).map(f => readSource(root, f));
  const conventionsPath = join(root, 'schema', 'conventions.md');
  const schemaConventions = existsSync(conventionsPath) ? readSource(root, conventionsPath) : undefined;
  const ddlFiles = walk(root, 'db/ddl', (_r, n) => n.toLowerCase().endsWith('.sql')).map(f => readSource(root, f));
  const archFiles = walk(root, 'architecture', (_r, n) => n.endsWith('.md') || n.endsWith('.json')).map(f => readSource(root, f));
  const adrFiles = walk(root, 'adr', (_r, n) => n.endsWith('.md')).map(f => readSource(root, f));

  const codeExt = new Set(['.ts', '.tsx', '.js', '.mjs', '.py', '.go', '.java', '.kt', '.rs', '.cs', '.vue']);
  const implPaths = walk(root, 'src', (_r, n) => codeExt.has(extname(n).toLowerCase()) && !n.endsWith('.d.ts'));
  const impls: ImplSource[] = implPaths.map(full => {
    const src = readSource(root, full);
    const segs = src.path.split('/');
    // B7：直接放在 src/ 下的文件（如 src/lot.py）按扩展名推断 stack
    const hasDirLayer = segs.length > 2 && !segs[1].includes('.');
    const dirSeg = hasDirLayer ? segs[1].toLowerCase() : '';
    const extSeg = EXT_STACK[extname(src.path).toLowerCase()] ?? 'ts';
    let stack = dirSeg || extSeg;
    if (stack === 'frontend' || stack === 'vue' || stack === 'web') stack = 'vue3';
    const isFe = stack === 'vue3' || /frontend|vue|web|ui/.test(dirSeg) || /@side\s+frontend/.test(src.content);
    const rec: ImplSource & { declaredEntity?: string } = {
      path: src.path,
      content: src.content,
      stack,
      side: isFe ? 'frontend' : 'backend',
      mtime: src.mtime,
      specHashAtGen: readSpecHashAtGen(src.content),
      declaredCoverage: parseCoverage(src.content),
      testResult: parseTestResult(src.content, src.mtime),
      declaredEntity: readDeclaredEntity(src.content),
    };
    return rec;
  });
  return { specs, details, pseudos, impls, archFiles, adrFiles, schemaModels, schemaConventions, ddlFiles };
}

const HASH_COMMENT_EXTS = new Set([
  '.py', '.sh', '.bash', '.zsh', '.yaml', '.yml', '.ps1', '.rb', '.toml', '.ini',
]);
const DASH_COMMENT_EXTS = new Set(['.sql', '.lua']);
const HTML_COMMENT_EXTS = new Set(['.html', '.htm', '.vue', '.xml', '.md', '.markdown']);

/** N24：按文件扩展名选择注释符；未知类型回退 // */
export function commentStyleForFile(filePath: string, content = ''): { prefix: string; suffix: string } {
  const ext = extname(filePath).toLowerCase();
  if (HASH_COMMENT_EXTS.has(ext)) return { prefix: '#', suffix: '' };
  if (DASH_COMMENT_EXTS.has(ext)) return { prefix: '--', suffix: '' };
  if (HTML_COMMENT_EXTS.has(ext)) return { prefix: '<!--', suffix: '-->' };
  if (ext) return { prefix: '//', suffix: '' };
  if (/^#!.*\b(python|bash|sh|zsh|pwsh|ruby)\b/i.test(content)) return { prefix: '#', suffix: '' };
  if (/^--\s/.test(content)) return { prefix: '--', suffix: '' };
  return { prefix: '//', suffix: '' };
}

/** 盖章 @specHash（CLI 回写源码内标记，不碰索引） */
export function stampSpecHashContent(content: string, specHash: string, filePath = ''): string {
  const re = /@specHash\s+[a-f0-9]+/;
  if (re.test(content)) return content.replace(re, `@specHash ${specHash}`);
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const { prefix, suffix } = commentStyleForFile(filePath, content);
  const comment = suffix
    ? `${prefix} @specHash ${specHash} ${suffix}`
    : `${prefix} @specHash ${specHash}`;
  return `${comment}${nl}${content}`;
}
