import { hc } from 'hono/client';
import type { AppType } from '../../../../apps/server/src/app';

// Hono hc 类型客户端（复用后端路由类型；运行时走 fetch /api/*）
export const typedClient = hc<AppType>('/');

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const r = await fetch(path, { headers: { accept: 'application/json' } });
  return handle<T>(r, path);
}

export async function apiPost<T = any>(path: string, body: any = {}): Promise<T> {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handle<T>(r, path);
}

export async function apiPut<T = any>(path: string, body: any = {}): Promise<T> {
  const r = await fetch(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handle<T>(r, path);
}

export async function apiDelete<T = any>(path: string): Promise<T> {
  const r = await fetch(path, { method: 'DELETE' });
  return handle<T>(r, path);
}

async function handle<T>(r: Response, path: string): Promise<T> {
  const text = await r.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!r.ok) throw new ApiError(r.status, data?.error ?? `${r.status} ${r.statusText} (${path})`);
  return data as T;
}
