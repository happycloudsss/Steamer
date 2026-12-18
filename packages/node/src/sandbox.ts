import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export interface DraftInfo {
  name: string;
  createdAt: string;
  files: string[];
  meta?: Record<string, any>;
}

export interface SandboxSlot {
  id: string;
  name: string;
  level: 'L1' | 'L2';
  nonSim: boolean;
  description: string;
  artifact: string;
}

export const SANDBOX_SLOTS: SandboxSlot[] = [
  { id: 'capability', name: '能力预览器', level: 'L1', nonSim: false, description: 'equipmentClass 选择 + 假属性 → 字段控件/可配参数/约束/状态色（声明式，不执行业务代码）', artifact: '声明式表单/卡片' },
  { id: 'state-sim', name: '状态机模拟器', level: 'L1', nonSim: false, description: '初始状态 + 事件序列 → 按状态表逐步高亮转移，显示拒绝/raises（非执行推进）', artifact: '声明式状态图' },
  { id: 'algo-trace', name: '算法演算器', level: 'L1', nonSim: true, description: 'detail 算法步骤 + 假数据 → 按步骤的示意 trace（降级示意脚本）', artifact: '步骤条 trace' },
  { id: 'concurrency-story', name: '并发冲突演示器', level: 'L1', nonSim: true, description: '编排好的两命令时序 → 时序故事板，标冲突点（视觉示意，非仿真）', artifact: '时序故事板' },
];

function sandboxRoot(root: string): string {
  return `${root}/.steamer/sandbox`;
}

/** 只读列草稿：绝不触发 refresh、不写 index.db、不碰 specs */
export function listDrafts(root: string): DraftInfo[] {
  const dir = sandboxRoot(root);
  if (!existsSync(dir)) return [];
  const out: DraftInfo[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (!st.isDirectory()) continue;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d).sort()) {
        const p = join(d, f);
        const s = statSync(p);
        if (s.isDirectory()) walk(p);
        else files.push(relative(full, p).replace(/\\/g, '/'));
      }
    };
    walk(full);
    let meta: Record<string, any> | undefined;
    if (files.includes('draft.json')) {
      try { meta = JSON.parse(readFileSync(join(full, 'draft.json'), 'utf8')); } catch { /* ignore */ }
    }
    out.push({ name, createdAt: st.birthtime.toISOString(), files, meta });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 删除草稿：只允许删 .steamer/sandbox/<name>/ */
export function deleteDraft(root: string, name: string): boolean {
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(name) || name.includes('..')) return false;
  const dir = resolve(sandboxRoot(root), name);
  const base = resolve(sandboxRoot(root));
  if (!dir.startsWith(base + '\\') && !dir.startsWith(base + '/')) return false;
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}

export function draftFile(root: string, name: string, file: string): string | null {
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(name) || name.includes('..')) return null;
  const base = resolve(sandboxRoot(root), name);
  const full = resolve(base, file || 'index.html');
  if (!full.startsWith(base + '\\') && !full.startsWith(base + '/')) return null;
  if (!existsSync(full)) return null;
  try {
    if (!statSync(full).isFile()) return null;
  } catch { return null; }
  return full;
}

export function ensureSandboxDir(root: string): void {
  const d = sandboxRoot(root);
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
}
