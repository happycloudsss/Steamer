import { registerAdapter, getAdapter, hasAdapter } from './adapter.js';
import { ZcodeAdapter } from './zcode.js';
import { MockAdapter } from './mock.js';

/** 注册默认适配器：不读取模块初始化时的 cwd 配置；zcode 每次 invoke 按当前工作区配置构造参数（E1） */
export function ensureDefaultAdapters(): void {
  if (!hasAdapter('zcode')) registerAdapter(new ZcodeAdapter());
  if (!hasAdapter('mock')) registerAdapter(new MockAdapter());
}

export * from './types.js';
export * from './adapter.js';
export {
  ZcodeAdapter, parseSessionId, buildZcodeArgs, resolveZcodeConfig, snapshotGitChanges, diffGitSnapshots,
  resolveCliBinary, parseWindowsShim, checkCliHealth,
  snapshotFsChanges, diffFsSnapshots, mergeChangedFiles, FS_WATCH_DIRS,
} from './zcode.js';
export { MockAdapter } from './mock.js';
export { buildPacket, constraintsFor, outputFor, validatePacket } from './packet.js';
export { STABLE_SYSTEM_HEAD } from './cacheHead.js';
export { startIntent, runIntent, shouldResume, cancelTask } from './runner.js';
export { writeback, ensureSpecHashStamp } from './writeback.js';
export * from './sessions.js';
export { getAdapter, registerAdapter, hasAdapter };
