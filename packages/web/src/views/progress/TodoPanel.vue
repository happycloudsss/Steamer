<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';

const props = defineProps<{ rows: any[]; annotations?: any[] }>();
const router = useRouter();
onMounted(() => { void loadDetailIndex(); });

interface Todo {
  key: string;
  entity: string;
  kind: string;
  label: string;
  detail?: string;
  intent?: string;
  actionLabel?: string;
  stack?: string;
  detailTarget?: string;
}

const todos = computed<Todo[]>(() => {
  const out: Todo[] = [];
  for (const r of props.rows) {
    const impls = Object.values(r.impl ?? {}) as any[];
    const stack = impls.find(i => i.side === 'backend')?.stack ?? 'python';
    if (r.sync?.state === 'stale') {
      out.push({
        key: `${r.name}-stale`, entity: r.name, kind: 'stale',
        label: 'spec 改于实现之后，需要重放', detail: r.staleReason,
        intent: 'replay-entity', actionLabel: '重放该实体', stack,
      });
    }
    const backend = impls.filter(i => i.side === 'backend');
    if (!backend.length) {
      out.push({
        key: `${r.name}-gen-impl`, entity: r.name, kind: 'missing-impl',
        label: '尚无实现，需要生成实现（gen-impl）',
        intent: 'gen-impl', actionLabel: '生成实现', stack: 'python',
      });
    } else {
      const partial = backend.find(i => i.completeness === 'partial' || i.completeness === 'unknown');
      if (partial) {
        out.push({
          key: `${r.name}-cov`, entity: r.name, kind: 'completeness',
          label: `实现覆盖未完整（completeness=${partial.completeness}）`,
          detail: partial.path,
          intent: 'replay-entity', actionLabel: '重放补齐', stack: partial.stack,
        });
      }
    }
    if (r.test?.state === 'stale') {
      out.push({
        key: `${r.name}-test`, entity: r.name, kind: 'test',
        label: `契约测试未全绿 ${r.test.passed}/${r.test.total}`,
        detail: '测试失败需修复后再回写', intent: 'replay-entity', actionLabel: '重放修复', stack,
      });
    }
    if (r.fe?.uiDetail?.state === 'draft') {
      const d = (props.annotations ?? []).find(a => a.target?.ref === `${r.name}`);
      void d;
    }
    if (r.fe?.uiDetail?.state === 'absent' && r.ui !== false) {
      out.push({
        key: `${r.name}-ui`, entity: r.name, kind: 'ui-detail',
        label: '缺 UI design detail', intent: 'revise-detail', actionLabel: '让 AI 起草', detailTarget: resolveUiDetailName(r.name), stack,
      });
    }
  }
  return out;
});

const tagCounts = computed(() => {
  const counts: Record<string, number> = {};
  for (const r of props.rows) for (const t of r.tags ?? []) counts[t] = (counts[t] ?? 0) + 1;
  return counts;
});

const kindMeta: Record<string, { label: string; cls: string }> = {
  stale: { label: 'stale', cls: 'y' },
  'missing-impl': { label: '缺实现', cls: 'r' },
  completeness: { label: '覆盖', cls: 'y' },
  test: { label: '测试', cls: 'r' },
  'ui-detail': { label: 'UI detail', cls: 'b' },
};
</script>

<template>
  <div class="card card-pad todo-card">
    <div class="card-title">
      <b>今日待办聚合</b>
      <small>{{ todos.length }} 项</small>
    </div>
    <div v-if="Object.keys(tagCounts).length" class="tag-summary">
      <span class="muted">标签聚合：</span>
      <span v-for="(n, t) in tagCounts" :key="t" class="chip" :class="t === 'blocked' ? 'r' : (t === 'wip' ? 'y' : 'b')">{{ t }} × {{ n }}</span>
    </div>
    <EmptyState v-if="!todos.length" title="暂无待办" description="所有实体的 sync / 覆盖 / 测试均无待办项" />
    <div v-else class="todo-list">
      <div v-for="t in todos" :key="t.key" class="todo-item">
        <div class="todo-main">
          <div class="row wrap">
            <span class="chip" :class="kindMeta[t.kind]?.cls">{{ kindMeta[t.kind]?.label ?? t.kind }}</span>
            <a class="entity-link" @click="router.push(`/entity/${t.entity}`)">{{ t.entity }}</a>
          </div>
          <div class="todo-label">{{ t.label }}</div>
          <div v-if="t.detail" class="muted">{{ t.detail }}</div>
        </div>
        <div class="todo-actions">
          <IntentButton
            v-if="t.intent"
            :intent="t.intent"
            :entity="t.entity"
            :stack="t.stack"
            :detail="t.detailTarget"
            :label="t.actionLabel ?? '处理'"
            size="tiny"
            :type="t.kind === 'stale' ? 'warning' : 'primary'"
          />
          <button class="link-btn" @click="router.push(`/entity/${t.entity}`)">查看</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.todo-card { height: fit-content; }
.tag-summary { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
.todo-list { display: flex; flex-direction: column; }
.todo-item { display: flex; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid #F0F2F6; }
.todo-item:last-child { border-bottom: 0; }
.todo-main { min-width: 0; }
.entity-link { font-weight: 650; cursor: pointer; font-size: 12px; }
.todo-label { font-size: 12px; margin-top: 4px; line-height: 1.5; }
.todo-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex: 0 0 auto; }
.link-btn { border: 0; background: transparent; color: var(--blue); font-size: 11px; cursor: pointer; padding: 0; }
.link-btn:hover { text-decoration: underline; }
</style>
