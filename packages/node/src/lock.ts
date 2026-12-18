import { closeSync, openSync, unlinkSync, writeSync, existsSync, statSync } from 'node:fs';

/**
 * 本地 advisory 单飞锁（仅本机有效；跨人协调靠 git，§19.5）。
 * - withRefreshLock: 拿不到锁直接跳过（已有 refresh 在跑）
 * - withWriteLock: 排队等待（写类意图串行）
 */
export function withRefreshLock(lockPath: string, fn: () => Promise<void> | void): Promise<boolean> {
  return new Promise(resolve => {
    let fd: number;
    try {
      fd = openSync(lockPath, 'wx');
    } catch {
      resolve(false);
      return;
    }
    try {
      writeSync(fd, String(process.pid));
    } catch { /* ignore */ }
    closeSync(fd);
    Promise.resolve()
      .then(fn)
      .catch(() => { /* lock holder errors are surfaced by caller separately */ })
      .finally(() => {
        try { unlinkSync(lockPath); } catch { /* ignore */ }
        resolve(true);
      });
  });
}

export function withRefreshLockStrict(lockPath: string, fn: () => Promise<void> | void): Promise<void> {
  return new Promise((resolve, reject) => {
    (async () => {
      const ok = await withRefreshLock(lockPath, fn);
      if (!ok) reject(new Error('LOCK_BUSY'));
    })().then(() => resolve(), reject);
  });
}

export async function withWriteLock<T>(lockPath: string, fn: () => Promise<T>, timeoutMs = 120000): Promise<T> {
  const start = Date.now();
  while (true) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch {
      if (existsSync(lockPath)) {
        try {
          const age = Date.now() - statSync(lockPath).mtimeMs;
          if (age > timeoutMs) {
            try { unlinkSync(lockPath); } catch { /* ignore */ }
            continue;
          }
        } catch { /* ignore */ }
      }
      if (Date.now() - start > timeoutMs) throw new Error('等待项目写锁超时');
      await new Promise(r => setTimeout(r, 50));
    }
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
