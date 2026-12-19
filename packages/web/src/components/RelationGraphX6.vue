<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { Graph } from '@antv/x6';
import { register } from '@antv/x6-vue-shape';
import EntityNode from '@/components/EntityNode.vue';
import RelationCard, { type RelationCardData, type RelationCardRow } from '@/components/RelationCard.vue';
import { apiDelete, apiGet, apiPut } from '@/api/client';
import { layoutGraph } from '@/utils/graphLayout';

interface RelNode { id: string; name: string; context?: string; stale?: boolean }
interface RelEdge { id: string; from: string; to: string; kind: string; field?: string }
interface Point { x: number; y: number }
interface LayoutData {
  version?: number;
  scope?: string;
  updatedAt?: string;
  nodes?: Record<string, Point>;
  edges?: Record<string, any>;
}
interface Bundle {
  edgeId: string;
  a: string;
  b: string;
  hasAB: boolean;
  hasBA: boolean;
  color: string;
  dash?: string;
  card: RelationCardData;
}

const props = defineProps<{
  nodes: RelNode[];
  edges: RelEdge[];
  colors: Record<string, string>;
}>();
const emit = defineEmits<{ (e: 'node-click', id: string): void }>();

const NODE_W = 176;
const NODE_H = 60;

register({ shape: 'steamer-entity', component: EntityNode });

const KIND_META: Record<string, {
  label: string;
  color: string;
  dash?: string;
  lineStyle: 'solid' | 'dashed' | 'dotted';
}> = {
  'logical-fk': { label: '逻辑外键', color: '#2B7FFF', lineStyle: 'solid' },
  'aggregate-ref': { label: '聚合引用', color: '#18A058', dash: '6 4', lineStyle: 'dashed' },
  bindsTo: { label: 'bindsTo', color: '#6B4DC4', dash: '2 4', lineStyle: 'dotted' },
};

const containerRef = ref<HTMLDivElement | null>(null);
const loadingLayout = ref(true);
const fallbackNotice = ref('');
const dirty = ref(false);
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle');
const fallbackMode = ref(false);
const bundleViews = ref<Bundle[]>([]);
const activeBundleId = ref('');
const saveLabel = ref('');

let graph: Graph | null = null;
let layoutLoaded = false;
let layoutCache: LayoutData = { version: 1, scope: 'relations', nodes: {}, edges: {} };
let pendingNodes: Record<string, Point> = {};
let renderedKey = '';
let rebuildSeq = 0;
let lastMovedAt = 0;
let applying = false;
let savedTimer: ReturnType<typeof setTimeout> | null = null;

function validPoint(p: any): p is Point {
  return !!p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function shortField(kind: string, field?: string): string {
  if (!field) return '';
  if (kind === 'bindsTo') {
    const base = field.split('/').pop() ?? field;
    return base.replace(/\.detail\.md$/, '');
  }
  return field;
}

function buildBundles(nodes: RelNode[], edges: RelEdge[]): Bundle[] {
  const names = new Map(nodes.map(n => [n.id, n.name]));
  const groups = new Map<string, RelEdge[]>();
  for (const e of edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    const key = e.from < e.to ? `${e.from}\u0000${e.to}` : `${e.to}\u0000${e.from}`;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }

  const out: Bundle[] = [];
  for (const pairKey of [...groups.keys()].sort()) {
    const relations = groups.get(pairKey)!;
    const [a, b] = pairKey.split('\u0000');
    const hasAB = relations.some(e => e.from === a && e.to === b);
    const hasBA = relations.some(e => e.from === b && e.to === a);
    const bidirectional = hasAB && hasBA;
    const nameA = names.get(a) ?? a;
    const nameB = names.get(b) ?? b;
    const title = bidirectional
      ? `${nameA} ⇄ ${nameB}`
      : hasAB
        ? `${nameA} → ${nameB}`
        : `${nameB} → ${nameA}`;
    const sorted = [...relations].sort((x, y) =>
      `${x.from}→${x.to}|${x.kind}|${x.field ?? ''}|${x.id}`
        .localeCompare(`${y.from}→${y.to}|${y.kind}|${y.field ?? ''}|${y.id}`));
    const rows: RelationCardRow[] = sorted.map(e => {
      const meta = KIND_META[e.kind] ?? { label: e.kind, color: '#7C8AA5', lineStyle: 'solid' as const };
      return {
        dir: bidirectional ? (e.from === a ? '→' : '←') : undefined,
        kindLabel: meta.label,
        field: shortField(e.kind, e.field),
        fullField: e.field,
        color: meta.color,
        lineStyle: meta.lineStyle,
      };
    });
    const kinds = new Set(relations.map(e => e.kind));
    const singleKind = kinds.size === 1 ? (KIND_META[relations[0].kind] ?? null) : null;
    out.push({
      edgeId: `__pair__:${a}|${b}`,
      a,
      b,
      hasAB,
      hasBA,
      color: singleKind?.color ?? '#7C8AA5',
      dash: singleKind?.dash,
      card: {
        id: `__pair__:${a}|${b}`,
        title,
        rows,
      },
    });
  }
  return out;
}

function layoutEndpoints(b: Bundle): { source: string; target: string } {
  if (b.hasAB && !b.hasBA) return { source: b.a, target: b.b };
  if (b.hasBA && !b.hasAB) return { source: b.b, target: b.a };
  return { source: b.a, target: b.b };
}

async function computeAutoLayout(nodes: RelNode[], bundles: Bundle[]): Promise<Record<string, Point>> {
  if (!nodes.length) return {};
  let pos: Record<string, Point> = {};
  try {
    const layoutEdges = bundles.map(b => {
      const ep = layoutEndpoints(b);
      return { id: b.edgeId, source: ep.source, target: ep.target };
    });
    pos = await layoutGraph(
      nodes.map(n => ({ id: n.id, width: NODE_W, height: NODE_H })),
      layoutEdges,
      { algorithm: 'stress', spacing: 96, edgeLength: 230 },
    );
  } catch { pos = {}; }
  const out: Record<string, Point> = {};
  nodes.forEach((n, i) => {
    out[n.id] = validPoint(pos[n.id]) ? pos[n.id] : { x: (i % 3) * 240, y: Math.floor(i / 3) * 150 };
  });
  return out;
}

function readPositions(): Record<string, Point> {
  const out: Record<string, Point> = {};
  if (!graph) return out;
  for (const n of props.nodes) {
    const cell: any = graph.getCellById(n.id);
    if (cell) {
      const p = cell.position();
      out[n.id] = { x: p.x, y: p.y };
    }
  }
  return out;
}

function makePropsKey(nodes: RelNode[], edges: RelEdge[]): string {
  return JSON.stringify({
    nodes: nodes.map(n => [n.id, n.name, n.context ?? '', !!n.stale, props.colors[n.context ?? '未归属'] ?? '#6B7280']),
    edges: [...edges]
      .map(e => [e.id, e.from, e.to, e.kind, e.field ?? ''])
      .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
  });
}

function buildCells(positions: Record<string, Point>, bundles: Bundle[]) {
  const nodes = (props.nodes ?? []).map(n => ({
    id: n.id,
    shape: 'steamer-entity',
    x: positions[n.id].x,
    y: positions[n.id].y,
    width: NODE_W,
    height: NODE_H,
    data: {
      name: n.name,
      context: n.context ?? '未归属',
      color: props.colors[n.context ?? '未归属'] ?? '#6B7280',
      stale: !!n.stale,
    },
  }));
  const edges = bundles.map((b, index) => {
    const baseLine: any = {
      stroke: b.color,
      strokeWidth: 1.8,
      strokeLinecap: 'round',
    };
    if (b.dash) baseLine.strokeDasharray = b.dash;
    if (b.hasAB) baseLine.targetMarker = { name: 'classic', size: 7 };
    if (b.hasBA) baseLine.sourceMarker = { name: 'classic', size: 7 };
    return {
      id: b.edgeId,
      source: b.a,
      target: b.b,
      router: { name: 'manhattan', args: { padding: 14, step: 12 } },
      connector: { name: 'rounded', args: { radius: 8 } },
      attrs: { line: baseLine },
      labels: [{
        attrs: {
          label: {
            text: String(index + 1),
            fill: '#FFFFFF',
            fontSize: 10,
            fontWeight: 700,
            fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
            textAnchor: 'middle',
            textVerticalAnchor: 'middle',
          },
          body: {
            fill: '#5B6B82',
            stroke: '#FFFFFF',
            strokeWidth: 2,
            rx: 9,
            ry: 9,
            refWidth: '160%',
            refHeight: '190%',
            refX: '-30%',
            refY: '-45%',
          },
        },
        position: { distance: 0.5, options: { ensureLegibility: true } },
      }],
      data: { pair: `${b.a}|${b.b}`, index },
    };
  });
  return { nodes, edges };
}

function applyEdgeHighlight() {
  if (!graph) return;
  for (const b of bundleViews.value) {
    const cell: any = graph.getCellById(b.edgeId);
    if (!cell) continue;
    const isActive = activeBundleId.value === b.edgeId;
    const dimmed = !!activeBundleId.value && !isActive;
    cell.attr('line/strokeOpacity', dimmed ? 0.2 : 1);
    cell.attr('line/strokeWidth', isActive ? 3 : 1.8);
    const labels = cell.getLabels?.() ?? [];
    if (labels.length) {
      const body = labels[0]?.attrs?.body ?? {};
      cell.setLabelAt?.(0, {
        ...labels[0],
        attrs: {
          ...(labels[0]?.attrs ?? {}),
          body: { ...body, fill: isActive ? '#2B7FFF' : '#5B6B82' },
        },
      });
    }
  }
}

function fitGraph() {
  if (!graph) return;
  requestAnimationFrame(() => {
    try { graph?.zoomToFit({ padding: 40, maxScale: 1 }); } catch { /* ignore */ }
  });
}

function applyPositions(positions: Record<string, Point>) {
  if (!graph) return;
  applying = true;
  try {
    for (const n of props.nodes ?? []) {
      const p = positions[n.id];
      if (!p) continue;
      const cell: any = graph.getCellById(n.id);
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
    mousewheel: { enabled: true, minScale: 0.35, maxScale: 1.6, zoomAtMousePosition: true },
    interacting: {
      nodeMovable: true,
      edgeLabelMovable: false,
      edgeMovable: false,
      vertexMovable: false,
      vertexAddable: false,
      arrowheadMovable: false,
    },
  });
  graph = g;

  g.on('node:moved', ({ node }: any) => {
    if (applying) return;
    lastMovedAt = Date.now();
    markNodeMoved(node);
  });
  g.on('node:click', ({ node }: any) => {
    if (Date.now() - lastMovedAt < 250) return;
    emit('node-click', node.id);
  });
}

function disposeGraph() {
  graph?.dispose();
  graph = null;
  if (containerRef.value) containerRef.value.innerHTML = '';
}

function markNodeMoved(node: any) {
  if (fallbackMode.value) {
    // 回退自动布局后用户首次调整：记录当前可见节点的整体布局，保存后可完整恢复
    const all = readPositions();
    pendingNodes = { ...pendingNodes, ...all };
    fallbackMode.value = false;
    fallbackNotice.value = '';
  } else {
    const pos = node.position();
    pendingNodes = { ...pendingNodes, [node.id]: { x: pos.x, y: pos.y } };
  }
  dirty.value = true;
  if (saveState.value === 'saved' || saveState.value === 'error') saveState.value = 'idle';
}

async function rebuild() {
  if (!graph) return;
  const seq = ++rebuildSeq;
  if (!layoutLoaded) {
    loadingLayout.value = true;
    try {
      const data = await apiGet<LayoutData>('/api/layout/relations');
      layoutCache = data && typeof data === 'object' ? data : {};
    } catch {
      layoutCache = {};
    }
    layoutLoaded = true;
    loadingLayout.value = false;
    if (seq !== rebuildSeq) return;
  }

  const visibleNodes = props.nodes ?? [];
  const visibleEdges = props.edges ?? [];
  const stored = layoutCache.nodes ?? {};
  const hasStored = Object.keys(stored).length > 0;
  const missing = visibleNodes.filter(n => !validPoint(stored[n.id]));
  const bundles = buildBundles(visibleNodes, visibleEdges);
  bundleViews.value = bundles;

  let positions: Record<string, Point>;
  if (!hasStored) {
    const auto = await computeAutoLayout(visibleNodes, bundles);
    if (seq !== rebuildSeq) return;
    positions = auto;
    fallbackMode.value = true;
    fallbackNotice.value = '';
  } else if (missing.length > 0) {
    // 局部缺失：保留已保存节点的坐标，仅给缺少坐标的节点自动布局
    const auto = await computeAutoLayout(visibleNodes, bundles);
    if (seq !== rebuildSeq) return;
    positions = {};
    for (const n of visibleNodes) {
      positions[n.id] = validPoint(stored[n.id]) ? stored[n.id] : auto[n.id];
    }
    fallbackMode.value = true;
    fallbackNotice.value = `部分节点（${missing.length} 个）缺少已保存的坐标，已自动填充；其余节点保留已保存布局`;
  } else {
    positions = {};
    for (const n of visibleNodes) positions[n.id] = stored[n.id];
    fallbackMode.value = false;
    fallbackNotice.value = '';
  }

  const nextKey = makePropsKey(visibleNodes, visibleEdges);
  if (graph && nextKey === renderedKey) {
    // 仅布局或回退状态变化：原地更新坐标，避免 clearCells 后 Vue 节点重复渲染
    if (dirty.value) return;
    applyPositions(positions);
    return;
  }

  disposeGraph();
  createGraphInstance();
  if (!graph) return;
  const { nodes, edges } = buildCells(positions, bundles);
  graph.addNodes(nodes);
  graph.addEdges(edges);
  renderedKey = nextKey;
  applyEdgeHighlight();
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
    const res = await apiPut<{ ok: boolean; layout: LayoutData }>('/api/layout/relations', { nodes: snapshot });
    for (const [id, pt] of Object.entries(snapshot)) {
      const cur = pendingNodes[id];
      if (cur && cur.x === pt.x && cur.y === pt.y) delete pendingNodes[id];
    }
    layoutCache = res?.layout ?? {
      ...layoutCache,
      version: 1,
      scope: 'relations',
      nodes: { ...(layoutCache.nodes ?? {}), ...snapshot },
    };
    if (Object.keys(pendingNodes).length) {
      dirty.value = true;
      saveState.value = 'idle';
    } else {
      dirty.value = false;
      fallbackMode.value = false;
      fallbackNotice.value = '';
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
    await apiDelete('/api/layout/relations');
    layoutCache = { version: 1, scope: 'relations', nodes: {}, edges: {} };
    fallbackMode.value = true;
    fallbackNotice.value = '';
    await rebuild();
  } catch {
    saveState.value = 'error';
  }
}

function zoomIn() { graph?.zoom(1.2, { minScale: 0.35, maxScale: 1.6 }); }
function zoomOut() { graph?.zoom(1 / 1.2, { minScale: 0.35, maxScale: 1.6 }); }
function zoomFit() { fitGraph(); }

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return;
  e.preventDefault();
  e.returnValue = '';
}

onBeforeRouteLeave(() => {
  if (!dirty.value) return true;
  return window.confirm('关系图布局有未保存的修改，离开后这些修改将丢失。确定要离开吗？');
});

watch(activeBundleId, applyEdgeHighlight);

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
  () => [props.nodes, props.edges, props.colors],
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
  <div class="relation-graph">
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
          title="保存当前节点布局"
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
      <div class="graph-hint">拖拽节点调整布局后点击「保存布局」 · 滚轮缩放 · 拖拽空白平移 · 点击节点查看实体</div>
    </div>
    <aside class="relation-panel">
      <div class="panel-title">
        关系卡片
        <small>按实体对聚合 · 悬停高亮</small>
      </div>
      <div v-if="!bundleViews.length" class="panel-empty">当前没有派生关系</div>
      <div
        v-for="(b, i) in bundleViews"
        :key="b.card.id"
        class="panel-item"
        :class="{ active: activeBundleId === b.edgeId }"
        @mouseenter="activeBundleId = b.edgeId"
        @mouseleave="activeBundleId = ''"
      >
        <RelationCard :card="b.card" :index="i + 1" />
      </div>
    </aside>
  </div>
</template>

<style scoped>
.relation-graph { display: flex; height: 100%; min-height: 540px; }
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
.relation-panel {
  width: 292px; flex: 0 0 292px; height: 100%;
  box-sizing: border-box; padding: 10px;
  border-left: 1px solid var(--line);
  background: #FAFBFD;
  overflow-y: auto;
  display: flex; flex-direction: column; gap: 8px;
}
.panel-title { font-size: 11.5px; font-weight: 650; color: var(--t1); display: flex; align-items: baseline; gap: 6px; }
.panel-title small { font-weight: 400; font-size: 10.5px; color: var(--t3); }
.panel-empty { font-size: 11.5px; color: var(--t3); padding: 8px 2px; }
.panel-item { border-radius: 8px; cursor: default; }
.panel-item.active :deep(.relation-card) {
  border-color: #9DBBF5;
  box-shadow: 0 3px 10px rgba(43, 127, 255, .14);
}
@media (max-width: 1100px) {
  .relation-graph { flex-direction: column; }
  .canvas-area { height: 460px; flex: none; }
  .relation-panel {
    width: 100%; flex: none; height: auto; max-height: 280px;
    border-left: 0; border-top: 1px solid var(--line);
  }
}
</style>
