import { reactive } from 'vue';
import { apiGet } from '@/api/client';

export interface CliHealth {
  loaded: boolean;
  loading: boolean;
  adapter: string;
  bin: string;
  available: boolean;
  resolved: string;
  message: string;
}

export const appSettings = reactive({
  loaded: false,
  adapter: '',
  projectRoot: '',
  health: {
    loaded: false,
    loading: false,
    adapter: '',
    bin: '',
    available: false,
    resolved: '',
    message: '',
  } as CliHealth,
});

export async function loadAppSettings(): Promise<void> {
  try {
    const r: any = await apiGet('/api/settings');
    appSettings.adapter = r?.config?.cli?.adapter ?? '';
    appSettings.projectRoot = r?.projectRoot ?? '';
    appSettings.loaded = true;
  } catch {
    appSettings.loaded = false;
  }
}

export function setAppAdapter(adapter: string): void {
  appSettings.adapter = adapter;
  appSettings.loaded = true;
}

/** 查询当前已保存 CLI 配置的连通性（/api/cli/health） */
export async function loadCliHealth(): Promise<CliHealth> {
  appSettings.health.loading = true;
  try {
    const r: any = await apiGet('/api/cli/health');
    appSettings.health.adapter = r?.adapter ?? appSettings.health.adapter;
    appSettings.health.bin = r?.bin ?? '';
    appSettings.health.available = !!r?.available;
    appSettings.health.resolved = r?.resolved ?? '';
    appSettings.health.message = r?.message ?? '';
    appSettings.health.loaded = true;
  } catch (e: any) {
    appSettings.health.available = false;
    appSettings.health.resolved = '';
    appSettings.health.message = e?.message ?? '无法获取 CLI 健康状态';
    appSettings.health.loaded = true;
  } finally {
    appSettings.health.loading = false;
  }
  return appSettings.health;
}
