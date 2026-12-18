<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { VueFlow, MarkerType } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import { NButton, NInput, NModal, NSelect } from 'naive-ui';
import { apiGet, apiPost } from '@/api/client';
import { workspace } from '@/stores/workspace';
import DiffConfirmModal from '@/components/DiffConfirmModal.vue';
import { layoutGraph } from '@/utils/graphLayout';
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

const nodes = ref<any[]>([]);
const edges = ref<any[]>([]);
const positions = reactive<Record<string, { x: number; y: number }>>({});
const selectedNodeId = ref<string | null>(null);
const selectedEdgeId = ref<string | null>(null);
const layoutBusy = ref(false);

const preview = ref<any | null>(null);
const previewShow = ref(false);
const committing = ref(false);
const exportShow = ref(false);
const exportTab = ref<'mermaid' | 'matrix'>('mermaid');

// 新增转移 / 状态表单
const newStateName = ref('');
const newTrans = reactive({ action: '', from: '', to: '', guard: '', raises: '' });

const validationIssues = computed(() => {
  const out: { level: 'error' | 'warn'; msg: string; ref?: string; kind?: 'state' | 'edge' }[] = [];
  const seen = new Set<string>();
  for (const s of states.value) {
    if (seen.has(s.name)) out.push({ level: 'error', msg: `重名状态：${s.name}（R-DUP-01）`, ref: s.name, kind: 'state' });
    seen.add(s.name);
  }
  const actionSeen = new Set<string>();
  for (const t of transitions.value) {
    if (actionSeen.has(t.action)) out.push({ level: 'error', msg: `重名转移：${t.action}（R-DUP-01）`, ref: t.action, kind: 'edge' });
    actionSeen.add(t.action);
    if (!seen.has(t.from)) out.push({ level: 'error', msg: `${t.action}: from 状态不存在（${t.from}）（R-STATE-01）`, ref: t.action, kind: 'edge' });
    if (!seen.has(t.to)) out.push({ level: 'error', msg: `${t.action}: to 状态不存在（${t.to}）（R-STATE-01）`, ref: t.action, kind: 'edge' });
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
const errorEdgeActions = computed(() => new Set(validationIssues.value.filter(i => i.kind === 'edge' && i.ref).map(i => i.ref!)));

const paneRef = ref<any>(null);
function onPaneReady(pane: any) {
  paneRef.value = pane;
  setTimeout(() => { try { pane.fitView({ padding: 0.2 }); } catch { /* ignore */ } }, 60);
}
function fitCanvas() { try { paneRef.value?.fitView({ padding: 0.2 }); } catch { /* ignore */ } }
function zoomIn() { try { paneRef.value?.zoomIn({ duration: 150 }); } catch { /* ignore */ } }
function zoomOut() { try { paneRef.value?.zoomOut({ duration: 150 }); } catch { /* ignore */ } }

const selectedNode = computed(() => states.value.find(s => s.name === selectedNodeId.value));
const selectedTrans = computed(() => transitions.value.find(t => t.action === selectedEdgeId.value));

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

function buildGraphElements() {
  nodes.value = states.value.map(s => {
    const isInitial = s.name === initial.value;
    const isFinal = s.kind === 'final';
    const isErr = errorStateNames.value.has(s.name);
    const isSel = selectedNodeId.value === s.name;
    return {
      id: s.name,
      position: positions[s.name] ?? { x: 0, y: 0 },
      data: { label: s.name },
      label: s.name,
      style: {
        width: '148px',
        borderRadius: '22px',
        border: `${isSel ? 2.5 : 1.5}px ${isErr ? 'dashed' : 'solid'} ${isErr ? 'var(--orange)' : (isSel ? 'var(--blue)' : (isFinal ? 'var(--green)' : (isInitial ? 'var(--blue)' : '#C5CCDB')))}`,
        background: isErr ? '#FFF7EC' : (isFinal ? '#F2FBF6' : (isInitial ? '#F2F7FF' : '#fff')),
        color: '#1F2329',
        fontSize: '12px',
        fontWeight: 600,
        boxShadow: isSel ? '0 0 0 3px rgba(43,127,255,.16)' : '0 1px 3px rgba(20,30,60,.07)',
      },
    };
  });
  edges.value = transitions.value.map(t => {
    const isErr = errorEdgeActions.value.has(t.action);
    const isSel = selectedEdgeId.value === t.action;
    const color = isErr ? '#D03050' : (isSel ? '#2B7FFF' : '#7D8AA5');
    return {
      id: t.action,
      source: t.from,
      target: t.to,
      label: `${t.action}${t.guard ? ' [' + t.guard + ']' : ''}`,
      data: { action: t.action },
      type: 'default',
      animated: isSel,
      style: { stroke: color, strokeWidth: isSel ? 2.4 : 1.6, strokeDasharray: isErr ? '5 4' : undefined },
      labelStyle: { fill: color, fontSize: 10.5, fontWeight: 600 },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 },
    };
  });
}

async function autoLayout() {
  layoutBusy.value = true;
  try {
    const pos = await layoutGraph(
      states.value.map(s => ({ id: s.name, width: 148, height: 44 })),
      transitions.value.map((t, i) => ({ id: `${t.action}-${i}`, source: t.from, target: t.to })),
      { direction: 'RIGHT', spacing: 52 },
    );
    for (const [k, v] of Object.entries(pos)) positions[k] = v;
  } finally {
    layoutBusy.value = false;
  }
  buildGraphElements();
}

function onNodeClick(ev: any) {
  selectedNodeId.value = ev?.node?.id ?? null;
  selectedEdgeId.value = null;
  buildGraphElements();
}
function onEdgeClick(ev: any) {
  selectedEdgeId.value = ev?.edge?.id ?? null;
  selectedNodeId.value = null;
  buildGraphElements();
}
function onPaneClick() {
  selectedNodeId.value = null;
  selectedEdgeId.value = null;
  buildGraphElements();
}

function uniqueAction(): string {
  let i = 1;
  while (transitions.value.some(t => t.action === `Action${i}`)) i++;
  return `Action${i}`;
}
function onConnect(conn: any) {
  if (!conn?.source || !conn?.target) return;
  const action = uniqueAction();
  transitions.value.push({ action, from: conn.source, to: conn.target, guard: undefined, raises: undefined });
  selectedEdgeId.value = action;
  selectedNodeId.value = null;
  buildGraphElements();
  message.info(`已创建转移 ${action}：${conn.source} → ${conn.target}，可在右侧编辑 guard/raises`);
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
  buildGraphElements();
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
  buildGraphElements();
}
function setInitial() {
  if (!selectedNode.value) return;
  initial.value = selectedNode.value.name;
  const s = states.value.find(x => x.name === initial.value);
  if (s && !s.kind) s.kind = 'initial';
  buildGraphElements();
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
  buildGraphElements();
}
function deleteSelectedEdge() {
  if (!selectedTrans.value) return;
  const action = selectedTrans.value.action;
  transitions.value = transitions.value.filter(t => t.action !== action);
  selectedEdgeId.value = null;
  buildGraphElements();
}

function addTransitionFromForm() {
  const f = newTrans;
  if (!f.action.trim() || !f.from || !f.to) { message.warning('action / from / to 必填'); return; }
  if (transitions.value.some(t => t.action === f.action.trim())) { message.warning('action 重名'); return; }
  transitions.value.push({
    action: f.action.trim(), from: f.from, to: f.to,
    guard: f.guard.trim() || undefined,
    raises: f.raises.trim() ? f.raises.split(/[,，]/).map(s => s.trim()).filter(Boolean) : undefined,
  });
  selectedEdgeId.value = f.action.trim();
  selectedNodeId.value = null;
  f.action = ''; f.guard = ''; f.raises = '';
  buildGraphElements();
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
watch(nodes, (ns) => {
  for (const n of ns ?? []) if (n.position) positions[n.id] = { x: n.position.x, y: n.position.y };
}, { deep: true });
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
          <NButton size="tiny" secondary :loading="layoutBusy" @click="autoLayout">自动布局（elkjs）</NButton>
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
          <VueFlow
            v-model:nodes="nodes"
            v-model:edges="edges"
            :nodes-connectable="true"
            :elements-selectable="true"
            :fit-view-on-init="false"
            :min-zoom="0.3"
            :max-zoom="1.8"
            @node-click="onNodeClick"
            @edge-click="onEdgeClick"
            @pane-click="onPaneClick"
            @connect="onConnect"
            @pane-ready="onPaneReady"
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
                @update:value="(v: string) => { selectedNode!.kind = v === 'normal' ? (selectedNode!.name === initial ? 'initial' : undefined) : v; buildGraphElements(); }"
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
              <NInput :value="selectedTrans.action" size="small" @update:value="(v: string) => { const old = selectedTrans!.action; if (!v.trim()) return; if (transitions.some(t => t.action === v.trim() && t !== selectedTrans)) { message.warning('action 重名'); return; } selectedTrans!.action = v.trim(); selectedEdgeId = v.trim(); void old; buildGraphElements(); }" />
            </div>
            <div class="field">
              <label>from → to</label>
              <div class="row" style="gap: 6px">
                <NSelect size="small" :value="selectedTrans.from" :options="stateOptions" style="flex:1" @update:value="(v: string) => { selectedTrans!.from = v; buildGraphElements(); }" />
                <span>→</span>
                <NSelect size="small" :value="selectedTrans.to" :options="stateOptions" style="flex:1" @update:value="(v: string) => { selectedTrans!.to = v; buildGraphElements(); }" />
              </div>
            </div>
            <div class="field">
              <label>guard（守卫表达式）</label>
              <NInput :value="selectedTrans.guard ?? ''" size="small" placeholder="例如 qty <= plannedQty" @update:value="(v: string) => { selectedTrans!.guard = v.trim() || undefined; buildGraphElements(); }" />
            </div>
            <div class="field">
              <label>raises（领域事件，逗号分隔）</label>
              <NInput
                :value="(selectedTrans.raises ?? []).join(', ')"
                size="small"
                placeholder="例如 LotCompleted"
                @update:value="(v: string) => { selectedTrans!.raises = v.trim() ? v.split(/[,，]/).map(x => x.trim()).filter(Boolean) : undefined; buildGraphElements(); }"
              />
            </div>
            <NButton size="tiny" type="error" secondary @click="deleteSelectedEdge">删除此转移</NButton>
          </template>
          <div v-else class="muted">未选中节点或连线。点击画布上的状态或箭头进行编辑；也可在下方表单新增转移。</div>

          <div class="divider"></div>
          <div class="card-title"><b>新增转移</b></div>
          <div class="field"><NInput v-model:value="newTrans.action" size="small" placeholder="action（唯一）" /></div>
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
          <thead><tr><th>from \ action</th><th v-for="t in transitions" :key="t.action">{{ t.action }}<div class="muted">→ {{ t.to }}</div></th></tr></thead>
          <tbody>
            <tr v-for="s in states" :key="s.name">
              <th>{{ s.name }}{{ s.name === initial ? '（初始）' : '' }}</th>
              <td v-for="t in transitions" :key="t.action">{{ t.from === s.name ? '●' : '' }}</td>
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
.canvas :deep(.vue-flow) { background: transparent; }
.canvas-hint { position: absolute; left: 10px; bottom: 8px; font-size: 10.5px; color: var(--t3); background: rgba(255,255,255,.86); padding: 2px 7px; border-radius: 4px; pointer-events: none; }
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
