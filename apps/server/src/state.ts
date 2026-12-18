import { existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';

export interface WorkspaceState {
  root: string;
  recent: string[];
}

const state: WorkspaceState = {
  root: process.cwd(),
  recent: [],
};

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
    isGitRepo: existsSync(`${state.root}/.git`),
  };
}

export function openWorkspace(folder: string): { ok: boolean; error?: string } {
  if (!folder || !folder.trim()) return { ok: false, error: '路径不能为空' };
  const abs = resolve(folder.trim());
  let st;
  try { st = statSync(abs); } catch { return { ok: false, error: '文件夹不存在' }; }
  if (!st.isDirectory()) return { ok: false, error: '不是文件夹' };
  state.root = abs;
  state.recent = [abs, ...state.recent.filter(r => r !== abs)].slice(0, 10);
  return { ok: true };
}
