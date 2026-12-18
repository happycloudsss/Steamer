import { reactive } from 'vue';
import { apiGet, apiDelete, apiPost } from '@/api/client';
import { connectSse, onSse, onSseConnected } from '@/api/events';

export interface Summary {
  empty: boolean;
  entityCount: number;
  staleCount: number;
  detailCount: number;
  lint: { red: number; yellow: number; suggest: number };
  runningTasks: number;
  indexVersion: number;
  updatedAt: string;
  contexts: string[];
  adrCount: number;
}

export const workspace = reactive({
  info: { root: '', name: '', recent: [] as string[], isGitRepo: false },
  summary: {
    empty: true, entityCount: 0, staleCount: 0, detailCount: 0,
    lint: { red: 0, yellow: 0, suggest: 0 }, runningTasks: 0, indexVersion: 0,
    updatedAt: '', contexts: [], adrCount: 0,
  } as Summary,
  drafts: [] as any[],
  git: { repo: false, ok: false, clean: true, output: '', specsChanged: false },
  dataSource: (localStorage.getItem('steamer.dataSource') as 'live' | 'snapshot') || 'live',
  sseConnected: false,
  updatedFlash: false,
  loading: false,
  dirtyVersion: 0,
});

let flashTimer: any;
let started = false;

export async function reloadWorkspace(): Promise<void> {
  workspace.loading = true;
  try {
    const [info, summary, drafts, git] = await Promise.all([
      apiGet('/api/workspace'),
      apiGet('/api/manifest/summary'),
      apiGet('/api/sandbox/drafts').catch(() => ({ drafts: [] })),
      apiGet('/api/git/status').catch(() => ({ repo: false, ok: false, clean: true, output: '', specsChanged: false })),
    ]);
    workspace.info = info;
    workspace.summary = summary;
    workspace.drafts = drafts.drafts ?? [];
    workspace.git = git;
  } finally {
    workspace.loading = false;
  }
}

export async function reloadSummary(): Promise<void> {
  try {
    workspace.summary = await apiGet('/api/manifest/summary');
    workspace.drafts = (await apiGet('/api/sandbox/drafts').catch(() => ({ drafts: [] }))).drafts ?? [];
    workspace.git = await apiGet('/api/git/status').catch(() => workspace.git);
  } catch { /* ignore */ }
}

export function applyIndexUpdated(payload: any): void {
  if (payload?.version !== undefined) workspace.summary.indexVersion = payload.version;
  if (payload?.stale !== undefined) workspace.summary.staleCount = payload.stale;
  if (payload?.lint) workspace.summary.lint = payload.lint;
  workspace.dirtyVersion++;
  if (!payload?.initial) {
    workspace.updatedFlash = true;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { workspace.updatedFlash = false; }, 1800);
  }
  // 同步刷新 git/草稿/任务数（轻量）
  Promise.all([
    apiGet('/api/sandbox/drafts').catch(() => ({ drafts: [] })),
    apiGet('/api/git/status').catch(() => null),
  ]).then(([d, g]) => {
    if (d?.drafts) workspace.drafts = d.drafts;
    if (g) workspace.git = g;
  });
}

export function initWorkspaceStream(): void {
  if (started) return;
  started = true;
  connectSse();
  onSseConnected(v => { workspace.sseConnected = v; });
  onSse('index.updated', payload => applyIndexUpdated(payload));
  onSse('task.done', () => {
    apiGet('/api/manifest/summary').then(s => { workspace.summary.runningTasks = s.runningTasks; }).catch(() => {});
  });
  onSse('task.progress', () => { /* page-local */ });
  // 聚焦兜底：SSE 断开/漏事件时比较 indexVersion
  window.addEventListener('focus', async () => {
    try {
      const s = await apiGet<Summary>('/api/manifest/summary');
      if (s.indexVersion !== workspace.summary.indexVersion) {
        applyIndexUpdated({ version: s.indexVersion, stale: s.staleCount, lint: s.lint });
        workspace.summary = s;
      } else {
        workspace.summary.runningTasks = s.runningTasks;
      }
    } catch { /* ignore */ }
  });
}

export function setDataSource(v: 'live' | 'snapshot'): void {
  workspace.dataSource = v;
  localStorage.setItem('steamer.dataSource', v);
}

export async function cleanupDrafts(): Promise<number> {
  let n = 0;
  for (const d of [...workspace.drafts]) {
    try {
      await apiDelete(`/api/sandbox/drafts/${encodeURIComponent(d.name)}`);
      n++;
    } catch { /* ignore */ }
  }
  await reloadSummary();
  return n;
}

export async function openFolder(path: string): Promise<void> {
  await apiPost('/api/workspace/open', { path });
  workspace.dirtyVersion++;
  await reloadWorkspace();
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diff = Date.now() - t;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}
