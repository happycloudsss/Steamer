import { closeSync, openSync, unlinkSync, writeSync, existsSync, readFileSync, statSync } from 'node:fs';

/**
 * 本地 advisory 单飞锁（仅本机有效；跨人协调靠 git，§19.5）。
 * - withRefreshLock: 拿不到锁直接跳过（已有 refresh 在跑）；回调错误原样抛出
 * - withWriteLock: 排队等待（写类意图串行）
 * 残留锁恢复：锁文件内 pid 不存活立即回收；无有效 pid 的锁超过年龄阈值才回收；活 pid 永不被年龄回收。
 */
export const REFRESH_LOCK_STALE_MS = 30_000;
export const WRITE_LOCK_STALE_MS = 15 * 60_000;

function pidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM 表示进程存在但无权限发信号；ESRCH 才是已退出
    return err?.code === 'EPERM';
  }
}

/**
 * N22：带活 pid 的锁永不被年龄回收（只有死 pid / 无有效 pid 且足够陈旧才判过期）。
 * 大仓库慢刷新可能超过旧阈值，否则会被并发接管。
 */
function lockIsStale(lockPath: string, staleMs: number): boolean {
  let raw = '';
  try { raw = readFileSync(lockPath, 'utf8').trim(); } catch { return false; }
  const pid = Number(raw);
  if (Number.isFinite(pid) && pid > 0) return !pidAlive(pid);
  try {
    const age = Date.now() - statSync(lockPath).mtimeMs;
    return age > staleMs;
  } catch {
    return false;
  }
}

function tryAcquire(lockPath: string): boolean {
  let fd: number;
  try {
    fd = openSync(lockPath, 'wx');
  } catch {
    return false;
  }
  try {
    writeSync(fd, String(process.pid));
  } catch { /* ignore */ }
  try { closeSync(fd); } catch { /* ignore */ }
  return true;
}

export async function withRefreshLock(
  lockPath: string,
  fn: () => Promise<void> | void,
  opts: { staleMs?: number } = {},
): Promise<boolean> {
  const staleMs = opts.staleMs ?? REFRESH_LOCK_STALE_MS;
  let acquired = tryAcquire(lockPath);
  if (!acquired && existsSync(lockPath) && lockIsStale(lockPath, staleMs)) {
    try { unlinkSync(lockPath); } catch { /* ignore */ }
    acquired = tryAcquire(lockPath);
  }
  if (!acquired) return false;
  try {
    await fn();
    return true;
  } finally {
    try { unlinkSync(lockPath); } catch { /* ignore */ }
  }
}

export async function withRefreshLockStrict(lockPath: string, fn: () => Promise<void> | void): Promise<void> {
  const ok = await withRefreshLock(lockPath, fn);
  if (!ok) throw new Error('LOCK_BUSY');
}

export async function withWriteLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  timeoutMs = WRITE_LOCK_STALE_MS,
  staleMs?: number,
): Promise<T> {
  // 过期阈值不得短于任务超时（默认 15min / 传入的 timeoutMs），避免长任务被并发写
  const waitLimit = timeoutMs;
  const staleLimit = Math.max(staleMs ?? 0, timeoutMs, WRITE_LOCK_STALE_MS);
  const start = Date.now();
  while (true) {
    if (tryAcquire(lockPath)) break;
    if (existsSync(lockPath) && lockIsStale(lockPath, staleLimit)) {
      try { unlinkSync(lockPath); } catch { /* ignore */ }
      continue;
    }
    if (Date.now() - start > waitLimit) throw new Error('等待项目写锁超时');
    await new Promise(r => setTimeout(r, 50));
  }
  try {
    return await fn();
  } finally {
    try { unlinkSync(lockPath); } catch { /* ignore */ }
  }
}

export function projectWriteLockPath(root: string): string {
  return `${root}/.steamer/.agent-write.lock`;
}
