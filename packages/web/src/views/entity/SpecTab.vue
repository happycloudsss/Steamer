<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NCheckbox, NInput } from 'naive-ui';
import { apiGet } from '@/api/client';
import { highlightCode } from '@/utils/highlight';
import { message } from '@/ui';

const props = defineProps<{ data: any }>();
const emit = defineEmits<{ (e: 'request-diff', payload: any): void }>();
const router = useRouter();

const specApi = ref<any | null>(null);
const highlighted = ref('');
const showRendered = ref(false);
const editing = ref(false);
const editable = ref<any[]>([]);

const spec = computed(() => props.data?.spec ?? specApi.value?.parsed ?? null);

async function loadSpec() {
  try {
    specApi.value = await apiGet(`/api/spec/${encodeURIComponent(props.data.name)}`);
    highlighted.value = await highlightCode(specApi.value.raw, 'markdown');
  } catch { specApi.value = null; }
}

function startEdit() {
  editable.value = (spec.value?.attributes ?? []).map((a: any) => ({
    name: a.name, type: a.type ?? 'string', required: !!a.required,
    enum: a.enum ? [...a.enum] : undefined, default: a.default === undefined ? '' : String(a.default),
    ref: a.ref, refKind: a.refKind,
  }));
  editing.value = true;
}
function parseDefault(v: string): any {
  if (v === '') return undefined;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}
function saveEdit() {
  const attrs = editable.value.filter(a => a.name?.trim()).map(a => ({
    name: a.name.trim(),
    type: a.type || undefined,
    required: a.required || undefined,
    enum: a.enum,
    default: parseDefault(a.default),
    ref: a.ref,
    refKind: a.refKind,
  }));
  emit('request-diff', { path: props.data.overview.specPath, patch: { attributes: attrs } });
}
function addAttr() {
  editable.value.push({ name: `newField${editable.value.length + 1}`, type: 'string', required: false, default: '', enum: undefined });
}
function removeAttr(i: number) {
  editable.value.splice(i, 1);
}

watch(() => props.data?.name, () => { loadSpec(); editing.value = false; });
watch(() => props.data?.entity?.spec?.updatedAt, () => { if (!editing.value) loadSpec(); });
onMounted(loadSpec);
</script>

<template>
  <div class="spec-tab">
    <div class="tab-toolbar">
      <div class="row wrap" style="gap: 8px">
        <NButton size="small" secondary @click="editing ? (editing = false) : startEdit()">
          {{ editing ? '取消编辑属性' : '编辑属性' }}
        </NButton>
        <NButton size="small" type="primary" secondary @click="router.push(`/state-machine/${data.name}`)">
          打开状态机编辑器 →
        </NButton>
        <span class="muted">修改规格走 diff 确认 → 落盘 → refresh（不直写 md）</span>
      </div>
    </div>

    <div class="spec-grid">
      <div class="left-col">
        <!-- 属性 -->
        <div class="card card-pad">
          <div class="card-title"><b>属性</b><small>{{ spec?.attributes?.length ?? 0 }} 个</small></div>
          <template v-if="editing">
            <table class="data-table edit-table">
              <thead><tr><th>name</th><th>type</th><th>required</th><th>default</th><th></th></tr></thead>
              <tbody>
                <tr v-for="(a, i) in editable" :key="i">
                  <td><NInput v-model:value="a.name" size="tiny" /></td>
                  <td><NInput v-model:value="a.type" size="tiny" /></td>
                  <td><NCheckbox v-model:checked="a.required" size="small" /></td>
                  <td><NInput v-model:value="a.default" size="tiny" placeholder="默认值" /></td>
                  <td><button class="link-btn" @click="removeAttr(i)">删除</button></td>
                </tr>
              </tbody>
            </table>
            <div class="row" style="margin-top: 8px; gap: 8px">
              <NButton size="tiny" secondary @click="addAttr">+ 添加属性</NButton>
              <NButton size="small" type="primary" @click="saveEdit">预览 diff 并提交</NButton>
              <span class="muted">仅重写 Attributes 表格，其余段落保持不变</span>
            </div>
          </template>
          <table v-else class="data-table">
            <thead><tr><th>name</th><th>type</th><th>required</th><th>enum</th><th>default</th><th>ref</th></tr></thead>
            <tbody>
              <tr v-for="a in spec?.attributes ?? []" :key="a.name">
                <td class="mono">{{ a.name }}</td>
                <td>{{ a.type ?? '—' }}</td>
                <td>{{ a.required ? '是' : '否' }}</td>
                <td class="mono">{{ a.enum?.join(' / ') ?? '—' }}</td>
                <td class="mono">{{ a.default ?? '—' }}</td>
                <td>{{ a.ref ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 状态 + 转移 -->
        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>状态</b><small>初始态：{{ spec?.initial }}</small></div>
          <div class="row wrap" style="gap: 6px">
            <span v-for="s in spec?.states ?? []" :key="s.name" class="state-chip" :class="{ initial: s.name === spec?.initial, final: s.kind === 'final' }">
              {{ s.name }}
              <small v-if="s.name === spec?.initial">initial</small>
              <small v-else-if="s.kind === 'final'">final</small>
            </span>
          </div>
          <div class="divider"></div>
          <div class="card-title"><b>转移</b><small>{{ spec?.transitions?.length ?? 0 }} 条</small></div>
          <table class="data-table">
            <thead><tr><th>action</th><th>from → to</th><th>guard</th><th>raises</th></tr></thead>
            <tbody>
              <tr v-for="t in spec?.transitions ?? []" :key="t.action">
                <td class="mono">{{ t.action }}</td>
                <td class="mono">{{ t.from }} → {{ t.to }}</td>
                <td class="mono muted">{{ t.guard || '—' }}</td>
                <td>{{ t.raises?.join(', ') || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 不变式 + 关联 + 副作用 -->
        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>不变式</b><small>{{ spec?.invariants?.length ?? 0 }} 条</small></div>
          <div v-for="i in spec?.invariants ?? []" :key="i.id" class="inv-line">
            <span class="mono chip">{{ i.id }}</span> <span class="mono">{{ i.expr }}</span>
          </div>
          <div v-if="!(spec?.invariants?.length)" class="muted">无</div>
          <div class="divider"></div>
          <div class="card-title"><b>关联与副作用</b></div>
          <div class="row wrap" style="gap: 6px">
            <span v-for="(r, i) in spec?.relations ?? []" :key="i" class="chip">
              {{ data.name }} → {{ r.to }} · {{ r.kind }}{{ r.field ? ' · ' + r.field : '' }}
            </span>
            <span v-for="se in spec?.sideEffects ?? []" :key="se" class="chip y">副作用 {{ se }}</span>
          </div>
        </div>
      </div>

      <div class="card raw-card">
        <div class="raw-head">
          <b>md 原文高亮</b>
          <span class="muted mono">{{ data.overview.specPath }}</span>
          <div class="spacer"></div>
          <div class="seg">
            <button :class="{ on: !showRendered }" @click="showRendered = false">原文高亮</button>
            <button :class="{ on: showRendered }" @click="showRendered = true">渲染预览</button>
          </div>
        </div>
        <div v-if="showRendered" class="md-body raw-body" v-html="specApi?.html"></div>
        <div v-else class="shiki-wrap" v-html="highlighted || '<pre>加载中…</pre>'"></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.spec-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 0.95fr); gap: 14px; align-items: start; }
.tab-toolbar { margin-bottom: 10px; }
.state-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px; border-radius: 12px; background: #F1F3F7; font-size: 11.5px; border: 1px solid transparent; }
.state-chip small { font-size: 9.5px; color: var(--t3); }
.state-chip.initial { background: #EAF2FF; color: var(--blue); border-color: #C9DEFF; }
.state-chip.final { background: #E7F7EE; color: #148049; border-color: #BFE8D2; }
.inv-line { padding: 3px 0; font-size: 12px; }
.link-btn { border: 0; background: transparent; color: var(--red); cursor: pointer; font-size: 11px; padding: 0; }
.raw-card { overflow: hidden; position: sticky; top: 0; }
.raw-head { display: flex; align-items: center; gap: 8px; padding: 10px 13px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.raw-body { padding: 12px 14px; max-height: 640px; overflow: auto; }
.shiki-wrap { max-height: 640px; overflow: auto; }
.shiki-wrap :deep(pre) { margin: 0; padding: 12px 14px; font-size: 11.5px; line-height: 1.6; font-family: "Cascadia Code", Consolas, monospace; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 5px; overflow: hidden; }
.seg button { border: 0; background: #fff; padding: 3px 8px; font-size: 10.5px; color: var(--t2); cursor: pointer; }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.edit-table :deep(.n-input) { min-width: 70px; }
@media (max-width: 1180px) {
  .spec-grid { grid-template-columns: 1fr; }
}
</style>
