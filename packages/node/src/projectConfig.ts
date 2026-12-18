import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface ProjectConfig {
  stack?: { backend?: string; frontend?: string; componentLib?: string; scaffold?: string };
  theme?: 'light' | 'dark';
  cli?: {
    bin?: string;
    mode?: 'plan' | 'build' | 'edit' | 'yolo' | 'guarded';
    outputFormat?: 'text' | 'json' | 'stream-json';
    packetAsFile?: boolean;
    timeoutMs?: number;
    argsTemplate?: string;
    resumeFlag?: string;
    sessionIdPath?: string;
    adapter?: 'zcode' | 'mock';
  };
  [key: string]: any;
}

export function configPath(root: string): string {
  return `${root}/.steamer/config.json`;
}

export function readProjectConfig(root: string): ProjectConfig {
  const p = configPath(root);
  if (!existsSync(p)) return defaultConfig();
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    return { ...defaultConfig(), ...raw, stack: { ...defaultConfig().stack, ...(raw.stack ?? {}) }, cli: { ...defaultConfig().cli, ...(raw.cli ?? {}) } };
  } catch {
    return defaultConfig();
  }
}

export function defaultConfig(): ProjectConfig {
  return {
    stack: { backend: 'python', frontend: 'vue3', componentLib: 'naive-ui', scaffold: '' },
    theme: 'light',
    cli: {
      bin: 'zcode',
      mode: 'yolo',
      outputFormat: 'stream-json',
      packetAsFile: true,
      timeoutMs: 600000,
      argsTemplate: '--prompt {prompt} --cwd {cwd} --mode {mode} --output-format {outputFormat} --no-color [--resume {sessionId}]',
      resumeFlag: '--resume',
      sessionIdPath: 'sessionId',
      adapter: 'zcode',
    },
  };
}

export function writeProjectConfig(root: string, patch: ProjectConfig): ProjectConfig {
  const merged = {
    ...readProjectConfig(root),
    ...patch,
    stack: { ...readProjectConfig(root).stack, ...(patch.stack ?? {}) },
    cli: { ...readProjectConfig(root).cli, ...(patch.cli ?? {}) },
  };
  const dir = `${root}/.steamer`;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const p = configPath(root);
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  renameSync(tmp, p);
  return merged;
}
