<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NButton, NSelect } from 'naive-ui';
import { apiGet } from '@/api/client';
import NonSimBadge from '@/components/NonSimBadge.vue';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ entities: string[]; entity: string }>();
const emit = defineEmits<{ (e: 'update:entity', v: string): void }>();
const model = ref<any | null>(null);
const detail = ref<any | null>(null);
const steps = ref<string[]>([]);
const stepIdx = ref(0);
const playing = ref(false);
let timer: any = null;

function extractSteps(raw: string): string[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inSteps = false;
  for (const l of lines) {
    if (/^#{1,6}\s+/.test(l)) {
      inSteps = /步骤|步骤序列|algorithm|流程|演算/i.test(l);
      continue;
    }
    if (inSteps) {
      const m = l.match(/^\s*(?:\d+[.)、]|[-*])\s+(.*)$/);
      if (m && m[1].trim()) out.push(m[1].trim());
    }
  }
  if (out.length) return out;
  // 退化：取列表项或非空短句
  for (const l of lines) {
    const m = l.match(/^\s*(?:\d+[.)、]|-)\s+(.*)$/);
    if (m && m[1].trim()) out.push(m[1].trim());
  }
  return out.length ? out : ['（该 detail 未列出步骤；此处展示示意步骤）', '读取假数据', '按 detail 规则演算', '输出示意结果'];
}

async function load(entity: string) {
  stop();
  detail.value = null;
  try {
    model.value = await apiGet(`/api/sandbox/model/${encodeURIComponent(entity)}`);
    const d = model.value.algorithmDetail;
    if (d) {
      const pathOrName = d.path || d.name;
      const res = await apiGet(`/api/detail/${encodeURIComponent(pathOrName)}`);
      detail.value = res;
      steps.value = extractSteps(res.raw);
    } else {
      steps.value = [];
    }
    stepIdx.value = 0;
  } catch { model.value = null; detail.value = null; steps.value = []; }
}
function next() {
  if (stepIdx.value < steps.value.length - 1) stepIdx.value++;
  else stop();
}
function prev() { if (stepIdx.value > 0) stepIdx.value--; }
function togglePlay() {
  if (playing.value) { stop(); return; }
  if (stepIdx.value >= steps.value.length - 1) stepIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (stepIdx.value < steps.value.length - 1) stepIdx.value++;
    else stop();
  }, 900);
}
function stop() { playing.value = false; if (timer) { clearInterval(timer); timer = null; } }
function reset() { stop(); stepIdx.value = 0; }

const fakeTrace = computed(() => {
  const i = stepIdx.value;
  return {
    fakeInput: { lotId: 'LOT-DEMO-001', routeStep: i, qty: 10 + i * 5, plannedQty: 50 },
    currentStep: i + 1,
    totalSteps: steps.value.length,
    intermediate: { stepIndex: i, accumulated: 10 + i * 5, decision: i === steps.value.length - 1 ? '抵达终步（示意）' : '继续（示意）' },
    note: '以上为示意中间值，非真实执行结果',
  };
});

watch(() => props.entity, load);
onMounted(() => load(props.entity));
onBeforeUnmount(stop);
</script>

<template>
  <div>
    <NonSimBadge>算法演算器为降级示意脚本：按 detail 步骤走一遍假数据 trace，不执行真实算法</NonSimBadge>
    <div class="slot-toolbar">
      <span class="muted">选择实体：</span>
      <NSelect size="small" style="width: 190px" :value="entity" :options="entities.map(e => ({ label: e, value: e }))" @update:value="(v: string) => emit('update:entity', v)" />
      <span v-if="detail" class="chip b">detail: {{ detail.name }}</span>
      <span class="muted">{{ model?.algorithmDetail?.summary || '' }}</span>
    </div>
    <EmptyState v-if="!detail || !steps.length" title="该实体暂无算法 detail" description="在 behavior detail 中补充算法步骤后可在此演算" />
    <div v-else class="trace-grid">
      <div class="card card-pad">
        <div class="card-title">
          <b>步骤条 trace</b>
          <small>步骤 {{ stepIdx + 1 }} / {{ steps.length }}</small>
        </div>
        <div class="steps">
          <div v-for="(s, i) in steps" :key="i" class="step" :class="{ current: i === stepIdx, done: i < stepIdx }">
            <span class="step-no">{{ i + 1 }}</span>
            <span class="step-text">{{ s }}</span>
            <span v-if="i === stepIdx" class="step-mark">▶ 当前</span>
            <span v-else-if="i < stepIdx" class="step-mark done">✓</span>
          </div>
        </div>
        <div class="row" style="margin-top: 12px; gap: 8px">
          <NButton size="tiny" secondary :disabled="stepIdx === 0" @click="prev">上一步</NButton>
          <NButton size="tiny" type="primary" @click="next" :disabled="stepIdx >= steps.length - 1">下一步</NButton>
          <NButton size="tiny" secondary @click="togglePlay">{{ playing ? '暂停' : '自动播放' }}</NButton>
          <NButton size="tiny" secondary @click="reset">重置</NButton>
        </div>
        <div class="muted" style="margin-top: 8px">detail 摘要：{{ detail.summary || '—' }}</div>
      </div>
      <div class="card card-pad">
        <div class="card-title"><b>假数据与示意中间值</b><small>fake data only</small></div>
        <pre class="fake-json">{{ JSON.stringify(fakeTrace, null, 2) }}</pre>
        <div class="divider"></div>
        <div class="muted">演示器只做步骤级视觉示意，不接入业务代码，不作为测试或验收依据。</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.slot-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.trace-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr); gap: 14px; align-items: start; }
.steps { display: flex; flex-direction: column; gap: 6px; }
.step { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: 7px; border: 1px solid var(--line); background: #fff; font-size: 12px; }
.step.current { border-color: #BFD8FF; background: #F2F7FF; box-shadow: 0 0 0 2px rgba(43,127,255,.12); font-weight: 600; }
.step.done { background: #FAFFFC; color: var(--t2); }
.step-no { width: 18px; height: 18px; border-radius: 50%; background: #EEF2F8; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; flex: 0 0 auto; }
.step.current .step-no { background: var(--blue); color: #fff; }
.step-text { flex: 1; line-height: 1.5; }
.step-mark { font-size: 10px; color: var(--blue); flex: 0 0 auto; }
.step-mark.done { color: var(--green); }
.fake-json { background: #F7F8FA; border-radius: 6px; padding: 10px; font-size: 11px; margin: 0; overflow: auto; }
@media (max-width: 1180px) { .trace-grid { grid-template-columns: 1fr; } }
</style>
