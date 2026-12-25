<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Graph } from '@antv/x6';
import { register } from '@antv/x6-vue-shape';
import SchemaTableNode from '@/components/SchemaTableNode.vue';
import { apiDelete, apiGet, apiPut } from '@/api/client';
import { layoutGraph } from '@/utils/graphLayout';

interface SchemaColumn { name: string; type: string; primaryKey: boolean; foreignKey: boolean; nullable: boolean }
interface SchemaModel {
  name: string; table: string; schema?: string; mapsTo?: string; context?: string;
  kind?: string; columns: SchemaColumn[];
}
interface SchemaRelation {
  id: string; from: string; to: string; column: string; refColumn: string; refKind: string;
}
interface Point { x: number; y: number }
interface LayoutData {
  version?: number;
  scope?: string;
  updatedAt?: string;
  nodes?: Record<string, Point>;
  edges?: Record<string, any>;
}

const props = defineProps<{
  models: SchemaModel[];
  relations: SchemaRelation[];
  colors: Record<string, string>;
}>();
const emit = defineEmits<{ (e: 'node-click', model: SchemaModel): void }>();

register({ shape: 'steamer-schema-table', component: SchemaTableNode });

const NODE_W = 264;
const NODE_H_MIN = 64;
let graph: Graph | null = null;

const containerRef = ref<HTMLDivElement | null>(null);
const loadingLayout = ref(true);
const fallbackNotice = ref('');
const dirty = ref(false);
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle');
const saveLabel = ref('');

let layoutLoaded = false;
let layoutCache: LayoutData = { version: 1, scope: 'schema', nodes: {}, edges: {} };
let pendingNodes: Record<string, Point> = {};
let renderedKey = '';
let rebuildSeq = 0;
let lastMovedAt = 0;
let applying = false;
let savedTimer: ReturnType<typeof setTimeout> | null = null;

function nodeHeight(m: SchemaModel): number {
  return Math.max(NODE_H_MIN, 64 + (m.columns?.length ?? 0) * 19);
}

function validPoint(p: any): p is Point {
  return !!p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y);
}

async function computeAutoLayout(models: SchemaModel[], edges: { id: string; source: string; target: string }[]): Promise<Record<string, Point>> {
  if (!models.length) return {};
  let pos: Record<string, Point> = {};
  try {
    pos = await layoutGraph(
      models.map(m => ({ id: m.name, width: NODE_W, height: nodeHeight(m) })),
      edges,
      { algorithm: 'layered', direction: 'RIGHT', spacing: 60, layerSpacing: 120 },
    );
  } catch { pos = {}; }
  const out: Record<string, Point> = {};
  models.forEach((m, i) => {
    out[m.name] = validPoint(pos[m.name]) ? pos[m.name] : { x: (i % 3) * 320, y: Math.floor(i / 3) * 260 };
  });
  return out;
}

function makePropsKey(models: SchemaModel[], relations: SchemaRelation[]): string {
  return JSON.stringify({
    models: models.map(m => [m.name, m.table, m.schema ?? '', m.context ?? '', m.columns.map(c => `${c.name}:${c.type}:${c.primaryKey}:${c.foreignKey}`)]),
    relations: relations.map(r => [r.id, r.from, r.to, r.column, r.refKind]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    colors: props.colors,
  });
}

function buildCells(positions: Record<string, Point>) {
  const nodes = props.models.map(m => {
    const h = nodeHeight(m);
    const p = validPoint(positions[m.name]) ? positions[m.name] : { x: 0, y: 0 };
    const ctx = m.context ?? '未归属';
    return {
      id: m.name,
      shape: 'steamer-schema-table',
      x: p.x,
      y: p.y,
      width: NODE_W,
      height: h,
      data: { model: m, context: ctx, color: props.colors[ctx] ?? '#6B7280' },
    };
  });
  const edges = props.relations.map(r => {
    const physical = r.refKind === 'physical';
    const color = physical ? '#2B7FFF' : '#F0A020';
    const line: any = {
      stroke: color,
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      targetMarker: { name: 'classic', size: 7 },
    };
    if (!physical) line.strokeDasharray = '5 4';
    return {
      id: `er:${r.id}`,
      source: r.from,
      target: r.to,
      router: { name: 'manhattan', args: { padding: 16, step: 12 } },
      connector: { name: 'rounded', args: { radius: 8 } },
      attrs: { line },
      labels: [{
        attrs: {
          label: {
            text: `${r.column} · N:1${physical ? '' : ' · logical'}`,
            fill: physical ? '#1E56B3' : '#8A5200',
            fontSize: 9.5,
            fontWeight: 600,
            fontFamily: 'ui-monospace, Consolas, monospace',
            textAnchor: 'middle',
            textVerticalAnchor: 'middle',
          },
          body: {
            fill: '#FFFFFF',
            stroke: physical ? '#CFE0FF' : '#FFE2B8',
            strokeWidth: 1,
            rx: 5,
            ry: 5,
            refWidth: '120%',
            refHeight: '160%',
            refX: '-10%',
            refY: '-30%',
          },
        },
        position: { distance: 0.5, options: { ensureLegibility: true } },
      }],
      data: { relation: r },
    };
  });
  return { nodes, edges };
}

function fitGraph() {
  if (!graph) return;
  requestAnimationFrame(() => {
    try { graph?.zoomToFit({ padding: 36, maxScale: 1 }); } catch { /* ignore */ }
  });
}

function applyPositions(positions: Record<string, Point>) {
  if (!graph) return;
  applying = true;
  try {
    for (const m of props.models) {
      const p = positions[m.name];
      if (!p) continue;
      const cell: any = graph.getCellById(m.name);
      if (cell) cell.position(p.x, p.y);
    }
  } finally {
    applying = false;
  }
  fitGraph();
}

function createGraphInstance() {
  if (!containerRef.value) return;
  const g = new Graph({
    container: containerRef.value,
    autoResize: true,
    background: { color: 'transparent' },
    panning: { enabled: true, eventTypes: ['leftMouseDown'] },
    mousewheel: { enabled: true, minScale: 0.3, maxScale: 1.6, zoomAtMousePosition: true },
    interacting: {
      nodeMovable: true,
      edgeMovable: false,
      edgeLabelMovable: false,
      vertexMovable: false,
      vertexAddable: false,
      arrowheadMovable: false,
    },
  });
  graph = g;
  g.on('node:moved', ({ node }: any) => {
    if (applying) return;
    lastMovedAt = Date.now();
    const pos = node.position();
    pendingNodes = { ...pendingNodes, [node.id]: { x: pos.x, y: pos.y } };
    dirty.value = true;
    if (saveState.value === 'saved' || saveState.value === 'error') saveState.value = 'idle';
  });
  g.on('node:click', ({ node }: any) => {
    if (Date.now() - lastMovedAt < 250) return;
    const m = props.models.find(x => x.name === node.id);
    if (m) emit('node-click', m);
  });
}

function disposeGraph() {
  graph?.dispose();
  graph = null;
  if (containerRef.value) containerRef.value.innerHTML = '';
}

async function rebuild() {
  if (!graph) return;
  const seq = ++rebuildSeq;
  if (!layoutLoaded) {
    loadingLayout.value = true;
    try {
      const data = await apiGet<LayoutData>('/api/layout/schema');
      layoutCache = data && typeof data === 'object' ? data : {};
    } catch {
      layoutCache = {};
    }
    layoutLoaded = true;
    loadingLayout.value = false;
    if (seq !== rebuildSeq) return;
  }

  const visible = props.models ?? [];
  const visibleRel = (props.relations ?? []).filter(r =>
    visible.some(m => m.name === r.from) && visible.some(m => m.name === r.to));
  const stored = layoutCache.nodes ?? {};
  const hasStored = Object.keys(stored).length > 0;
  const missing = visible.filter(m => !validPoint(stored[m.name]));
  const layoutEdges = visibleRel.map(r => ({ id: `er:${r.id}`, source: r.from, target: r.to }));

  let positions: Record<string, Point>;
  if (!hasStored) {
    positions = await computeAutoLayout(visible, layoutEdges);
    if (seq !== rebuildSeq) return;
    fallbackNotice.value = '';
  } else if (missing.length > 0) {
    const auto = await computeAutoLayout(visible, layoutEdges);
    if (seq !== rebuildSeq) return;
    positions = {};
    for (const m of visible) {
      positions[m.name] = validPoint(stored[m.name]) ? stored[m.name] : auto[m.name];
    }
    fallbackNotice.value = `部分模型（${missing.length} 个）缺少已保存坐标，已自动填充`;
  } else {
    positions = {};
    for (const m of visible) positions[m.name] = stored[m.name];
    fallbackNotice.value = '';
  }

  const nextKey = makePropsKey(visible, visibleRel);
  if (graph && nextKey === renderedKey) {
    if (dirty.value) return;
    applyPositions(positions);
    return;
  }
  disposeGraph();
  createGraphInstance();
  if (!graph) return;
  const { nodes, edges } = buildCells(positions);
  graph.addNodes(nodes);
  graph.addEdges(edges);
  renderedKey = nextKey;
  fitGraph();
}

async function saveLayout() {
  if (!dirty.value || saveState.value === 'saving') return;
  const snapshot = { ...pendingNodes };
  if (!Object.keys(snapshot).length) {
    dirty.value = false;
    return;
  }
  saveState.value = 'saving';
  if (savedTimer) { clearTimeout(savedTimer); savedTimer = null; }
  try {
    const res = await apiPut<{ ok: boolean; layout: LayoutData }>('/api/layout/schema', { nodes: snapshot });
    for (const [id, pt] of Object.entries(snapshot)) {
      const cur = pendingNodes[id];
      if (cur && cur.x === pt.x && cur.y === pt.y) delete pendingNodes[id];
    }
    layoutCache = res?.layout ?? {
      ...layoutCache,
      version: 1,
      scope: 'schema',
      nodes: { ...(layoutCache.nodes ?? {}), ...snapshot },
    };
    if (Object.keys(pendingNodes).length) {
      dirty.value = true;
      saveState.value = 'idle';
    } else {
      dirty.value = false;
      saveState.value = 'saved';
      savedTimer = setTimeout(() => {
        if (saveState.value === 'saved') saveState.value = 'idle';
      }, 1800);
    }
  } catch {
    saveState.value = 'error';
  }
}

async function resetLayout() {
  if (!graph) return;
  pendingNodes = {};
  dirty.value = false;
  saveState.value = 'idle';
  if (savedTimer) { clearTimeout(savedTimer); savedTimer = null; }
  try {
    await apiDelete('/api/layout/schema');
    layoutCache = { version: 1, scope: 'schema', nodes: {}, edges: {} };
    fallbackNotice.value = '';
    await rebuild();
  } catch {
    saveState.value = 'error';
  }
}

function zoomIn() { graph?.zoom(1.2, { minScale: 0.3, maxScale: 1.6 }); }
function zoomOut() { graph?.zoom(1 / 1.2, { minScale: 0.3, maxScale: 1.6 }); }
function zoomFit() { fitGraph(); }

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return;
  e.preventDefault();
  e.returnValue = '';
}

watch(saveState, s => {
  saveLabel.value = s === 'saving'
    ? '保存布局中…'
    : s === 'saved'
      ? '布局已保存'
      : s === 'error'
        ? '布局保存失败，请重试'
        : '';
});

onMounted(async () => {
  if (!containerRef.value) return;
  createGraphInstance();
  window.addEventListener('beforeunload', onBeforeUnload);
  await rebuild();
});

watch(
  () => [props.models, props.relations, props.colors],
  () => { void rebuild(); },
  { deep: false },
);

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload);
  if (savedTimer) clearTimeout(savedTimer);
  rebuildSeq++;
  disposeGraph();
});
</script>

<template>
  <div class="er-graph">
    <div class="canvas-area">
      <div ref="containerRef" class="x6-canvas"></div>
      <div v-if="loadingLayout" class="canvas-mask">布局加载中…</div>
      <div class="status-stack">
        <div v-if="fallbackNotice" class="layout-notice">{{ fallbackNotice }}</div>
        <div v-else-if="dirty && saveState !== 'saving'" class="dirty-notice">布局已修改，请点击「保存布局」</div>
      </div>
      <div class="graph-actions">
        <button
          class="save-btn"
          :class="{ dirty }"
          :disabled="!dirty || saveState === 'saving'"
          title="保存当前 ER 图布局"
          @click="saveLayout"
        >{{ saveState === 'saving' ? '保存中…' : '保存布局' }}</button>
        <div class="tool-row">
          <button title="放大" @click="zoomIn">＋</button>
          <button title="缩小" @click="zoomOut">－</button>
          <button title="适配视图" @click="zoomFit">⤢</button>
          <button title="重置为自动布局" @click="resetLayout">↺</button>
        </div>
      </div>
      <div v-if="saveLabel" class="save-status" :class="saveState">{{ saveLabel }}</div>
      <div class="graph-hint">拖拽表卡片调整布局后点击「保存布局」 · 滚轮缩放 · 拖拽空白平移 · 点击表卡片跳转映射实体</div>
    </div>
  </div>
</template>

<style scoped>
.er-graph { display: flex; height: 100%; min-height: 540px; }
.canvas-area { position: relative; flex: 1; min-width: 0; height: 100%; overflow: hidden; }
.x6-canvas {
  width: 100%;
  height: 100%;
  background: radial-gradient(circle, #E9EDF4 1px, transparent 1px);
  background-size: 18px 18px;
}
.x6-canvas :deep(.x6-node) { cursor: pointer; }
.x6-canvas :deep(.x6-edge) { cursor: default; }
.canvas-mask {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(255, 255, 255, .7); color: var(--t2); font-size: 12px; z-index: 4;
}
.status-stack { position: absolute; left: 12px; top: 12px; z-index: 3; max-width: 56%; display: flex; flex-direction: column; gap: 6px; }
.layout-notice {
  font-size: 11px; color: #8A5200; background: #FFF7E8; border: 1px solid #FFE2B8;
  padding: 3px 9px; border-radius: 6px;
}
.dirty-notice {
  font-size: 11px; color: #1E56B3; background: #EFF5FF; border: 1px solid #CFE0FF;
  padding: 3px 9px; border-radius: 6px;
}
.graph-actions {
  position: absolute; top: 12px; right: 12px; z-index: 5;
  display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
}
.save-btn {
  height: 28px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px;
  background: #fff; color: var(--t2); font-size: 11.5px; font-weight: 600; cursor: pointer;
  box-shadow: 0 1px 3px rgba(20, 30, 60, .08);
}
.save-btn.dirty { background: var(--blue); border-color: var(--blue); color: #fff; }
.save-btn:disabled { opacity: .55; cursor: not-allowed; }
.save-btn.dirty:disabled { opacity: .75; cursor: default; }
.tool-row { display: flex; gap: 4px; }
.tool-row button {
  width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 6px; background: #fff; color: var(--t1);
  font-size: 14px; line-height: 1; cursor: pointer; box-shadow: 0 1px 3px rgba(20, 30, 60, .08);
}
.tool-row button:hover { border-color: #C7D6F5; color: var(--blue); background: #FAFBFD; }
.graph-hint {
  position: absolute; left: 12px; bottom: 10px; z-index: 3;
  font-size: 10.5px; color: var(--t3); background: rgba(255, 255, 255, .88);
  padding: 2px 8px; border-radius: 999px; pointer-events: none;
}
.save-status {
  position: absolute; right: 12px; bottom: 10px; z-index: 3;
  font-size: 10.5px; color: var(--t2); background: rgba(255, 255, 255, .9);
  padding: 2px 8px; border-radius: 4px; border: 1px solid var(--line);
}
.save-status.error { color: var(--red); border-color: #F5C2C7; background: #FDECEF; }
.save-status.saved { color: #148049; border-color: #BFE8D0; background: #E7F7EE; }
</style>
