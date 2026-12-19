import { existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

export interface WorkspaceState {
  root: string;
  recent: string[];
}

const state: WorkspaceState = {
  root: process.cwd(),
  recent: [],
};

/** H4：通过 git rev-parse 判断仓库（支持子目录/worktree 的 .git 文件），非 git 环境返回 false 不抛错 */
export function isGitRepo(root: string): boolean {
  try {
    const r = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root, encoding: 'utf8', timeout: 3000, windowsHide: true,
    });
    if (!r.error && r.status === 0) return r.stdout.trim() === 'true';
  } catch { /* ignore */ }
  try { return existsSync(`${root}/.git`); } catch { return false; }
}

export function initWorkspace(root: string): void {
  state.root = resolve(root);
  if (!state.recent.includes(state.root)) state.recent.unshift(state.root);
}

export function getRoot(): string {
  return state.root;
}

export function getWorkspaceInfo() {
  return {
    root: state.root,
    name: basename(state.root),
    recent: state.recent.slice(0, 10),
    isGitRepo: isGitRepo(state.root),
  };
}

export function openWorkspace(folder: string): { ok: boolean; error?: string } {
  if (!folder || !folder.trim()) return { ok: false, error: '路径不能为空' };
  const abs = resolve(folder.trim());
  let st;
  try { st = statSync(abs); } catch { return { ok: false, error: '文件夹不存在' }; }
  if (!st.isDirectory()) return { ok: false, error: '不是文件夹' };
  // A5：只接受已初始化的 Steamer 项目（specs/ 或 .steamer/），避免在任意目录静默生成空工作区
  const hasSpecs = existsSync(`${abs}/specs`) && statSync(`${abs}/specs`).isDirectory();
  const hasSteamer = existsSync(`${abs}/.steamer`) && statSync(`${abs}/.steamer`).isDirectory();
  if (!hasSpecs && !hasSteamer) {
    return { ok: false, error: `不是 Steamer 项目：未找到 specs/ 或 .steamer/ 目录（${abs}）。请先运行 \`npm run steamer -- init\`（或 \`npx tsx apps/cli/src/index.ts init\`）` };
  }
  state.root = abs;
  state.recent = [abs, ...state.recent.filter(r => r !== abs)].slice(0, 10);
  return { ok: true };
}
