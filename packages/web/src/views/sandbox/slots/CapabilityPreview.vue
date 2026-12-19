<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { NInput, NInputNumber, NSelect } from 'naive-ui';
import { apiGet } from '@/api/client';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ entities: string[]; entity: string }>();
const emit = defineEmits<{ (e: 'update:entity', v: string): void }>();
const model = ref<any | null>(null);
const loading = ref(false);
const fake = reactive<Record<string, any>>({});

const COLOR_MAP: Record<string, string> = {
  gray: '#9CA3AF', green: '#18A058', orange: '#F0A020', blue: '#2B7FFF', red: '#D03050', purple: '#6B4DC4',
};

async function load(entity: string) {
  if (!entity) return;
  loading.value = true;
  try {
    model.value = await apiGet(`/api/sandbox/model/${encodeURIComponent(entity)}`);
    for (const k of Object.keys(fake)) delete fake[k];
    for (const f of model.value.ui?.fields ?? []) {
      const attr = (model.value.attributes ?? []).find((a: any) => a.name === f.name);
      if (f.control === 'number') fake[f.name] = attr?.default ?? 0;
      else if (f.control === 'select' || f.control === 'tag') fake[f.name] = attr?.default ?? (f.options?.[0] ?? attr?.enum?.[0] ?? '');
      else fake[f.name] = attr?.default !== undefined ? String(attr.default) : '';
    }
  } catch { model.value = null; } finally { loading.value = false; }
}

function optionsOf(f: any) {
  const attr = (model.value?.attributes ?? []).find((a: any) => a.name === f.name);
  const arr = f.options ?? attr?.enum ?? [];
  return arr.map((x: string) => ({ label: x, value: x }));
}
function stateColor(name: string): string {
  const c = model.value?.ui?.states?.[name]?.color;
  return COLOR_MAP[c] ?? '#9CA3AF';
}
function stateLabel(name: string): string {
  return model.value?.ui?.states?.[name]?.label ?? name;
}
const numericFake = computed(() => Object.fromEntries(Object.entries(fake).filter(([, v]) => typeof v === 'number')));

watch(() => props.entity, load);
onMounted(() => load(props.entity));
</script>

<template>
  <div>
    <div class="fake-banner">
      <b>假数据</b> · 当前为假数据与声明式渲染，仅用于预览；不写入 specs/、不触发 refresh
    </div>
    <div class="slot-toolbar">
      <span class="muted">选择实体：</span>
      <NSelect
        size="small"
        style="width: 190px"
        :value="entity"
        :options="entities.map(e => ({ label: e, value: e }))"
        @update:value="(v: string) => emit('update:entity', v)"
      />
      <span class="muted">渲染器读取 spec 属性 + UI detail 交互语义层（L1 声明式，不执行业务代码）</span>
    </div>

    <EmptyState v-if="loading" title="加载模型…" />
    <EmptyState v-else-if="!model" title="该实体没有可预览的规格模型" />
    <div v-else class="cap-grid">
      <div class="card card-pad">
        <div class="card-title"><b>字段 → 控件</b><small>来自 UI detail 交互语义层 fields</small></div>
        <div v-if="!(model.ui?.fields ?? []).length" class="muted">该实体无字段声明</div>
        <div v-for="f in model.ui?.fields ?? []" :key="f.name" class="field-row">
          <label>{{ f.label || f.name }} <span class="mono muted">{{ f.name }}</span></label>
          <div class="field-control">
            <template v-if="f.control === 'number'">
              <NInputNumber v-model:value="fake[f.name]" size="small" :disabled="f.readonly" style="width: 100%" />
            </template>
            <template v-else-if="f.control === 'select'">
              <NSelect v-model:value="fake[f.name]" size="small" :disabled="f.readonly" :options="optionsOf(f)" style="width: 100%" />
            </template>
            <template v-else-if="f.control === 'tag'">
              <span class="fake-tag" :style="{ background: stateColor(String(fake[f.name])) + '1a', color: stateColor(String(fake[f.name])), borderColor: stateColor(String(fake[f.name])) }">
                {{ stateLabel(String(fake[f.name])) }} · {{ fake[f.name] }}
              </span>
            </template>
            <template v-else>
              <NInput v-model:value="fake[f.name]" size="small" :readonly="f.readonly" :placeholder="f.readonly ? '只读' : ''" />
            </template>
            <span v-if="f.required" class="req">*必填</span>
            <span v-if="f.readonly" class="muted">只读</span>
          </div>
        </div>
        <div class="muted" style="margin-top: 8px">控件映射：number→NInputNumber、select→NSelect、tag→n-tag、其余→NInput。</div>
      </div>

      <div>
        <div class="card card-pad">
          <div class="card-title"><b>状态 → 颜色</b><small>from UI detail states</small></div>
          <div class="row wrap" style="gap: 6px">
            <span v-for="s in model.states" :key="s.name" class="fake-tag" :style="{ background: stateColor(s.name) + '1a', color: stateColor(s.name), borderColor: stateColor(s.name) }">
              {{ s.ui?.label ?? s.name }} · {{ s.name }}
            </span>
          </div>
        </div>
        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>约束与不变式</b><small>仅展示，不执行判定</small></div>
          <div v-if="!(model.invariants ?? []).length" class="muted">无不变式</div>
          <div v-for="i in model.invariants ?? []" :key="i.id" class="inv-row">
            <span class="chip">{{ i.id }}</span> <span class="mono">{{ i.expr }}</span>
          </div>
        </div>
        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>列表列 / 排序 / 过滤</b><small>from UI detail list</small></div>
          <div class="kv"><span class="muted">columns</span><span class="mono">{{ (model.ui?.list?.columns ?? []).join(', ') || '—' }}</span></div>
          <div class="kv"><span class="muted">sortable</span><span class="mono">{{ (model.ui?.list?.sortable ?? []).join(', ') || '—' }}</span></div>
          <div class="kv"><span class="muted">filter</span><span class="mono">{{ (model.ui?.list?.filter ?? []).join(', ') || '—' }}</span></div>
          <div class="kv"><span class="muted">defaultSort</span><span class="mono">{{ model.ui?.list?.defaultSort ?? '—' }}</span></div>
        </div>
        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>假数据快照</b><small>内存态</small></div>
          <pre class="fake-json">{{ JSON.stringify({ ...fake, numericFake }, null, 2) }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fake-banner { background: #F2F7FF; color: #2457A8; border-radius: 6px; padding: 7px 11px; font-size: 11.5px; margin-bottom: 10px; }
.slot-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.cap-grid { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr); gap: 14px; align-items: start; }
.field-row { display: grid; grid-template-columns: 170px 1fr; gap: 8px; align-items: center; margin-bottom: 8px; }
.field-row label { font-size: 12px; }
.field-control { display: flex; align-items: center; gap: 6px; min-width: 0; }
.field-control > .muted, .field-control > .req { white-space: nowrap; flex: 0 0 auto; }
.field-control > :first-child { min-width: 0; flex: 1; }
.req { color: var(--red); font-size: 10px; white-space: nowrap; }
.fake-tag { display: inline-flex; align-items: center; font-size: 11px; padding: 2px 9px; border-radius: 11px; border: 1px solid; }
.inv-row { font-size: 11.5px; padding: 3px 0; }
.kv { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; padding: 2px 0; }
.fake-json { background: #F7F8FA; border-radius: 6px; padding: 8px; font-size: 11px; margin: 0; overflow: auto; }
@media (max-width: 1180px) { .cap-grid { grid-template-columns: 1fr; } }
</style>
