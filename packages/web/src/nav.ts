// 侧栏唯一文字来源（与《UI 落地方案》§2 逐字一致）
export interface NavItem { label: string; path: string; group: string; icon: string; badge?: 'stale' | 'lint' | 'tasks' }

export const GROUPS = ['概览', '规格资产', '设计辅助', '系统'] as const;

export const NAV: NavItem[] = [
  { label: '进度看板', path: '/progress', group: '概览', icon: 'grid' },
  { label: '规格检查', path: '/lint', group: '概览', icon: 'shield', badge: 'lint' },
  { label: 'AI 任务', path: '/tasks', group: '概览', icon: 'terminal', badge: 'tasks' },
  { label: '实体', path: '/entities', group: '规格资产', icon: 'box' },
  { label: '设计细节', path: '/details', group: '规格资产', icon: 'book' },
  { label: '架构设计', path: '/architecture', group: '规格资产', icon: 'layers' },
  { label: '数据模型', path: '/schema', group: '规格资产', icon: 'db' },
  { label: '设计预览', path: '/sandbox', group: '设计辅助', icon: 'eye' },
  { label: '设置', path: '/settings', group: '系统', icon: 'settings' },
];
