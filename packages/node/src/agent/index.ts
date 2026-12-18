import { registerAdapter, getAdapter, hasAdapter } from './adapter.js';
import { ZcodeAdapter } from './zcode.js';
import { MockAdapter } from './mock.js';
import { readProjectConfig } from '../projectConfig.js';

let inited = false;

export function ensureDefaultAdapters(): void {
  if (inited) return;
  inited = true;
  if (!hasAdapter('zcode')) {
    const cfg = readProjectConfigSafe();
    registerAdapter(new ZcodeAdapter({
      bin: cfg?.bin ?? 'zcode',
      mode: cfg?.mode ?? 'yolo',
      outputFormat: cfg?.outputFormat ?? 'stream-json',
      timeoutMs: cfg?.timeoutMs ?? 600000,
      packetAsFile: cfg?.packetAsFile ?? true,
    }));
  }
  if (!hasAdapter('mock')) registerAdapter(new MockAdapter());
}

let cachedCfg: any;
function readProjectConfigSafe() {
  if (cachedCfg) return cachedCfg;
  try { cachedCfg = readProjectConfig(process.cwd()).cli; } catch { cachedCfg = undefined; }
  return cachedCfg;
}

export * from './types.js';
export * from './adapter.js';
export { ZcodeAdapter, parseSessionId } from './zcode.js';
export { MockAdapter } from './mock.js';
export { buildPacket, constraintsFor, outputFor, validatePacket } from './packet.js';
export { STABLE_SYSTEM_HEAD } from './cacheHead.js';
export { startIntent, runIntent, shouldResume } from './runner.js';
export { writeback, ensureSpecHashStamp } from './writeback.js';
export * from './sessions.js';
export { getAdapter, registerAdapter, hasAdapter };
