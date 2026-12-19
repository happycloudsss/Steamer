<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import { onSse } from '@/api/events';
import { workspace, reloadSummary, formatRelativeTime } from '@/stores/workspace';
import TaskCard from './TaskCard.vue';
import EmptyState from '@/components/EmptyState.vue';

const router = useRouter();
const tasks = ref<any[]>([]);
const current = ref<any | null>(null);
const logs = ref<string[]>([]);
const percent = ref<number>(0);
const loaded = ref(false);
let unsubs: (() => void)[] = [];

const intentLabels: Record<string, string> = {
  'replay-entity': '重放实体', 'gen-impl': '生成实现', 'gen-pseudo': '生成伪代码',
  'revise-detail': '修订 detail', 'resolve-tension': '解决规格张力', 'gen-preview': '生成预览草稿',
  'lint-fix': '修复 lint', 'lint-semantic': '语义检查', chat: '对话',
};
const statusLabels: Record<string, string> = {
  running: '运行中', done: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断',
};
function statusChipClass(s: string): string {
  if (s === 'done') return 'g';
  if (s === 'failed') return 'r';
  if (s === 'cancelled' || s === 'interrupted') return 'y';
  return 'b';
}

function onTaskCancelled(id: string) {
  if (current.value?.id === id) {
    current.value = { ...current.value, status: 'cancelled' };
    percent.value = 100;
  }
  const row = tasks.value.find(t => t.id === id);
  if (row) row.status = 'cancelled';
}

async function refreshTasks(preserve = true) {
  try {
    const data = await apiGet('/api/tasks');
    tasks.value = data.tasks ?? [];
    const running = data.current ?? tasks.value.find(t => t.status === 'running');
    if (running) {
      if (!current.value || current.value.id !== running.id) {
        current.value = running;
        logs.value = [];
        percent.value = 0;
        await loadLogs(running.id);
      } else {
        current.value = { ...current.value, ...running };
      }
    } else if (!preserve || !current.value) {
      const latest = tasks.value[0] ?? null;
      current.value = latest;
      if (latest) await loadLogs(latest.id);
    } else {
      // 当前任务完成：用列表最新记录覆盖
      const updated = tasks.value.find(t => t.id === current.value.id);
      if (updated) current.value = { ...current.value, ...updated };
    }
  } catch { /* ignore */ } finally {
    loaded.value = true;
  }
}

async function loadLogs(id: string) {
  try {
    const detail = await apiGet(`/api/tasks/${id}`);
    logs.value = detail.logs ?? [];
    if (detail.status !== 'running') percent.value = 100;
  } catch { /* ignore */ }
}

function selectTask(t: any) {
  current.value = t;
  percent.value = t.status === 'running' ? 0 : 100;
  loadLogs(t.id);
}

watch(() => workspace.dirtyVersion, () => refreshTasks(false));

onMounted(() => {
  refreshTasks(false);
  unsubs.push(onSse('task.log', (d: any) => {
    if (current.value && d.taskId === current.value.id) {
      logs.value = [...logs.value, d.line];
    } else if (!current.value) {
      refreshTasks(false);
    }
  }));
  unsubs.push(onSse('task.progress', (d: any) => {
    if (current.value && d.taskId === current.value.id) percent.value = d.percent;
  }));
  unsubs.push(onSse('task.done', (d: any) => {
    if (current.value && d.taskId === current.value.id) {
      percent.value = 100;
      if (current.value.status === 'running') current.value.status = d.status ?? (d.cancelled ? 'cancelled' : (d.ok ? 'done' : 'failed'));
    }
    refreshTasks(true);
    reloadSummary();
  }));
});
onUnmounted(() => { unsubs.forEach(u => u()); });
</script>

<template>
  <div>
    <div class="page-head">
      <h1>AI 任务</h1>
      <p>每次任务一份上下文包；实时日志走 SSE；任务结束后 CLI 只回写源码 @specHash，索引由 refresh 重建</p>
    </div>

    <div v-if="current" class="current-wrap">
      <div class="section-title">
        <b>{{ current.status === 'running' ? '当前任务' : '最近任务' }}</b>
        <span class="muted">日志实时流 · 完成后页面自动刷新</span>
      </div>
      <TaskCard :task="current" :percent="percent" :logs="logs" @cancelled="onTaskCancelled" />
    </div>
    <EmptyState v-else-if="loaded" title="暂无 AI 任务" description="从进度看板、规格检查或实体页发起重放/修订任务" />

    <div class="section-title" style="margin-top: 18px">
      <b>历史任务</b>
      <span class="muted">{{ tasks.length }} 条</span>
    </div>
    <div class="card">
      <EmptyState v-if="!tasks.length" title="还没有任务记录" description="sessions.db 记录每次调用：files_included / token / 会话" />
      <table v-else class="data-table">
        <thead>
          <tr><th>时间</th><th>意图</th><th>实体</th><th>状态</th><th>估算输入 / 估算输出 tokens</th><th>耗时</th><th>会话</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="t in tasks" :key="t.id" class="clickable" :class="{ selected: current?.id === t.id }" @click="router.push(`/task/${t.id}`)">
            <td>{{ formatRelativeTime(t.created_at) }}<div class="muted mono">{{ t.id.slice(0, 8) }}</div></td>
            <td><span class="chip b">{{ intentLabels[t.intent] ?? t.intent }}</span></td>
            <td>{{ t.entity_name ?? '—' }}</td>
            <td>
              <span class="chip" :class="statusChipClass(t.status)">{{ statusLabels[t.status] ?? t.status }}</span>
            </td>
            <td class="mono">{{ t.input_tokens ?? '—' }} / {{ t.output_tokens ?? '—' }}</td>
            <td class="mono">{{ t.duration_ms ? (t.duration_ms / 1000).toFixed(1) + 's' : '—' }}</td>
            <td class="mono muted">{{ t.agent_session_id ? String(t.agent_session_id).slice(0, 10) + '…' : '新会话' }}</td>
            <td><button class="link-btn" @click.stop="selectTask(t)">在卡片查看</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.section-title { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; }
.section-title b { font-size: 13.5px; }
.current-wrap { margin-bottom: 8px; }
tr.selected td { background: #F4F9FF; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; padding: 0; }
</style>
