import type { ContextPacket, CliResult, InvokeOpts } from './types.js';

export interface AgentCliAdapter {
  readonly name: string;
  invoke(packet: ContextPacket, opts: InvokeOpts): Promise<CliResult>;
}

const registry = new Map<string, AgentCliAdapter>();

export function registerAdapter(a: AgentCliAdapter): void {
  registry.set(a.name, a);
}

export function getAdapter(name: string): AgentCliAdapter {
  const a = registry.get(name);
  if (!a) throw new Error(`未注册适配器: ${name}`);
  return a;
}

export function hasAdapter(name: string): boolean {
  return registry.has(name);
}
