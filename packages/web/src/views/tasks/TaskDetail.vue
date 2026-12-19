<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import { onSse } from '@/api/events';
import { isResumedTask } from '@/utils/tasks';
import TaskCard from './TaskCard.vue';
import EmptyState from '@/components/EmptyState.vue';

const route = useRoute();
const router = useRouter();
const task = ref<any | null>(null);
const logs = ref<string[]>([]);
const percent = ref(0);
const error = ref('');
const resumed = computed(() => isResumedTask(task.value, logs.value));
let unsubs: (() => void)[] = [];

async function load() {
  const id = String(route.params.id);
  try {
    const t = await apiGet(`/api/tasks/${id}`);
    task.value = t;
    logs.value = t.logs ?? [];
    percent.value = t.status === 'running' ? percent.value : 100;
  } catch (e: any) {
    error.value = e?.message ?? '任务不存在';
  }
}

watch(() => route.params.id, () => { percent.value = 0; task.value = null; error.value = ''; load(); });

onMounted(() => {
  load();
  unsubs.push(onSse('task.log', (d: any) => {
    if (task.value && d.taskId === task.value.id) logs.value = [...logs.value, d.line];
  }));
  unsubs.push(onSse('task.progress', (d: any) => {
    if (task.value && d.taskId === task.value.id) percent.value = d.percent;
  }));
  unsubs.push(onSse('task.done', (d: any) => {
    if (task.value && d.taskId === task.value.id) {
      percent.value = 100;
      task.value = { ...task.value, status: d.status ?? (d.cancelled ? 'cancelled' : (d.ok ? 'done' : 'failed')) };
    }
  }));
});
function onTaskCancelled() {
  if (task.value) task.value = { ...task.value, status: 'cancelled' };
  percent.value = 100;
}
onUnmounted(() => { unsubs.forEach(u => u()); });
</script>

<template>
  <div>
    <div class="page-head">
      <h1>任务详情</h1>
      <p class="mono">{{ route.params.id }}</p>
      <div class="spacer"></div>
      <button class="back-btn" @click="router.push('/tasks')">← 返回任务列表</button>
    </div>
    <EmptyState v-if="error" :title="error" description="任务可能已被清理或 id 不正确" />
    <template v-else-if="task">
      <TaskCard :task="task" :percent="percent" :logs="logs" @cancelled="onTaskCancelled" />
      <div class="card card-pad" style="margin-top: 14px">
        <div class="card-title"><b>上下文包与回写记录</b></div>
        <table class="data-table">
          <tbody>
            <tr><th style="width: 160px">任务 ID</th><td class="mono">{{ task.id }}</td></tr>
            <tr><th>意图 / 实体</th><td>{{ task.intent }} · {{ task.entity_name ?? '—' }}</td></tr>
            <tr><th>状态</th><td>{{ task.status === 'cancelled' ? '已取消' : task.status === 'interrupted' ? '已中断' : task.status === 'done' ? '已完成' : task.status === 'failed' ? '失败' : '运行中' }}</td></tr>
            <tr><th>会话 ID</th><td class="mono">{{ task.agent_session_id ?? '（未返回）' }}</td></tr>
            <tr><th>会话类型</th><td>{{ resumed ? '续聊会话（--resume）' : '新会话（一次性）' }}</td></tr>
            <tr><th>预算级别</th><td>{{ task.budget_level ?? '—' }}</td></tr>
            <tr><th>files_included</th><td>
              <span v-for="f in task.files_included ?? []" :key="f" class="chip mono" style="margin: 2px">{{ f }}</span>
            </td></tr>
            <tr><th>耗时</th><td>{{ task.duration_ms ? (task.duration_ms / 1000).toFixed(2) + 's' : '—' }}</td></tr>
            <tr><th>开始时间</th><td>{{ task.created_at }}</td></tr>
          </tbody>
        </table>
      </div>
    </template>
    <div v-else class="empty-note">加载任务…</div>
  </div>
</template>

<style scoped>
.back-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
</style>
