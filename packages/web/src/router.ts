import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppShell from '@/layouts/AppShell.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: AppShell,
    children: [
      { path: '', redirect: '/progress' },
      { path: 'progress', name: 'progress', component: () => import('@/views/ProgressView.vue') },
      { path: 'lint', name: 'lint', component: () => import('@/views/LintView.vue') },
      { path: 'tasks', name: 'tasks', component: () => import('@/views/tasks/TasksView.vue') },
      { path: 'task/:id', name: 'task-detail', component: () => import('@/views/tasks/TaskDetail.vue') },
      { path: 'entities', name: 'entities', component: () => import('@/views/EntitiesView.vue') },
      { path: 'entity/:name', name: 'entity-detail', component: () => import('@/views/EntityDetail.vue') },
      { path: 'state-machine/:name', name: 'state-machine', component: () => import('@/views/StateMachineEditor.vue') },
      { path: 'details', name: 'details', component: () => import('@/views/details/DetailList.vue') },
      { path: 'detail/:path', name: 'detail-view', component: () => import('@/views/details/DetailView.vue') },
      { path: 'architecture', name: 'architecture', component: () => import('@/views/ArchitectureView.vue') },
      { path: 'adr/:id', name: 'adr', component: () => import('@/views/AdrView.vue') },
      { path: 'sandbox', name: 'sandbox', component: () => import('@/views/sandbox/SandboxView.vue') },
      { path: 'settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/progress' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});
