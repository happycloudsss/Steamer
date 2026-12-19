import { reactive } from 'vue';
import { apiGet } from '@/api/client';

export const detailIndex = reactive({
  loaded: false,
  loading: false,
  details: [] as any[],
});

export async function loadDetailIndex(force = false): Promise<void> {
  if (detailIndex.loading) return;
  if (detailIndex.loaded && !force) return;
  detailIndex.loading = true;
  try {
    const r: any = await apiGet('/api/details');
    detailIndex.details = r?.details ?? [];
    detailIndex.loaded = true;
  } catch {
    /* 详情索引不可用时优雅降级为推导名 */
  } finally {
    detailIndex.loading = false;
  }
}

export function detailsForEntity(entity: string, kind?: string): any[] {
  const name = String(entity ?? '');
  if (!name) return [];
  return detailIndex.details.filter((d: any) =>
    Array.isArray(d?.bindsTo) && d.bindsTo.includes(name) && (!kind || d.kind === kind));
}

export function uiDetailNameFor(entity: string): string | undefined {
  return detailsForEntity(entity, 'ui')[0]?.name;
}

export function uniqueDetailName(base: string): string {
  const wanted = String(base ?? '').toLowerCase();
  const names = new Set<string>();
  for (const d of detailIndex.details) {
    if (d?.name) names.add(String(d.name).toLowerCase());
    if (d?.path) {
      const leaf = String(d.path).split('/').pop() ?? '';
      names.add(leaf.replace(/\.detail\.md$/i, '').toLowerCase());
    }
  }
  if (!names.has(wanted)) return base;
  let i = 2;
  while (names.has(`${wanted}-${i}`)) i++;
  return `${base}-${i}`;
}

/** 现有绑定 UI detail 名优先；查不到则推导不冲突的新名字 */
export function resolveUiDetailName(entity: string): string {
  const name = String(entity ?? '');
  const existing = uiDetailNameFor(name);
  if (existing) return existing;
  return uniqueDetailName(`${name.toLowerCase()}-ui`);
}

/** 新增 detail 时自动取不重名的名字 */
export function nextNewDetailName(entity: string): string {
  return uniqueDetailName(`${String(entity ?? '').toLowerCase()}-new`);
}
