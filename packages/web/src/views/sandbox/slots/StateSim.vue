<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { NButton, NSelect } from 'naive-ui';
import { apiGet } from '@/api/client';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ entities: string[]; entity: string }>();
const emit = defineEmits<{ (e: 'update:entity', v: string): void }>();
const model = ref<any | null>(null);
const current = ref('');
const history = ref<{ text: string; ok: boolean }[]>([]);
const lastTrans = ref<any | null>(null);

const COLOR_MAP: Record<string, string> = { gray: '#9CA3AF', green: '#18A058', orange: '#F0A020', blue: '#2B7FFF', red: '#D03050', purple: '#6B4DC4' };

async function load(entity: string) {
  if (!entity) return;
  try {
    model.value = await apiGet(`/api/sandbox/model/${encodeURIComponent(entity)}`);
    reset();
  } catch { model.value = null; }
}
function reset() {
  current.value = model.value?.initial ?? '';
  history.value = [];
  lastTrans.value = null;
}
function fire(action: string) {
  const t = (model.value?.transitions ?? []).find((x: any) => x.action === action && x.from === current.value);
  if (!t) {
    const available = (model.value?.transitions ?? []).filter((x: any) => x.from === current.value).map((x: any) => x.action).join(' / ') || '（无可用转移）';
    history.value.push({ ok: false, text: `拒绝：当前状态「${current.value}」没有 ${action} 转移。可用：${available}` });
    lastTrans.value = null;
    return;
  }
  history.value.push({ ok: true, text: `接受：${t.action}  ${t.from} → ${t.to}${t.raises?.length ? ' · raises: ' + t.raises.join(', ') : ''}${t.guard ? ' · guard: ' + t.guard : ''}` });
  current.value = t.to;
  lastTrans.value = t;
}
function stateColor(name: string): string {
  return COLOR_MAP[model.value?.ui?.states?.[name]?.color] ?? '#9CA3AF';
}
const currentStateObj = computed(() => (model.value?.states ?? []).find((s: any) => s.name === current.value));

watch(() => props.entity, load);
onMounted(() => load(props.entity));
</script>

<template>
  <div>
    <div class="fake-banner"><b>假数据</b> · 按 spec 状态表查表推进（display only），不执行业务规则代码；guard 仅展示文本</div>
    <div class="slot-toolbar">
      <span class="muted">选择实体：</span>
      <NSelect size="small" style="width: 190px" :value="entity" :options="entities.map(e => ({ label: e, value: e }))" @update:value="(v: string) => emit('update:entity', v)" />
      <NButton size="tiny" secondary @click="reset">重置到初始态</NButton>
      <span class="muted">声明式状态机模拟器</span>
    </div>
    <EmptyState v-if="!model" title="加载模型…" />
    <div v-else class="sim-layout">
      <div class="card card-pad">
        <div class="card-title"><b>状态图</b><small>当前状态：<b :style="{ color: stateColor(current) }">{{ current || '—' }}</b></small></div>
        <div class="state-row">
          <template v-for="(s, i) in model.states" :key="s.name">
            <div class="state-node" :class="{ active: s.name === current, initial: s.initial, final: s.kind === 'final' }" :style="s.name === current ? { borderColor: stateColor(s.name), background: stateColor(s.name) + '14' } : {}">
              <span class="sn-name">{{ s.name }}</span>
              <span class="sn-sub">{{ s.ui?.label || (s.initial ? '初始' : (s.kind === 'final' ? '终态' : '')) }}</span>
            </div>
            <span v-if="i < model.states.length - 1" class="arrow">⇢</span>
          </template>
        </div>
        <div class="divider"></div>
        <div class="card-title"><b>可用命令（按当前状态高亮）</b><small>点击即尝试转移</small></div>
        <div class="row wrap" style="gap: 6px">
          <button
            v-for="t in model.transitions"
            :key="t.action"
            class="cmd-btn"
            :class="{ enabled: t.from === current, last: lastTrans?.action === t.action }"
            :title="`${t.from} → ${t.to}${t.guard ? ' · guard: ' + t.guard : ''}${t.raises?.length ? ' · raises: ' + t.raises.join(',') : ''}`"
            @click="fire(t.action)"
          >
            {{ t.action }}
            <small>{{ t.from }} → {{ t.to }}</small>
          </button>
        </div>
        <div v-if="currentStateObj?.ui?.label" class="muted" style="margin-top: 8px">当前状态语义：{{ currentStateObj.ui.label }}（颜色 {{ currentStateObj.ui.color }}）</div>
        <div v-if="currentStateObj?.kind === 'final'" class="muted">当前为终态：无出边则后续命令均被拒绝。</div>
      </div>

      <div class="card card-pad">
        <div class="card-title"><b>事件序列与拒绝原因</b><small>{{ history.length }} 步</small></div>
        <div v-if="!history.length" class="muted">点击任一命令开始；不在当前状态的命令会显示拒绝原因。</div>
        <div v-for="(h, i) in history" :key="i" class="hist-row" :class="{ fail: !h.ok }">
          <span class="mono hist-no">{{ String(i + 1).padStart(2, '0') }}</span>
          <span>{{ h.text }}</span>
        </div>
        <template v-if="lastTrans">
          <div class="divider"></div>
          <div class="card-title"><b>最近转移</b></div>
          <div class="kv"><span class="muted">action</span><span class="mono">{{ lastTrans.action }}</span></div>
          <div class="kv"><span class="muted">guard</span><span class="mono">{{ lastTrans.guard || '—' }}</span></div>
          <div class="kv"><span class="muted">raises</span><span class="mono">{{ lastTrans.raises?.join(', ') || '—' }}</span></div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fake-banner { background: #F2F7FF; color: #2457A8; border-radius: 6px; padding: 7px 11px; font-size: 11.5px; margin-bottom: 10px; }
.slot-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.sim-layout { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 14px; align-items: start; }
.state-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.state-node { border: 1.5px solid #C5CCDB; border-radius: 20px; padding: 5px 11px; background: #fff; display: inline-flex; flex-direction: column; align-items: center; line-height: 1.35; }
.state-node.active { box-shadow: 0 0 0 3px rgba(43,127,255,.15); font-weight: 700; }
.state-node.final { border-style: double; }
.sn-name { font-size: 11.5px; }
.sn-sub { font-size: 9.5px; color: var(--t3); }
.arrow { color: #B8C1D2; }
.cmd-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; color: var(--t2); display: inline-flex; align-items: center; gap: 5px; }
.cmd-btn small { font-size: 9.5px; color: var(--t3); }
.cmd-btn.enabled { border-color: #BFD8FF; background: #F2F7FF; color: var(--blue); font-weight: 600; cursor: pointer; }
.cmd-btn.last { box-shadow: 0 0 0 2px rgba(24,160,88,.22); border-color: #BFE8D2; background: #F2FBF6; color: #148049; }
.hist-row { display: flex; gap: 7px; font-size: 11.5px; padding: 5px 0; border-bottom: 1px dashed #EEF0F5; line-height: 1.5; color: #146C43; }
.hist-row.fail { color: #B23850; }
.hist-no { color: var(--t3); flex: 0 0 20px; }
.kv { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; padding: 2px 0; }
@media (max-width: 1180px) { .sim-layout { grid-template-columns: 1fr; } }
</style>
