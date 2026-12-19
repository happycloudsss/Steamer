import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export type CliMode = 'plan' | 'build' | 'edit' | 'yolo' | 'guarded';
export type CliOutputFormat = 'text' | 'json' | 'stream-json';
export type CliAdapterName = 'zcode' | 'mock';

export interface CliConfig {
  bin?: string;
  mode?: CliMode;
  outputFormat?: CliOutputFormat;
  packetAsFile?: boolean;
  timeoutMs?: number;
  argsTemplate?: string;
  resumeFlag?: string;
  sessionIdPath?: string;
  adapter?: CliAdapterName;
}

export interface StackConfig {
  backend?: string;
  frontend?: string;
  componentLib?: string;
  scaffold?: string;
}

export interface ProjectConfig {
  stack?: StackConfig;
  theme?: 'light' | 'dark';
  cli?: CliConfig;
  [key: string]: any;
}

const CLI_MODES: CliMode[] = ['plan', 'build', 'edit', 'yolo', 'guarded'];
const OUTPUT_FORMATS: CliOutputFormat[] = ['text', 'json', 'stream-json'];
const ADAPTERS: CliAdapterName[] = ['zcode', 'mock'];
const THEMES: Array<'light' | 'dark'> = ['light', 'dark'];
const STACK_KEYS: Array<keyof StackConfig> = ['backend', 'frontend', 'componentLib', 'scaffold'];
const CLI_KEYS: Array<keyof CliConfig> = [
  'bin', 'mode', 'outputFormat', 'packetAsFile', 'timeoutMs',
  'argsTemplate', 'resumeFlag', 'sessionIdPath', 'adapter',
];

function isPlainObject(v: unknown): v is Record<string, any> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export type ConfigPatchResult =
  | { ok: true; value: ProjectConfig }
  | { ok: false; error: string };

/** A4：结构化校验配置 patch（类型 / 枚举 / 未知键），拒绝垃圾数据落盘 */
export function validateProjectConfigPatch(patch: unknown): ConfigPatchResult {
  if (!isPlainObject(patch)) return { ok: false, error: '配置必须是 JSON 对象' };
  const errors: string[] = [];
  const out: ProjectConfig = {};
  for (const key of Object.keys(patch)) {
    if (patch[key] === undefined) continue;
    if (key === 'theme') {
      if (typeof patch.theme !== 'string' || !THEMES.includes(patch.theme as any)) {
        errors.push(`theme 必须是 ${THEMES.join(' | ')}`);
      } else {
        out.theme = patch.theme as 'light' | 'dark';
      }
    } else if (key === 'stack') {
      const raw = patch.stack;
      if (!isPlainObject(raw)) {
        errors.push('stack 必须是对象');
        continue;
      }
      const stack: StackConfig = {};
      for (const k of Object.keys(raw)) {
        if (raw[k] === undefined) continue;
        if (!STACK_KEYS.includes(k as keyof StackConfig)) {
          errors.push(`stack.${k} 是未知字段`);
        } else if (typeof raw[k] !== 'string') {
          errors.push(`stack.${k} 必须是字符串`);
        } else {
          (stack as any)[k] = raw[k];
        }
      }
      out.stack = stack;
    } else if (key === 'cli') {
      const raw = patch.cli;
      if (!isPlainObject(raw)) {
        errors.push('cli 必须是对象');
        continue;
      }
      const cli: CliConfig = {};
      for (const k of Object.keys(raw)) {
        const v = raw[k];
        if (v === undefined) continue;
        if (!CLI_KEYS.includes(k as keyof CliConfig)) {
          errors.push(`cli.${k} 是未知字段`);
          continue;
        }
        if (k === 'bin' || k === 'argsTemplate' || k === 'resumeFlag' || k === 'sessionIdPath') {
          if (typeof v !== 'string') errors.push(`cli.${k} 必须是字符串`);
          else if (k === 'bin' && !v.trim()) errors.push('cli.bin 不能为空');
          else (cli as any)[k] = v;
        } else if (k === 'mode') {
          if (typeof v !== 'string' || !CLI_MODES.includes(v as CliMode)) errors.push(`cli.mode 必须是 ${CLI_MODES.join(' | ')}`);
          else cli.mode = v as CliMode;
        } else if (k === 'outputFormat') {
          if (typeof v !== 'string' || !OUTPUT_FORMATS.includes(v as CliOutputFormat)) errors.push(`cli.outputFormat 必须是 ${OUTPUT_FORMATS.join(' | ')}`);
          else cli.outputFormat = v as CliOutputFormat;
        } else if (k === 'adapter') {
          if (typeof v !== 'string' || !ADAPTERS.includes(v as CliAdapterName)) errors.push(`cli.adapter 必须是 ${ADAPTERS.join(' | ')}`);
          else cli.adapter = v as CliAdapterName;
        } else if (k === 'packetAsFile') {
          if (typeof v !== 'boolean') errors.push('cli.packetAsFile 必须是布尔值');
          else cli.packetAsFile = v;
        } else if (k === 'timeoutMs') {
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) errors.push('cli.timeoutMs 必须是正数');
          else cli.timeoutMs = v;
        }
      }
      out.cli = cli;
    } else {
      errors.push(`未知配置字段: ${key}`);
    }
  }
  if (errors.length) return { ok: false, error: errors.join('; ') };
  return { ok: true, value: out };
}

export function configPath(root: string): string {
  return `${root}/.steamer/config.json`;
}

function sanitizeReadConfig(raw: any): ProjectConfig {
  const defaults = defaultConfig();
  if (!isPlainObject(raw)) return defaults;
  const out: ProjectConfig = { ...defaults, stack: { ...defaults.stack }, cli: { ...defaults.cli } };
  if (isPlainObject(raw.stack)) {
    for (const k of STACK_KEYS) {
      if (typeof raw.stack[k] === 'string') (out.stack as any)[k] = raw.stack[k];
    }
  }
  if (raw.theme === 'light' || raw.theme === 'dark') out.theme = raw.theme;
  if (isPlainObject(raw.cli)) {
    const c = raw.cli;
    if (typeof c.bin === 'string' && c.bin.trim()) out.cli!.bin = c.bin;
    if (typeof c.mode === 'string' && CLI_MODES.includes(c.mode as CliMode)) out.cli!.mode = c.mode as CliMode;
    if (typeof c.outputFormat === 'string' && OUTPUT_FORMATS.includes(c.outputFormat as CliOutputFormat)) out.cli!.outputFormat = c.outputFormat as CliOutputFormat;
    if (typeof c.packetAsFile === 'boolean') out.cli!.packetAsFile = c.packetAsFile;
    if (typeof c.timeoutMs === 'number' && Number.isFinite(c.timeoutMs) && c.timeoutMs > 0) out.cli!.timeoutMs = c.timeoutMs;
    if (typeof c.argsTemplate === 'string') out.cli!.argsTemplate = c.argsTemplate;
    if (typeof c.resumeFlag === 'string') out.cli!.resumeFlag = c.resumeFlag;
    if (typeof c.sessionIdPath === 'string') out.cli!.sessionIdPath = c.sessionIdPath;
    // adapter 保留任意非空字符串，未注册时由 runner 显式报错而不是静默回退
    if (typeof c.adapter === 'string' && c.adapter.trim()) (out.cli as any).adapter = c.adapter.trim();
  }
  return out;
}

export function readProjectConfig(root: string): ProjectConfig {
  const p = configPath(root);
  const defaults = defaultConfig();
  if (!existsSync(p)) return defaults;
  try {
    return sanitizeReadConfig(JSON.parse(readFileSync(p, 'utf8')));
  } catch {
    return defaults;
  }
}

export function defaultConfig(): ProjectConfig {
  return {
    stack: { backend: 'python', frontend: 'vue3', componentLib: 'naive-ui', scaffold: '' },
    theme: 'light',
    cli: {
      bin: 'zcode',
      mode: 'plan',
      outputFormat: 'stream-json',
      packetAsFile: true,
      timeoutMs: 600000,
      argsTemplate: '--prompt {prompt} --cwd {cwd} --mode {mode} --output-format {outputFormat} --no-color [--resume {sessionId}]',
      resumeFlag: '--resume',
      sessionIdPath: 'sessionId',
      adapter: 'mock',
    },
  };
}

export function writeProjectConfig(root: string, patch: ProjectConfig): ProjectConfig {
  const validated = validateProjectConfigPatch(patch);
  if (!validated.ok) throw new Error(validated.error);
  const validPatch = validated.value;
  const current = readProjectConfig(root);
  const merged = {
    ...current,
    ...validPatch,
    stack: { ...current.stack, ...(validPatch.stack ?? {}) },
    cli: { ...current.cli, ...(validPatch.cli ?? {}) },
  };
  const dir = `${root}/.steamer`;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const p = configPath(root);
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  renameSync(tmp, p);
  return merged;
}
