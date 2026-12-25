import { createRouter, createWebHistory, type RouteLocationNormalized, type RouteRecordRaw } from 'vue-router';
import AppShell from '@/layouts/AppShell.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: AppShell,
    children: [
      { path: '', redirect: '/progress' },
      { path: 'progress', name: 'progress', component: () => import('@/views/ProgressView.vue'), meta: { title: '进度看板' } },
      { path: 'lint', name: 'lint', component: () => import('@/views/LintView.vue'), meta: { title: '规格检查' } },
      { path: 'tasks', name: 'tasks', component: () => import('@/views/tasks/TasksView.vue'), meta: { title: 'AI 任务' } },
      { path: 'task/:id', name: 'task-detail', component: () => import('@/views/tasks/TaskDetail.vue'), meta: { title: '任务详情' } },
      { path: 'entities', name: 'entities', component: () => import('@/views/EntitiesView.vue'), meta: { title: '实体' } },
      { path: 'entity/:name', name: 'entity-detail', component: () => import('@/views/EntityDetail.vue'), meta: { title: '实体详情' } },
      { path: 'state-machine/:name', name: 'state-machine', component: () => import('@/views/StateMachineEditor.vue'), meta: { title: '状态机编辑器' } },
      { path: 'details', name: 'details', component: () => import('@/views/details/DetailList.vue'), meta: { title: '设计细节' } },
      { path: 'detail/:path', name: 'detail-view', component: () => import('@/views/details/DetailView.vue'), meta: { title: '设计细节' } },
      { path: 'architecture', name: 'architecture', component: () => import('@/views/ArchitectureView.vue'), meta: { title: '架构设计' } },
      { path: 'schema', name: 'schema', component: () => import('@/views/SchemaView.vue'), meta: { title: '数据模型' } },
      { path: 'adr/:id', name: 'adr', component: () => import('@/views/AdrView.vue'), meta: { title: '架构决策记录' } },
      { path: 'sandbox', name: 'sandbox', component: () => import('@/views/sandbox/SandboxView.vue'), meta: { title: '设计预览' } },
      { path: 'settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { title: '设置' } },
      { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('@/views/NotFoundView.vue'), meta: { title: '页面不存在' } },
    ],
  },
];

function titleFor(to: RouteLocationNormalized): string {
  const name = String(to.name ?? '');
  if (name === 'entity-detail') return `实体 ${to.params.name ?? ''}`.trim();
  if (name === 'state-machine') return `状态机 · ${to.params.name ?? ''}`.trim();
  if (name === 'detail-view') return `设计细节 · ${String(to.params.path ?? '').split('/').pop() ?? ''}`.trim();
  if (name === 'adr') return `ADR · ${to.params.id ?? ''}`.trim();
  if (name === 'task-detail') return `任务 · ${String(to.params.id ?? '').slice(0, 8)}`.trim();
  const metaTitle = typeof to.meta?.title === 'string' ? to.meta.title : '';
  return metaTitle || '开发工作台';
}

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

router.afterEach(to => {
  document.title = `${titleFor(to)} · Steamer（蒸笼）`;
});
