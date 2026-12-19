<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NButton, NSelect } from 'naive-ui';
import { apiGet } from '@/api/client';
import NonSimBadge from '@/components/NonSimBadge.vue';

const props = defineProps<{ entities: string[]; entity: string }>();
const emit = defineEmits<{ (e: 'update:entity', v: string): void }>();
const model = ref<any | null>(null);
const step = ref(0);

const steps = computed(() => {
  const target = props.entity || '实体';
  const idLabel = `${target}#1`;
  return [
    { actor: 'A', title: 'A 读取聚合', text: `读取 ${idLabel}，version = 1（假数据）`, kind: 'info' },
    { actor: 'B', title: 'B 读取聚合', text: `读取 ${idLabel}，version = 1（与 A 拿到同一快照）`, kind: 'info' },
    { actor: 'A', title: 'A 提交修改', text: '携带 version=1 写入 → 成功，version 1 → 2', kind: 'ok' },
    { actor: 'B', title: 'B 提交修改', text: '携带 version=1 写入 → 冲突！version 不匹配（冲突点）', kind: 'conflict' },
    { actor: 'B', title: 'B 重试（重新加载后重放命令）', text: '重新读取 version=2，重放命令；最多重试 3 次（来自 detail）', kind: 'retry' },
    { actor: 'B', title: 'B 重试结果', text: '成功：version 2 → 3（或超过重试上限返回 409）', kind: 'ok' },
  ];
});

async function load(entity: string) {
  if (!entity) return;
  try { model.value = await apiGet(`/api/sandbox/model/${encodeURIComponent(entity)}`); } catch { model.value = null; }
  step.value = 0;
}
const visibleSteps = computed(() => steps.value.slice(0, step.value + 1));
const currentStep = computed(() => steps.value[step.value]);
const actorColor = (a: string) => a === 'A' ? '#2B7FFF' : '#6B4DC4';
const retrySummary = computed(() =>
  String(model.value?.retryDetail?.summary || '重新加载聚合后重放命令，重试上限与失败返回由 detail 定义').replace(/[。.]+$/, ''),
);

watch(() => props.entity, load);
onMounted(() => load(props.entity));
</script>

<template>
  <div>
    <NonSimBadge>并发冲突演示器是编排好的时序故事板（视觉示意，非仿真）；不执行真实并发控制代码</NonSimBadge>
    <div class="slot-toolbar">
      <span class="muted">选择实体：</span>
      <NSelect size="small" style="width: 190px" :value="entity" :options="entities.map(e => ({ label: e, value: e }))" @update:value="(v: string) => emit('update:entity', v)" />
      <span v-if="model?.retryDetail" class="chip b">detail: {{ model.retryDetail.name }}</span>
      <span class="muted">{{ (model?.retryDetail?.summary || '基于乐观锁 version 冲突的编排时序（假数据）').replace(/[。.]+$/, '') }}。</span>
    </div>

    <div class="card card-pad">
      <div class="card-title">
        <b>时序故事板 · 两名命令提交者</b>
        <div class="row">
          <NButton size="tiny" secondary :disabled="step === 0" @click="step--">上一步</NButton>
          <NButton size="tiny" type="primary" :disabled="step >= steps.length - 1" @click="step++">下一步</NButton>
          <NButton size="tiny" secondary @click="step = 0">重置</NButton>
        </div>
      </div>

      <div class="story-grid">
        <div class="lane-col">
          <div class="lane-head" :style="{ color: actorColor('A'), borderColor: actorColor('A') }">命令 A（先提交）</div>
          <div v-for="(s, i) in steps.filter(x => x.actor === 'A')" :key="i" class="bubble" :class="[s.kind, { hidden: !visibleSteps.includes(s) }]" :style="{ borderLeftColor: actorColor('A') }">
            <div class="b-title">{{ s.title }}</div>
            <div class="b-text">{{ s.text }}</div>
          </div>
        </div>
        <div class="lane-col">
          <div class="lane-head" :style="{ color: actorColor('B'), borderColor: actorColor('B') }">命令 B（后提交，冲突重试）</div>
          <div v-for="(s, i) in steps.filter(x => x.actor === 'B')" :key="i" class="bubble" :class="[s.kind, { hidden: !visibleSteps.includes(s), current: currentStep === s }]" :style="{ borderLeftColor: actorColor('B') }">
            <div class="b-title">{{ s.title }} <span v-if="s.kind === 'conflict'" class="chip r">冲突点</span><span v-if="s.kind === 'retry'" class="chip y">重试</span></div>
            <div class="b-text">{{ s.text }}</div>
          </div>
        </div>
      </div>

      <div class="timeline">
        <div v-for="(s, i) in steps" :key="i" class="tl-step" :class="{ active: i === step, done: i < step, [s.kind]: true }" :title="s.title" @click="step = i"></div>
      </div>
      <div class="current-note" :class="currentStep.kind">
        <b>步骤 {{ step + 1 }}/{{ steps.length }} · {{ currentStep.actor }}：</b>{{ currentStep.title }} — {{ currentStep.text }}
      </div>
      <div class="divider"></div>
      <div class="muted">
        实现细节来自 behavior detail（并发/重试）：{{ retrySummary }}。故事板只做视觉编排，不替代真实并发测试。
      </div>
    </div>
  </div>
</template>

<style scoped>
.slot-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.story-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.lane-head { font-size: 12px; font-weight: 700; padding-bottom: 6px; border-bottom: 2px solid; margin-bottom: 8px; }
.bubble { border: 1px solid var(--line); border-left: 3px solid; border-radius: 7px; padding: 8px 10px; margin-bottom: 8px; background: #fff; transition: opacity .2s; }
.bubble.hidden { opacity: .18; }
.bubble.current { box-shadow: 0 0 0 2px rgba(43,127,255,.14); }
.bubble.conflict { background: #FFF5F7; border-color: #F5C2CE; }
.bubble.retry { background: #FFFBF3; border-color: #FFE2B8; }
.bubble.ok { background: #F6FCF9; }
.b-title { font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 5px; }
.b-text { font-size: 11.5px; color: var(--t2); margin-top: 3px; line-height: 1.55; }
.timeline { display: flex; gap: 6px; margin-top: 14px; }
.tl-step { flex: 1; height: 7px; border-radius: 4px; background: #E9EDF4; cursor: pointer; }
.tl-step.ok { background: #BFE8D2; }
.tl-step.conflict { background: #F5C2CE; }
.tl-step.retry { background: #FFE2B8; }
.tl-step.active { box-shadow: 0 0 0 2px rgba(43,127,255,.35); }
.tl-step.done { opacity: .92; }
.current-note { margin-top: 10px; border-radius: 6px; padding: 7px 10px; font-size: 11.5px; background: #F7F8FA; line-height: 1.55; }
.current-note.conflict { background: #FFF5F7; color: #A52642; }
.current-note.retry { background: #FFFBF3; color: #8A5200; }
</style>
