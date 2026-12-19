<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NProgress } from 'naive-ui';
import { apiPost } from '@/api/client';
import { reloadSummary } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import { isWriteIntent } from '@/utils/intents';
import { isResumedTask } from '@/utils/tasks';
import IntentButton from '@/components/IntentButton.vue';
import LogStream from './LogStream.vue';
import { confirmDialog, message } from '@/ui';

const props = defineProps<{ task: any; percent?: number; logs?: string[]; compact?: boolean }>();
const emit = defineEmits<{ (e: 'cancelled', taskId: string): void }>();
const router = useRouter();
const cancelling = ref(false);

const intentLabels: Record<string, string> = {
  'replay-entity': '重放实体', 'gen-impl': '生成实现', 'gen-pseudo': '生成伪代码',
  'revise-detail': '修订 detail', 'resolve-tension': '解决规格张力', chat: '对话',
  'lint-semantic': '语义检查', 'gen-preview': '生成预览草稿', 'lint-fix': '修复 lint',
};

const statusLabel = computed(() => ({
  running: '运行中', done: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断',
} as Record<string, string>)[props.task.status] ?? props.task.status);
const statusClass = computed(() => {
  if (props.task.status === 'done') return 'g';
  if (props.task.status === 'failed') return 'r';
  if (props.task.status === 'cancelled' || props.task.status === 'interrupted') return 'y';
  return 'b';
});
const resumed = computed(() => isResumedTask(props.task, props.logs));
const percentValue = computed(() => {
  if (props.percent !== undefined && props.percent !== null) return props.percent;
  if (['done', 'failed', 'cancelled', 'interrupted'].includes(props.task.status)) return 100;
  return 0;
});
const elapsed = computed(() => props.task.duration_ms ? `${(props.task.duration_ms / 1000).toFixed(2)}s` : '—');

const params = computed<Record<string, any> | null>(() => {
  const t = props.task ?? {};
  const raw = t.params ?? t.target ?? t.target_json ?? t.params_json;
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
  }
  return typeof raw === 'object' ? raw : null;
});

function taskParam(key: string, fallbackKey?: string): any {
  const p = params.value ?? {};
  if (p[key] !== undefined && p[key] !== null && p[key] !== '') return p[key];
  const t = props.task as Record<string, any>;
  if (t[key] !== undefined && t[key] !== null && t[key] !== '') return t[key];
  if (fallbackKey && t[fallbackKey] !== undefined && t[fallbackKey] !== null && t[fallbackKey] !== '') return t[fallbackKey];
  return undefined;
}

const taskEntity = computed(() => taskParam('entity') ?? props.task.entity_name ?? undefined);
const taskDetail = computed(() => taskParam('detail'));
const taskPath = computed(() => taskParam('path'));
const taskStack = computed(() => taskParam('stack'));
const taskEffectWish = computed(() => taskParam('effectWish', 'effect_wish'));
const reviseDetailName = computed(() => taskDetail.value || resolveUiDetailName(taskEntity.value ?? ''));

onMounted(() => { void loadDetailIndex(); });

const paramChips = computed<string[]>(() => {
  const out: string[] = [];
  if (taskDetail.value) out.push(`detail ${taskDetail.value}`);
  if (taskPath.value) out.push(`path ${taskPath.value}`);
  if (taskStack.value) out.push(`stack ${taskStack.value}`);
  if (taskEffectWish.value) out.push(`说明：${taskEffectWish.value}`);
  return out;
});

const rerunBlockedReason = computed(() => {
  if (props.task.intent === 'revise-detail' && !taskDetail.value) {
    return '原任务未记录 detail 参数，无法原样重跑；请从对应 detail 页面重新发起';
  }
  if (props.task.intent === 'gen-preview' && !taskPath.value) {
    return '原任务未记录 path 参数，无法原样重跑；请从设计预览页面重新发起';
  }
  return '';
});

function inferStack(): string {
  if (taskStack.value) return taskStack.value;
  for (const line of props.task.logs ?? []) {
    const m = String(line).match(/栈=([^\s]+)/);
    if (m && m[1] && m[1] !== '-') return m[1];
  }
  return 'python';
}

async function rerun() {
  if (rerunBlockedReason.value) {
    message.warning(rerunBlockedReason.value);
    return;
  }
  if (isWriteIntent(props.task.intent)) {
    const ok = await confirmDialog({
      title: '确认重跑任务',
      content: `将按原任务参数重新发起 ${intentLabels[props.task.intent] ?? props.task.intent}${taskEntity.value ? `（实体 ${taskEntity.value}）` : ''}，可能修改项目文件。是否继续？`,
      positiveText: '确认发起',
    });
    if (!ok) return;
  }
  try {
    const body: any = {
      ...(params.value ?? {}),
      entity: taskEntity.value,
      stack: taskStack.value ?? inferStack(),
    };
    if (taskDetail.value) body.detail = taskDetail.value;
    if (taskPath.value) body.path = taskPath.value;
    if (taskEffectWish.value) body.effectWish = taskEffectWish.value;
    const r = await apiPost(`/api/intent/${props.task.intent}`, body);
    message.success(`已重新发起任务 ${String(r.taskId).slice(0, 8)}`);
    reloadSummary();
    router.push(`/task/${r.taskId}`);
  } catch (e: any) {
    message.error(e?.message ?? '重跑失败');
  }
}

async function cancelTask() {
  if (cancelling.value || props.task.status !== 'running') return;
  cancelling.value = true;
  try {
    await apiPost(`/api/tasks/${props.task.id}/cancel`, {});
    message.success('已请求取消任务');
    emit('cancelled', props.task.id);
    reloadSummary();
  } catch (e: any) {
    message.error(`取消任务失败：${e?.message ?? e}`);
  } finally {
    cancelling.value = false;
  }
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
        <span class="chip" :class="resumed ? 'v' : 'b'" title="仅当任务显式续聊（--resume）时显示续聊会话">
          {{ resumed ? '续聊会话' : '新会话（一次性）' }}
        </span>
        <span v-if="task.agent_session_id" class="mono muted" :title="task.agent_session_id">session {{ String(task.agent_session_id).slice(0, 12) }}…</span>
      </div>
      <div class="row">
        <NButton
          v-if="task.status === 'running'"
          size="tiny"
          type="warning"
          secondary
          :loading="cancelling"
          title="请求取消当前运行中的任务"
          @click="cancelTask"
        >取消任务</NButton>
        <NButton
          v-if="task.status !== 'running'"
          size="tiny"
          secondary
          :disabled="!!rerunBlockedReason"
          :title="rerunBlockedReason || '按原任务参数重新发起'"
          @click="rerun"
        >重跑</NButton>
        <IntentButton
          v-if="task.entity_name"
          intent="revise-detail"
          :entity="task.entity_name"
          :detail="reviseDetailName"
          label="让 AI 修订"
          size="tiny"
          type="info"
        />
      </div>
    </div>

    <div v-if="paramChips.length || rerunBlockedReason" class="tc-params">
      <span v-if="paramChips.length" class="muted">任务参数：</span>
      <span v-for="c in paramChips" :key="c" class="chip mono">{{ c }}</span>
      <span v-if="rerunBlockedReason" class="muted">{{ rerunBlockedReason }}</span>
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
      <span class="mono pct">{{ task.status === 'cancelled' ? '已取消' : (task.status === 'interrupted' ? '已中断' : percentValue + '%') }}</span>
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
          <div class="tc-label">估算输入</div>
          <div class="metric">{{ task.input_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">估算输出</div>
          <div class="metric">{{ task.output_tokens ?? '—' }}</div>
        </div>
        <div>
          <div class="tc-label">缓存读（估）</div>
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
.tc-params { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 8px; font-size: 11px; line-height: 1.6; }
.tc-progress { display: flex; align-items: center; gap: 10px; margin: 12px 0; }
.tc-progress > :first-child { flex: 1; }
.pct { font-size: 11px; color: var(--t2); width: 42px; text-align: right; }
.tc-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; }
.tc-label { font-size: 10.5px; color: var(--t3); margin-bottom: 4px; }
.metrics { display: flex; gap: 13px; }
.metric { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tc-logs { margin-top: 12px; }
@media (max-width: 1180px) {
  .tc-grid { grid-template-columns: 1fr; }
}
</style>
