<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NProgress } from 'naive-ui';
import { apiPost } from '@/api/client';
import { reloadSummary } from '@/stores/workspace';
import IntentButton from '@/components/IntentButton.vue';
import LogStream from './LogStream.vue';
import { message } from '@/ui';

const props = defineProps<{ task: any; percent?: number; logs?: string[]; compact?: boolean }>();
const router = useRouter();

const intentLabels: Record<string, string> = {
  'replay-entity': '重放实体', 'gen-impl': '生成实现', 'gen-pseudo': '生成伪代码',
  'revise-detail': '修订 detail', 'resolve-tension': '解决规格张力', chat: '对话',
  'lint-semantic': '语义检查', 'gen-preview': '生成预览草稿', 'lint-fix': '修复 lint',
};

const statusLabel = computed(() => ({ running: '运行中', done: '已完成', failed: '失败' } as Record<string, string>)[props.task.status] ?? props.task.status);
const statusClass = computed(() => props.task.status === 'done' ? 'g' : props.task.status === 'failed' ? 'r' : 'b');
const isNewSession = computed(() => props.task.isNewSession ?? (props.task.intent !== 'chat'));
const percentValue = computed(() => {
  if (props.percent !== undefined && props.percent !== null) return props.percent;
  if (props.task.status === 'done') return 100;
  if (props.task.status === 'failed') return 100;
  return 0;
});
const elapsed = computed(() => props.task.duration_ms ? `${(props.task.duration_ms / 1000).toFixed(2)}s` : '—');

async function rerun() {
  try {
    const body: any = { entity: props.task.entity_name, stack: 'python' };
    const r = await apiPost(`/api/intent/${props.task.intent}`, body);
    message.success(`已重新发起任务 ${String(r.taskId).slice(0, 8)}`);
    reloadSummary();
    router.push('/tasks');
  } catch (e: any) {
    message.error(e?.message ?? '重跑失败');
  }
}
function resetChat() {
  message.info('默认每次任务都会新开会话（状态在文件不在对话）；无需消耗 token，下次任务将自动使用新会话。');
}
</script>

<template>
  <div class="card card-pad task-card">
    <div class="tc-head">
      <div class="row wrap" style="gap: 8px">
        <b class="intent-title">{{ intentLabels[task.intent] ?? task.intent }}</b>
        <span class="mono muted">{{ task.intent }}</span>
        <span v-if="task.entity_name" class="chip b">实体 {{ task.entity_name }}</span>
        <span class="chip" :class="statusClass">{{ statusLabel }}</span>
        <span class="chip" :class="isNewSession ? 'b' : 'v'" title="任务意图默认新开会话；chat 才显式 --resume">
          {{ isNewSession ? '新会话（一次性）' : '续聊会话' }}
        </span>
        <span v-if="task.agent_session_id" class="mono muted" :title="task.agent_session_id">session {{ String(task.agent_session_id).slice(0, 12) }}…</span>
      </div>
      <div class="row">
        <NButton v-if="task.status !== 'running'" size="tiny" secondary @click="rerun">重跑</NButton>
        <NButton size="tiny" secondary @click="resetChat">重置对话</NButton>
        <IntentButton
          v-if="task.entity_name"
          intent="revise-detail"
          :entity="task.entity_name"
          :detail="`${String(task.entity_name).toLowerCase()}-ui`"
          label="让 AI 修订"
          size="tiny"
          type="info"
        />
      </div>
    </div>

    <div class="tc-progress">
      <NProgress
        type="line"
        :percentage="percentValue"
        :status="task.status === 'failed' ? 'error' : (task.status === 'done' ? 'success' : 'default')"
        :show-indicator="false"
        :height="7"
        border-radius="4px"
      />
      <span class="mono pct">{{ percentValue }}%</span>
    </div>

    <div class="tc-grid">
      <div class="tc-block">
        <div class="tc-label">上下文包 files_included（{{ (task.files_included ?? []).length }}）</div>
        <div class="row wrap" style="gap: 5px">
          <span v-for="f in task.files_included ?? []" :key="f" class="chip mono">{{ f }}</span>
          <span v-if="!(task.files_included ?? []).length" class="muted">—</span>
        </div>
      </div>
      <div class="tc-block metrics">
        <div>
          <div class="tc-label">估算 tokens</div>
          <div class="metric">{{ task.estimated_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">输入</div>
          <div class="metric">{{ task.input_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">输出</div>
          <div class="metric">{{ task.output_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">缓存读</div>
          <div class="metric">{{ task.cache_read_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">耗时</div>
          <div class="metric">{{ elapsed }}</div>
        </div>
      </div>
    </div>

    <div v-if="!compact" class="tc-logs">
      <div class="tc-label">实时日志（SSE）</div>
      <LogStream :lines="logs ?? task.logs ?? []" :running="task.status === 'running'" :height="240" />
    </div>
  </div>
</template>

<style scoped>
.tc-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
.intent-title { font-size: 14px; }
.tc-progress { display: flex; align-items: center; gap: 10px; margin: 12px 0; }
.tc-progress > :first-child { flex: 1; }
.pct { font-size: 11px; color: var(--t2); width: 34px; text-align: right; }
.tc-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; }
.tc-label { font-size: 10.5px; color: var(--t3); margin-bottom: 4px; }
.metrics { display: flex; gap: 13px; }
.metric { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tc-logs { margin-top: 12px; }
@media (max-width: 1180px) {
  .tc-grid { grid-template-columns: 1fr; }
}
</style>
