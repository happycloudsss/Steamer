<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NInput, NModal, NSelect } from 'naive-ui';
import { apiGet, apiPost } from '@/api/client';
import { workspace } from '@/stores/workspace';
import DiffConfirmModal from '@/components/DiffConfirmModal.vue';
import StateMachineGraph from '@/components/StateMachineGraph.vue';
import { layoutGraph } from '@/utils/graphLayout';
import { baseTransitionKey, transitionKeys } from '@/utils/stateMachine';
import { message } from '@/ui';

const route = useRoute();
const router = useRouter();
const name = computed(() => String(route.params.name));
const specPath = ref('');
const loading = ref(true);
const error = ref('');

const states = ref<{ name: string; kind?: string }[]>([]);
const initial = ref('');
const transitions = ref<{ action: string; from: string; to: string; guard?: string; raises?: string[] }[]>([]);

const positions = reactive<Record<string, { x: number; y: number }>>({});
const selectedNodeId = ref<string | null>(null);
const selectedEdgeId = ref<string | null>(null);
const layoutBusy = ref(false);
const graphRef = ref<any>(null);

const preview = ref<any | null>(null);
const previewShow = ref(false);
const committing = ref(false);
const exportShow = ref(false);
const exportTab = ref<'mermaid' | 'matrix'>('mermaid');

// 新增转移 / 状态表单
const newStateName = ref('');
const newTrans = reactive({ action: '', from: '', to: '', guard: '', raises: '' });

const edgeKeys = computed(() => transitionKeys(transitions.value));

const validationIssues = computed(() => {
  const out: { level: 'error' | 'warn'; msg: string; ref?: string; refs?: string[]; kind?: 'state' | 'edge' }[] = [];
  const seen = new Set<string>();
  for (const s of states.value) {
    if (seen.has(s.name)) out.push({ level: 'error', msg: `重名状态：${s.name}（R-DUP-01）`, ref: s.name, kind: 'state' });
    seen.add(s.name);
  }
  const keys = edgeKeys.value;

  const groups = new Map<string, { t: any; key: string; idx: number }[]>();
  transitions.value.forEach((t, idx) => {
    const key = keys[idx];
    if (!seen.has(t.from)) out.push({ level: 'error', msg: `${t.action}: from 状态不存在（${t.from}）（R-STATE-01）`, ref: key, kind: 'edge' });
    if (!seen.has(t.to)) out.push({ level: 'error', msg: `${t.action}: to 状态不存在（${t.to}）（R-STATE-01）`, ref: key, kind: 'edge' });
    const base = baseTransitionKey(t);
    const list = groups.get(base) ?? [];
    list.push({ t, key, idx });
    groups.set(base, list);
  });
  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    const tos = [...new Set(list.map(x => x.t.to))];
    const refs = list.map(x => x.key);
    if (tos.length > 1) {
      out.push({
        level: 'error',
        msg: `转移冲突：${list[0].t.from}.${list[0].t.action} 同时指向 ${tos.join(' / ')}（R-DUP-01）`,
        ref: refs[0], refs, kind: 'edge',
      });
    } else {
      out.push({
        level: 'error',
        msg: `重名转移：${list[0].t.from}.${list[0].t.action} → ${list[0].t.to}（R-DUP-01）`,
        ref: refs[0], refs, kind: 'edge',
      });
    }
  }
  if (!initial.value) out.push({ level: 'error', msg: '未指定初始状态' });
  else if (!seen.has(initial.value)) out.push({ level: 'error', msg: `初始状态不存在：${initial.value}` });
  // 可达性
  const reached = new Set<string>();
  const stack = initial.value ? [initial.value] : [];
  while (stack.length) {
    const cur = stack.pop()!;
    if (reached.has(cur)) continue;
    reached.add(cur);
    for (const t of transitions.value) if (t.from === cur && !reached.has(t.to)) stack.push(t.to);
  }
  for (const s of states.value) {
    if (!reached.has(s.name)) out.push({ level: 'warn', msg: `从初始态不可达的死状态：${s.name}（R-REACH-01）`, ref: s.name, kind: 'state' });
  }
  return out;
});

const errorStateNames = computed(() => new Set(validationIssues.value.filter(i => i.kind === 'state' && i.ref).map(i => i.ref!)));
const errorEdgeKeys = computed(() => {
  const set = new Set<string>();
  for (const i of validationIssues.value) {
    if (i.kind !== 'edge') continue;
    if (i.ref) set.add(i.ref);
    for (const r of i.refs ?? []) set.add(r);
  }
  return set;
});
const errorStateList = computed(() => [...errorStateNames.value]);
const errorEdgeList = computed(() => [...errorEdgeKeys.value]);

function fitCanvas() { graphRef.value?.fitCanvas?.(); }
function zoomIn() { graphRef.value?.zoomIn?.(); }
function zoomOut() { graphRef.value?.zoomOut?.(); }

const selectedNode = computed(() => states.value.find(s => s.name === selectedNodeId.value));
const selectedTrans = computed(() => {
  const keys = edgeKeys.value;
  const idx = transitions.value.findIndex((_, i) => keys[i] === selectedEdgeId.value);
  return idx >= 0 ? transitions.value[idx] : undefined;
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await apiGet(`/api/manifest/entity/${encodeURIComponent(name.value)}`);
    specPath.value = data.overview.specPath;
    const spec = data.spec;
    states.value = (spec?.states ?? []).map((s: any) => ({ name: s.name, kind: s.kind }));
    initial.value = spec?.initial ?? '';
    transitions.value = (spec?.transitions ?? []).map((t: any) => ({
      action: t.action, from: t.from, to: t.to, guard: t.guard, raises: t.raises ? [...t.raises] : undefined,
    }));
    selectedNodeId.value = null;
    selectedEdgeId.value = null;
    await autoLayout();
  } catch (e: any) {
    error.value = e?.message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

async function autoLayout() {
  layoutBusy.value = true;
  try {
    const stateNames = new Set(states.value.map(s => s.name));
    const layoutEdges = transitions.value
      .filter(t => t.from !== t.to && stateNames.has(t.from) && stateNames.has(t.to))
      .map((t, i) => ({ id: `${t.action}-${i}`, source: t.from, target: t.to }));
    const pos = await layoutGraph(
      states.value.map(s => ({ id: s.name, width: 148, height: 44 })),
      layoutEdges,
      { direction: 'RIGHT', spacing: 64, layerSpacing: 120 },
    );
    for (const [k, v] of Object.entries(pos)) {
      if (stateNames.has(k)) positions[k] = { x: v.x, y: v.y };
    }
    await nextTick();
    graphRef.value?.fitCanvas?.();
  } finally {
    layoutBusy.value = false;
  }
}

function onSelectNode(id: string) {
  selectedNodeId.value = id;
  selectedEdgeId.value = null;
}
function onSelectEdge(key: string) {
  selectedEdgeId.value = key;
  selectedNodeId.value = null;
}
function onSelectBlank() {
  selectedNodeId.value = null;
  selectedEdgeId.value = null;
}
function onNodeMoved({ id, x, y }: { id: string; x: number; y: number }) {
  positions[id] = { x, y };
}

function uniqueAction(): string {
  let i = 1;
  while (transitions.value.some(t => t.action === `Action${i}`)) i++;
  return `Action${i}`;
}
function onConnect({ source, target }: { source: string; target: string }) {
  if (!source || !target) return;
  const action = uniqueAction();
  transitions.value.push({ action, from: source, to: target, guard: undefined, raises: undefined });
  selectedEdgeId.value = edgeKeys.value[transitions.value.length - 1] ?? null;
  selectedNodeId.value = null;
  message.info(`已创建转移 ${action}：${source} → ${target}，可在右侧编辑 guard/raises`);
}

function addState() {
  const raw = newStateName.value.trim();
  let base = raw || `State${states.value.length + 1}`;
  let n = base, i = 1;
  while (states.value.some(s => s.name === n)) n = `${base}${++i}`;
  states.value.push({ name: n });
  newStateName.value = '';
  // 新节点放到画布右下
  const maxX = Math.max(0, ...Object.values(positions).map(p => p.x));
  const maxY = Math.max(0, ...Object.values(positions).map(p => p.y));
  positions[n] = { x: maxX + 200, y: maxY + 30 };
  selectedNodeId.value = n;
  selectedEdgeId.value = null;
}
function deleteSelectedNode() {
  if (!selectedNode.value) return;
  const n = selectedNode.value.name;
  if (!window.confirm(`删除状态 ${n} 及其相关转移？`)) return;
  states.value = states.value.filter(s => s.name !== n);
  transitions.value = transitions.value.filter(t => t.from !== n && t.to !== n);
  delete positions[n];
  if (initial.value === n) initial.value = states.value[0]?.name ?? '';
  selectedNodeId.value = null;
}
function setInitial() {
  if (!selectedNode.value) return;
  initial.value = selectedNode.value.name;
  const s = states.value.find(x => x.name === initial.value);
  if (s && !s.kind) s.kind = 'initial';
}
function renameSelectedNode(newName: string) {
  const s = selectedNode.value;
  if (!s) return;
  const old = s.name;
  const n = newName.trim();
  if (!n || n === old) return;
  if (states.value.some(x => x.name === n)) { message.warning(`状态 ${n} 已存在`); return; }
  s.name = n;
  for (const t of transitions.value) {
    if (t.from === old) t.from = n;
    if (t.to === old) t.to = n;
  }
  if (initial.value === old) initial.value = n;
  positions[n] = positions[old] ?? { x: 0, y: 0 };
  delete positions[old];
  selectedNodeId.value = n;
}
function refreshSelectedEdge(target: any) {
  const idx = transitions.value.indexOf(target);
  if (idx >= 0) selectedEdgeId.value = edgeKeys.value[idx] ?? null;
}

function editSelectedTransAction(v: string) {
  const t = selectedTrans.value;
  if (!t) return;
  const action = v.trim();
  if (!action) return;
  t.action = action;
  refreshSelectedEdge(t);
}
function editSelectedTransFrom(v: string) {
  const t = selectedTrans.value;
  if (!t) return;
  t.from = v;
  refreshSelectedEdge(t);
}
function editSelectedTransTo(v: string) {
  const t = selectedTrans.value;
  if (!t) return;
  t.to = v;
  refreshSelectedEdge(t);
}

function deleteSelectedEdge() {
  if (!selectedTrans.value) return;
  const idx = transitions.value.indexOf(selectedTrans.value);
  if (idx >= 0) transitions.value.splice(idx, 1);
  selectedEdgeId.value = null;
}

function addTransitionFromForm() {
  const f = newTrans;
  if (!f.action.trim() || !f.from || !f.to) { message.warning('action / from / to 必填'); return; }
  const action = f.action.trim();
  if (transitions.value.some(t => t.from === f.from && t.action === action)) {
    message.warning('该 from 下已存在同名 action 的转移');
    return;
  }
  transitions.value.push({
    action, from: f.from, to: f.to,
    guard: f.guard.trim() || undefined,
    raises: f.raises.trim() ? f.raises.split(/[,，]/).map(s => s.trim()).filter(Boolean) : undefined,
  });
  selectedEdgeId.value = edgeKeys.value[transitions.value.length - 1] ?? null;
  selectedNodeId.value = null;
  f.action = ''; f.guard = ''; f.raises = '';
}

const stateOptions = computed(() => states.value.map(s => ({ label: s.name, value: s.name })));

const mermaidText = computed(() => {
  const lines = ['stateDiagram-v2'];
  if (initial.value) lines.push(`  [*] --> ${initial.value}`);
  for (const t of transitions.value) {
    lines.push(`  ${t.from} --> ${t.to}: ${t.action}${t.guard ? ` [${t.guard}]` : ''}`);
  }
  for (const s of states.value) if (s.kind === 'final') lines.push(`  ${s.name} --> [*]`);
  return lines.join('\n');
});
function copyMermaid() {
  navigator.clipboard?.writeText(mermaidText.value).then(() => message.success('已复制 Mermaid')).catch(() => message.info('复制失败，请手动选择文本'));
}

async function applyToSpec() {
  if (!specPath.value) return;
  if (validationIssues.value.some(i => i.level === 'error')) {
    if (!window.confirm(`当前存在 ${validationIssues.value.filter(i => i.level === 'error').length} 个校验错误，仍要生成 diff 预览？`)) return;
  }
  const patch = {
    initial: initial.value,
    states: states.value.map(s => ({ name: s.name, kind: s.kind && s.kind !== 'initial' ? s.kind : undefined })),
    transitions: transitions.value.map(t => ({
      action: t.action, from: t.from, to: t.to,
      guard: t.guard || undefined,
      raises: t.raises?.length ? t.raises : undefined,
    })),
  };
  try {
    preview.value = await apiPost('/api/diff/preview', { path: specPath.value, patch });
    previewShow.value = true;
  } catch (e: any) {
    message.error(e?.message ?? '生成 diff 失败');
  }
}
async function confirmCommit() {
  if (!preview.value) return;
  committing.value = true;
  try {
    const r = await apiPost('/api/diff/commit', { path: preview.value.path, content: preview.value.newContent, author: 'web' });
    message.success(`已写回 ${r.path}；${r.cascade?.message ?? '已 refresh'}`);
    previewShow.value = false;
    preview.value = null;
    await load();
  } catch (e: any) {
    message.error(e?.message ?? '提交失败');
  } finally {
    committing.value = false;
  }
}

watch(() => workspace.dirtyVersion, () => { /* 外部刷新由 load 手动触发，避免丢失未提交编辑 */ });
watch(() => route.params.name, load);
onMounted(load);
</script>

<template>
  <div class="sm-page">
    <div class="page-head">
      <button class="back-btn" @click="router.push(`/entity/${name}?tab=state`)">← {{ name }}</button>
      <h1>状态机编辑器 · {{ name }}</h1>
      <p>拖拽节点/连线编辑；改动先本地校验（红点），应用时经 DiffConfirmModal 无损写回 Transitions 表格</p>
      <div class="spacer"></div>
      <span v-if="validationIssues.length" class="chip r">校验问题 {{ validationIssues.length }}</span>
      <span v-else class="chip g">本地校验通过 ✓</span>
    </div>

    <div v-if="error" class="card card-pad">{{ error }}</div>
    <div v-else-if="loading" class="card card-pad empty-note">加载状态机…</div>
    <div v-else class="sm-layout">
      <div class="card canvas-card">
        <div class="toolbar">
          <NButton size="tiny" secondary :loading="layoutBusy" @click="autoLayout">自动布局</NButton>
          <NButton size="tiny" secondary @click="fitCanvas">缩放适配</NButton>
          <NButton size="tiny" secondary @click="zoomIn">＋</NButton>
          <NButton size="tiny" secondary @click="zoomOut">－</NButton>
          <span class="sep"></span>
          <NInput v-model:value="newStateName" size="tiny" placeholder="新状态名" style="width: 120px" @keyup.enter="addState" />
          <NButton size="tiny" type="primary" secondary @click="addState">+ 新增状态</NButton>
          <span class="sep"></span>
          <NButton size="tiny" secondary @click="exportTab = 'mermaid'; exportShow = true">导出 Mermaid</NButton>
          <NButton size="tiny" secondary @click="exportTab = 'matrix'; exportShow = true">转移矩阵</NButton>
          <div class="spacer"></div>
          <NButton size="small" type="primary" @click="applyToSpec">应用到规格（diff 确认）</NButton>
        </div>
        <div class="canvas">
          <StateMachineGraph
            ref="graphRef"
            :states="states"
            :transitions="transitions"
            :initial="initial"
            :selected-node-id="selectedNodeId"
            :selected-edge-id="selectedEdgeId"
            :error-states="errorStateList"
            :error-edges="errorEdgeList"
            :positions="positions"
            @select-node="onSelectNode"
            @select-edge="onSelectEdge"
            @select-blank="onSelectBlank"
            @connect="onConnect"
            @node-moved="onNodeMoved"
          />
          <div class="canvas-hint">拖动节点调整位置 · 从节点边缘连接点拖到目标节点建立转移 · 选中节点/连线后在右侧编辑</div>
        </div>
      </div>

      <div class="side-panel">
        <div class="card card-pad">
          <div class="card-title"><b>属性面板</b></div>
          <template v-if="selectedNode">
            <div class="field">
              <label>状态名</label>
              <NInput :value="selectedNode.name" size="small" @update:value="renameSelectedNode" />
            </div>
            <div class="field">
              <label>状态类型</label>
              <NSelect
                size="small"
                :value="selectedNode.kind === 'final' ? 'final' : (selectedNode.kind === 'suspended' ? 'suspended' : 'normal')"
                :options="[
                  { label: '普通', value: 'normal' }, { label: '终态 final', value: 'final' }, { label: '挂起 suspended', value: 'suspended' },
                ]"
                @update:value="(v: string) => { selectedNode!.kind = v === 'normal' ? (selectedNode!.name === initial ? 'initial' : undefined) : v;  }"
              />
            </div>
            <div class="field">
              <div class="row" style="gap: 6px">
                <NButton size="tiny" :type="initial === selectedNode.name ? 'primary' : 'default'" secondary @click="setInitial">
                  {{ initial === selectedNode.name ? '当前初始态' : '设为初始态' }}
                </NButton>
                <NButton size="tiny" type="error" secondary @click="deleteSelectedNode">删除状态</NButton>
              </div>
            </div>
          </template>
          <template v-else-if="selectedTrans">
            <div class="field">
              <label>action</label>
              <NInput :value="selectedTrans.action" size="small" @update:value="editSelectedTransAction" />
              <div class="muted" style="margin-top: 3px">唯一键为 from + action；同一 action 可用于不同 from。</div>
            </div>
            <div class="field">
              <label>from → to</label>
              <div class="row" style="gap: 6px">
                <NSelect size="small" :value="selectedTrans.from" :options="stateOptions" style="flex:1" @update:value="editSelectedTransFrom" />
                <span>→</span>
                <NSelect size="small" :value="selectedTrans.to" :options="stateOptions" style="flex:1" @update:value="editSelectedTransTo" />
              </div>
            </div>
            <div class="field">
              <label>guard（守卫表达式）</label>
              <NInput :value="selectedTrans.guard ?? ''" size="small" placeholder="例如 qty <= plannedQty" @update:value="(v: string) => { selectedTrans!.guard = v.trim() || undefined;  }" />
            </div>
            <div class="field">
              <label>raises（领域事件，逗号分隔）</label>
              <NInput
                :value="(selectedTrans.raises ?? []).join(', ')"
                size="small"
                placeholder="例如 LotCompleted"
                @update:value="(v: string) => { selectedTrans!.raises = v.trim() ? v.split(/[,，]/).map(x => x.trim()).filter(Boolean) : undefined;  }"
              />
            </div>
            <NButton size="tiny" type="error" secondary @click="deleteSelectedEdge">删除此转移</NButton>
          </template>
          <div v-else class="muted">未选中节点或连线。点击画布上的状态或箭头进行编辑；也可在下方表单新增转移。</div>

          <div class="divider"></div>
          <div class="card-title"><b>新增转移</b></div>
          <div class="field"><NInput v-model:value="newTrans.action" size="small" placeholder="action（同一 from 下唯一）" /></div>
          <div class="row" style="gap: 6px; margin-bottom: 7px">
            <NSelect v-model:value="newTrans.from" size="small" :options="stateOptions" placeholder="from" style="flex: 1" />
            <span>→</span>
            <NSelect v-model:value="newTrans.to" size="small" :options="stateOptions" placeholder="to" style="flex: 1" />
          </div>
          <div class="field"><NInput v-model:value="newTrans.guard" size="small" placeholder="guard（可选）" /></div>
          <div class="field"><NInput v-model:value="newTrans.raises" size="small" placeholder="raises（逗号分隔，可选）" /></div>
          <NButton size="tiny" type="primary" secondary block @click="addTransitionFromForm">+ 添加转移</NButton>
        </div>

        <div class="card card-pad" style="margin-top: 12px">
          <div class="card-title"><b>即时校验</b><small>{{ validationIssues.length }} 条</small></div>
          <div v-if="!validationIssues.length" class="muted">无错误 / 警告：状态可达、转移端点有效、无重名</div>
          <div v-for="(v, i) in validationIssues" :key="i" class="v-item" :class="v.level">
            <span>{{ v.level === 'error' ? '✕' : '△' }}</span>
            <span>{{ v.msg }}</span>
          </div>
          <div class="divider"></div>
          <div class="row" style="gap: 6px; flex-wrap: wrap">
            <span class="chip b">初始态 {{ initial || '未设置' }}</span>
            <span class="chip">{{ states.length }} 状态</span>
            <span class="chip">{{ transitions.length }} 转移</span>
          </div>
        </div>
      </div>
    </div>

    <NModal v-model:show="exportShow" preset="card" :title="exportTab === 'mermaid' ? '导出 Mermaid' : '转移矩阵'" style="width: 680px">
      <template v-if="exportTab === 'mermaid'">
        <pre class="export-pre">{{ mermaidText }}</pre>
        <div class="row" style="justify-content: flex-end; margin-top: 10px">
          <NButton size="small" type="primary" @click="copyMermaid">复制</NButton>
        </div>
      </template>
      <template v-else>
        <table class="data-table">
          <thead><tr><th>from \ action</th><th v-for="(t, i) in transitions" :key="edgeKeys[i]">{{ t.action }}<div class="muted">{{ t.from }} → {{ t.to }}</div></th></tr></thead>
          <tbody>
            <tr v-for="s in states" :key="s.name">
              <th>{{ s.name }}{{ s.name === initial ? '（初始）' : '' }}</th>
              <td v-for="(t, i) in transitions" :key="edgeKeys[i]">{{ t.from === s.name ? '●' : '' }}</td>
            </tr>
          </tbody>
        </table>
      </template>
    </NModal>

    <DiffConfirmModal v-model:show="previewShow" :preview="preview" :loading="committing" @confirm="confirmCommit" />
  </div>
</template>

<style scoped>
.back-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
.sm-layout { display: grid; grid-template-columns: minmax(0, 1fr) 310px; gap: 14px; align-items: start; }
.canvas-card { overflow: hidden; }
.toolbar { display: flex; align-items: center; gap: 7px; padding: 9px 11px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.toolbar .sep { width: 1px; height: 16px; background: var(--line); margin: 0 2px; }
.canvas { position: relative; height: calc(100vh - 250px); min-height: 460px; background: radial-gradient(circle, #EDF0F5 1px, transparent 1px); background-size: 18px 18px; }
.canvas-hint { position: absolute; left: 10px; bottom: 8px; z-index: 3; font-size: 10.5px; color: var(--t3); background: rgba(255,255,255,.86); padding: 2px 7px; border-radius: 4px; pointer-events: none; }
.side-panel { min-width: 0; }
.field { margin-bottom: 8px; }
.field label { display: block; font-size: 10.5px; color: var(--t3); margin-bottom: 3px; }
.v-item { display: flex; gap: 6px; font-size: 11.5px; line-height: 1.55; padding: 3px 0; }
.v-item.error { color: #B23850; }
.v-item.warn { color: #9A5B00; }
.export-pre { background: #F7F8FA; border-radius: 6px; padding: 10px; font-size: 12px; font-family: Consolas, monospace; white-space: pre-wrap; margin: 0; }
@media (max-width: 1180px) {
  .sm-layout { grid-template-columns: 1fr; }
  .canvas { height: 420px; }
}
</style>
