import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

export interface LayoutPoint { x: number; y: number }
export interface EdgeLayout { vertices?: LayoutPoint[]; labelOffset?: number }
export interface RelationsLayout {
  version: 1;
  scope: 'relations';
  updatedAt: string;
  nodes: Record<string, LayoutPoint>;
  edges: Record<string, EdgeLayout>;
}

export interface RelationsLayoutPatch {
  nodes?: Record<string, LayoutPoint>;
  edges?: Record<string, EdgeLayout>;
}

export interface SchemaLayout {
  version: 1;
  scope: 'schema';
  updatedAt: string;
  nodes: Record<string, LayoutPoint>;
  edges: Record<string, EdgeLayout>;
}

export type SchemaLayoutPatch = RelationsLayoutPatch;

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_KEYS = 5000;
const MAX_KEY_LEN = 256;
const MAX_VERTICES = 32;

export function relationsLayoutPath(root: string): string {
  return `${root}/.steamer/layout/relations.json`;
}

export function emptyRelationsLayout(): RelationsLayout {
  return { version: 1, scope: 'relations', updatedAt: '', nodes: {}, edges: {} };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isSafeKey(key: string): boolean {
  return !!key && key.length <= MAX_KEY_LEN && !BLOCKED_KEYS.has(key) && !key.startsWith('__');
}

function sanitizePoint(v: unknown): LayoutPoint | null {
  if (!isPlainObject(v)) return null;
  const { x, y } = v;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) return null;
  return { x, y };
}

function sanitizeEdge(v: unknown): EdgeLayout | null {
  if (!isPlainObject(v)) return null;
  const out: EdgeLayout = {};
  if (v.vertices !== undefined) {
    if (!Array.isArray(v.vertices)) return null;
    if (v.vertices.length > MAX_VERTICES) return null;
    const vertices: LayoutPoint[] = [];
    for (const item of v.vertices) {
      const pt = sanitizePoint(item);
      if (!pt) return null;
      vertices.push(pt);
    }
    out.vertices = vertices;
  }
  if (v.labelOffset !== undefined) {
    if (typeof v.labelOffset !== 'number' || !Number.isFinite(v.labelOffset) || Math.abs(v.labelOffset) > 1e4) return null;
    out.labelOffset = v.labelOffset;
  }
  if (out.vertices === undefined && out.labelOffset === undefined) return null;
  return out;
}

function sanitizeNodes(raw: unknown): Record<string, LayoutPoint> {
  const out: Record<string, LayoutPoint> = {};
  if (!isPlainObject(raw)) return out;
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_KEYS) break;
    if (!isSafeKey(key)) continue;
    const pt = sanitizePoint(value);
    if (!pt) continue;
    out[key] = pt;
    count++;
  }
  return out;
}

function sanitizeEdges(raw: unknown): Record<string, EdgeLayout> {
  const out: Record<string, EdgeLayout> = {};
  if (!isPlainObject(raw)) return out;
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_KEYS) break;
    if (!isSafeKey(key)) continue;
    const edge = sanitizeEdge(value);
    if (!edge) continue;
    out[key] = edge;
    count++;
  }
  return out;
}

function graphLayoutPath(root: string, scope: 'relations' | 'schema'): string {
  return `${root}/.steamer/layout/${scope}.json`;
}

function emptyGraphLayout(scope: 'relations' | 'schema') {
  return { version: 1 as const, scope, updatedAt: '', nodes: {}, edges: {} };
}

function readGraphLayout<T extends 'relations' | 'schema'>(root: string, scope: T) {
  const p = graphLayoutPath(root, scope);
  if (!existsSync(p)) return emptyGraphLayout(scope) as T extends 'relations' ? RelationsLayout : SchemaLayout;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    if (!isPlainObject(raw)) return emptyGraphLayout(scope) as T extends 'relations' ? RelationsLayout : SchemaLayout;
    if (raw.version !== 1 || raw.scope !== scope) return emptyGraphLayout(scope) as T extends 'relations' ? RelationsLayout : SchemaLayout;
    return {
      version: 1 as const,
      scope,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      nodes: sanitizeNodes(raw.nodes),
      edges: sanitizeEdges(raw.edges),
    } as T extends 'relations' ? RelationsLayout : SchemaLayout;
  } catch {
    return emptyGraphLayout(scope) as T extends 'relations' ? RelationsLayout : SchemaLayout;
  }
}

function writeGraphLayout<T extends 'relations' | 'schema'>(root: string, scope: T, patch: RelationsLayoutPatch) {
  const current = readGraphLayout(root, scope) as RelationsLayout | SchemaLayout;
  const merged = {
    version: 1 as const,
    scope,
    updatedAt: new Date().toISOString(),
    nodes: { ...current.nodes, ...sanitizeNodes(patch?.nodes) },
    edges: { ...current.edges, ...sanitizeEdges(patch?.edges) },
  };
  const dir = `${root}/.steamer/layout`;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const p = graphLayoutPath(root, scope);
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  renameSync(tmp, p);
  return merged as unknown as T extends 'relations' ? RelationsLayout : SchemaLayout;
}

function clearGraphLayout(root: string, scope: 'relations' | 'schema'): void {
  const p = graphLayoutPath(root, scope);
  if (existsSync(p)) rmSync(p, { force: true });
}

/** 读取布局：文件缺失、损坏或版本不匹配时返回空布局（前端将回退自动布局） */
export function readRelationsLayout(root: string): RelationsLayout {
  return readGraphLayout(root, 'relations');
}

/** 增量合并布局并原子落盘（筛选视图只提交子集，不会覆盖其他节点） */
export function writeRelationsLayout(root: string, patch: RelationsLayoutPatch): RelationsLayout {
  return writeGraphLayout(root, 'relations', patch);
}

/** 清空布局，回到自动布局 */
export function clearRelationsLayout(root: string): void {
  clearGraphLayout(root, 'relations');
}

export function schemaLayoutPath(root: string): string {
  return graphLayoutPath(root, 'schema');
}

export function readSchemaLayout(root: string): SchemaLayout {
  return readGraphLayout(root, 'schema');
}

export function writeSchemaLayout(root: string, patch: SchemaLayoutPatch): SchemaLayout {
  return writeGraphLayout(root, 'schema', patch);
}

export function clearSchemaLayout(root: string): void {
  clearGraphLayout(root, 'schema');
}
