<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Graph } from '@antv/x6';
import { transitionKeys } from '@/utils/stateMachine';

interface SmState { name: string; kind?: string }
interface SmTrans { action: string; from: string; to: string; guard?: string; raises?: string[] }
interface Point { x: number; y: number }
interface EdgeDecor { offset: number; labelT: number }

const props = defineProps<{
  states: SmState[];
  transitions: SmTrans[];
  initial: string;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  errorStates: string[];
  errorEdges: string[];
  positions: Record<string, Point>;
}>();
const emit = defineEmits<{
  (e: 'select-node', id: string): void;
  (e: 'select-edge', action: string): void;
  (e: 'select-blank'): void;
  (e: 'connect', payload: { source: string; target: string }): void;
  (e: 'node-moved', payload: { id: string; x: number; y: number }): void;
}>();

const NODE_W = 148;
const NODE_H = 44;

const containerRef = ref<HTMLDivElement | null>(null);
let graph: Graph | null = null;
let applying = false;
let lastMovedAt = 0;
let decorCache: Record<string, EdgeDecor> = {};

function nodePorts() {
  const circle = {
    r: 3.5,
    magnet: true,
    stroke: '#A9B7CC',
    strokeWidth: 1,
    fill: '#FFFFFF',
    style: { cursor: 'crosshair' },
  };
  const group = (position: string) => ({
    position,
    markup: [{ tagName: 'circle', selector: 'circle' }],
    attrs: { circle: { ...circle } },
  });
  return {
    groups: {
      pLeft: group('left'),
      pRight: group('right'),
      pTop: group('top'),
      pBottom: group('bottom'),
    },
    items: [
      { id: 'pLeft', group: 'pLeft' },
      { id: 'pRight', group: 'pRight' },
      { id: 'pTop', group: 'pTop' },
      { id: 'pBottom', group: 'pBottom' },
    ],
  };
}

function nodeAttrs(s: SmState, errorSet: Set<string>) {
  const isInitial = s.name === props.initial;
  const isFinal = s.kind === 'final';
  const isErr = errorSet.has(s.name);
  const isSel = props.selectedNodeId === s.name;
  const stroke = isErr
    ? '#E08A00'
    : isSel
      ? '#2B7FFF'
      : isFinal
        ? '#18A058'
        : isInitial
          ? '#2B7FFF'
          : '#C5CCDB';
  const fill = isErr ? '#FFF7EC' : isFinal ? '#F2FBF6' : isInitial ? '#F2F7FF' : '#FFFFFF';
  return {
    body: {
      rx: 22,
      ry: 22,
      fill,
      stroke,
      strokeWidth: isSel ? 2.5 : 1.5,
      strokeDasharray: isErr ? '5 4' : null,
    },
    label: {
      text: s.name,
      fill: '#1F2329',
      fontSize: 12,
      fontWeight: 600,
      fontFamily: '"PingFang SC","Microsoft YaHei","WenQuanYi Micro Hei",system-ui,sans-serif',
    },
  };
}

function computeEdgeDecor(positions: Record<string, Point>): Record<string, EdgeDecor> {
  const out: Record<string, EdgeDecor> = {};
  const keys = transitionKeys(props.transitions);
  const active = props.transitions
    .map((t, i) => ({ t, key: keys[i] }))
    .filter(({ t }) => t.from && t.to && positions[t.from] && positions[t.to]);
  for (const { key } of active) out[key] = { offset: 0, labelT: 0.5 };
  const groups = new Map<string, { t: SmTrans; key: string }[]>();
  for (const item of active) {
    const { t } = item;
    if (t.from === t.to) continue;
    const pairKey = t.from < t.to ? `${t.from}\u0000${t.to}` : `${t.to}\u0000${t.from}`;
    const list = groups.get(pairKey) ?? [];
    list.push(item);
    groups.set(pairKey, list);
  }
  for (const arr of groups.values()) {
    if (arr.length <= 1) continue;
    const byDir = new Map<string, { t: SmTrans; key: string }[]>();
    for (const item of arr) {
      const dk = `${item.t.from}→${item.t.to}`;
      const list = byDir.get(dk) ?? [];
      list.push(item);
      byDir.set(dk, list);
    }
    const dirGroups = [...byDir.values()];
    if (dirGroups.length === 1) {
      const g = dirGroups[0];
      g.forEach(({ key }, j) => { out[key].offset = (j - (g.length - 1) / 2) * 72; });
    } else {
      for (const g of dirGroups) g.forEach(({ key }, j) => { out[key].offset = (j + 1) * 36; });
    }
    const sorted = [...arr].sort((a, b) =>
      `${a.t.from}-${a.t.to}|${a.t.action}|${a.key}`.localeCompare(`${b.t.from}-${b.t.to}|${b.t.action}|${b.key}`));
    // 标签保持在连线中段附近，避免贴到节点上被遮挡
    const step = sorted.length === 2 ? 0.16 : 0.1;
    sorted.forEach(({ key }, k) => {
      out[key].labelT = sorted.length > 1
        ? Math.min(0.66, Math.max(0.34, 0.5 + (k - (sorted.length - 1) / 2) * step))
        : 0.5;
    });
  }
  return out;
}

function waypointFor(from: string, to: string, offset: number, positions: Record<string, Point>): Point | null {
  if (!offset) return null;
  const s = positions[from];
  const t = positions[to];
  if (!s || !t) return null;
  const sc = { x: s.x + NODE_W / 2, y: s.y + NODE_H / 2 };
  const tc = { x: t.x + NODE_W / 2, y: t.y + NODE_H / 2 };
  const dx = tc.x - sc.x;
  const dy = tc.y - sc.y;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x: (sc.x + tc.x) / 2 + (-dy / len) * offset,
    y: (sc.y + tc.y) / 2 + (dx / len) * offset,
  };
}

function edgeMeta(t: SmTrans, edgeKey: string, errorSet: Set<string>, decor: EdgeDecor) {
  const isErr = errorSet.has(edgeKey);
  const isSel = props.selectedEdgeId === edgeKey;
  const color = isErr ? '#D03050' : isSel ? '#2B7FFF' : '#7D8AA5';
  const label = `${t.action}${t.guard ? ` [${t.guard}]` : ''}`;
  const isLoop = t.from === t.to;
  const meta: any = {
    id: edgeKey,
    source: t.from,
    target: t.to,
    router: isLoop ? { name: 'loop' } : { name: 'manhattan', args: { padding: 12, step: 10 } },
    connector: { name: 'rounded', args: { radius: 8 } },
    attrs: {
      line: {
        stroke: color,
        strokeWidth: isSel ? 2.4 : 1.6,
        strokeLinecap: 'round',
        strokeDasharray: isErr ? '5 4' : undefined,
        targetMarker: { name: 'classic', size: 7 },
      },
    },
    labels: [{
      attrs: {
        label: {
          text: label,
          fill: color,
          fontSize: 10.5,
          fontWeight: 600,
          fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
          textAnchor: 'middle',
          textVerticalAnchor: 'middle',
        },
        body: {
          fill: '#FFFFFF',
          stroke: isErr ? '#F5B5BD' : isSel ? '#A9C8FF' : '#DCE3EE',
          strokeWidth: 1,
          rx: 7,
          ry: 7,
          refWidth: '132%',
          refHeight: '180%',
          refX: '-16%',
          refY: '-40%',
        },
      },
      position: isLoop
        ? { distance: decor.labelT, options: { ensureLegibility: true } }
        : { distance: decor.labelT, offset: { x: 0, y: -12 }, options: { ensureLegibility: true } },
    }],
    zIndex: isSel ? 6 : 5,
    data: { action: t.action, key: edgeKey, from: t.from, to: t.to, loop: isLoop },
  };
  if (!isLoop && decor.offset) {
    const wp = waypointFor(t.from, t.to, decor.offset, currentPositions());
    if (wp) meta.vertices = [wp];
  }
  return meta;
}

function currentPositions(): Record<string, Point> {
  const out: Record<string, Point> = {};
  if (!graph) return out;
  for (const s of props.states) {
    const cell: any = graph.getCellById(s.name);
    if (cell) {
      const p = cell.position();
      out[s.name] = { x: p.x, y: p.y };
    }
  }
  return out;
}

function updateParallelVertices() {
  if (!graph) return;
  const positions = currentPositions();
  const keys = transitionKeys(props.transitions);
  for (let i = 0; i < props.transitions.length; i++) {
    const t = props.transitions[i];
    if (t.from === t.to) continue;
    const key = keys[i];
    const cell: any = graph.getCellById(key);
    if (!cell) continue;
    const decor = decorCache[key];
    const wp = decor ? waypointFor(t.from, t.to, decor.offset, positions) : null;
    cell.setVertices(wp ? [wp] : []);
  }
}

function nextFreePosition(index: number): Point {
  const pos = currentPositions();
  let maxX = 0;
  let minY = Infinity;
  for (const p of Object.values(pos)) {
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
  }
  const baseY = Number.isFinite(minY) ? minY : 80;
  return { x: maxX + 210, y: baseY + index * 60 };
}

function applyPositions() {
  if (!graph) return;
  applying = true;
  try {
    for (const s of props.states) {
      const p = props.positions[s.name];
      if (!p) continue;
      const cell: any = graph.getCellById(s.name);
      if (!cell) continue;
      const cur = cell.position();
      if (Math.abs(cur.x - p.x) > 0.01 || Math.abs(cur.y - p.y) > 0.01) {
        cell.position(p.x, p.y);
      }
    }
  } finally {
    applying = false;
  }
  updateParallelVertices();
}

function syncGraph() {
  if (!graph) return;
  const errorNodeSet = new Set(props.errorStates);
  const errorEdgeSet = new Set(props.errorEdges);
  const stateNames = new Set(props.states.map(s => s.name));
  const edgeKeys = transitionKeys(props.transitions);
  const edgeIds = new Set(edgeKeys);
  const posMap: Record<string, Point> = { ...props.positions };
  const curPos = currentPositions();
  for (const [k, v] of Object.entries(curPos)) if (!posMap[k]) posMap[k] = v;

  // 移除不再存在的边/节点（先边后节点，避免悬挂端点）
  for (const cell of [...graph.getCells()]) {
    if (cell.isEdge() && !edgeIds.has(cell.id)) cell.remove();
  }
  for (const cell of [...graph.getCells()]) {
    if (cell.isNode() && !stateNames.has(cell.id)) cell.remove();
  }

  // 节点增量更新 / 新增
  props.states.forEach((s, idx) => {
    const attrs = nodeAttrs(s, errorNodeSet);
    let cell: any = graph!.getCellById(s.name);
    if (!cell) {
      const p = posMap[s.name] ?? nextFreePosition(idx);
      cell = graph!.addNode({
        id: s.name,
        shape: 'rect',
        x: p.x,
        y: p.y,
        width: NODE_W,
        height: NODE_H,
        attrs,
        ports: nodePorts(),
        zIndex: props.selectedNodeId === s.name ? 11 : 10,
        data: { kind: s.kind ?? '', initial: s.name === props.initial },
      });
    } else {
      cell.setAttrs(attrs);
      cell.setData({ kind: s.kind ?? '', initial: s.name === props.initial });
      cell.setZIndex(props.selectedNodeId === s.name ? 11 : 10);
    }
  });

  // 边：端点或环路类型变化时重建，否则原地更新样式/标签
  decorCache = computeEdgeDecor(positionsWithCurrent(posMap));
  props.transitions.forEach((t, i) => {
    const key = edgeKeys[i];
    let cell: any = graph.getCellById(key);
    if (cell) {
      const srcId = cell.getSourceCellId?.();
      const tgtId = cell.getTargetCellId?.();
      const isLoopEdge = !!cell.getData?.()?.loop;
      const nowLoop = t.from === t.to;
      if (srcId !== t.from || tgtId !== t.to || isLoopEdge !== nowLoop) {
        cell.remove();
        cell = null;
      }
    }
    const decor = decorCache[key] ?? { offset: 0, labelT: 0.5 };
    const meta = edgeMeta(t, key, errorEdgeSet, decor);
    if (!cell) {
      graph.addEdge(meta);
    } else {
      cell.setAttrs(meta.attrs);
      cell.setLabels(meta.labels);
      cell.setZIndex(meta.zIndex);
    }
  });
  updateParallelVertices();
}

function positionsWithCurrent(base: Record<string, Point>): Record<string, Point> {
  const out: Record<string, Point> = {};
  for (const s of props.states) {
    const cell: any = graph?.getCellById(s.name);
    if (cell) {
      const p = cell.position();
      out[s.name] = { x: p.x, y: p.y };
    } else if (base[s.name]) {
      out[s.name] = base[s.name];
    }
  }
  return out;
}

const graphKey = computed(() => JSON.stringify({
  states: props.states.map(s => [s.name, s.kind ?? '']),
  edges: props.transitions.map(t => [t.action, t.from, t.to, t.guard ?? '']),
  initial: props.initial,
  selNode: props.selectedNodeId,
  selEdge: props.selectedEdgeId,
  errNodes: [...props.errorStates].sort(),
  errEdges: [...props.errorEdges].sort(),
}));

function createGraphInstance() {
  if (!containerRef.value) return;
  const g = new Graph({
    container: containerRef.value,
    autoResize: true,
    background: { color: 'transparent' },
    panning: { enabled: true, eventTypes: ['leftMouseDown'] },
    mousewheel: { enabled: true, minScale: 0.3, maxScale: 1.8, zoomAtMousePosition: true },
    interacting: {
      nodeMovable: true,
      edgeLabelMovable: false,
      edgeMovable: false,
      vertexMovable: false,
      vertexAddable: false,
      arrowheadMovable: false,
    },
    connecting: {
      snap: { radius: 26 },
      allowBlank: false,
      allowLoop: false,
      allowNode: true,
      allowEdge: false,
      allowPort: true,
      allowMulti: true,
      highlight: true,
      createEdge: () => (g as any).createEdge({
        attrs: {
          line: {
            stroke: '#2B7FFF',
            strokeWidth: 1.8,
            strokeDasharray: '4 3',
            targetMarker: { name: 'classic', size: 7 },
          },
        },
        router: { name: 'manhattan', args: { padding: 12, step: 10 } },
        connector: { name: 'rounded', args: { radius: 8 } },
      }),
    },
  } as any);
  graph = g;

  g.on('node:moved', ({ node }: any) => {
    if (applying) return;
    lastMovedAt = Date.now();
    const p = node.position();
    emit('node-moved', { id: node.id, x: p.x, y: p.y });
    updateParallelVertices();
  });
  g.on('node:click', ({ node }: any) => {
    if (Date.now() - lastMovedAt < 250) return;
    emit('select-node', node.id);
  });
  g.on('edge:click', ({ edge }: any) => {
    emit('select-edge', edge.id);
  });
  g.on('blank:click', () => {
    emit('select-blank');
  });
  g.on('edge:connected', ({ edge, isNew }: any) => {
    if (!isNew) return;
    const source = edge.getSourceCellId?.();
    const target = edge.getTargetCellId?.();
    edge.remove();
    if (source && target) emit('connect', { source, target });
  });
}

function fitCanvas() {
  if (!graph) return;
  try { graph.zoomToFit({ padding: 34, maxScale: 1 }); } catch { /* ignore */ }
}
function zoomIn() { graph?.zoom(1.2, { minScale: 0.3, maxScale: 1.8 }); }
function zoomOut() { graph?.zoom(1 / 1.2, { minScale: 0.3, maxScale: 1.8 }); }

defineExpose({ fitCanvas, zoomIn, zoomOut });

onMounted(() => {
  createGraphInstance();
  syncGraph();
  requestAnimationFrame(fitCanvas);
});

watch(graphKey, () => { syncGraph(); }, { flush: 'post' });
watch(() => props.positions, () => { applyPositions(); }, { deep: true });

onBeforeUnmount(() => {
  graph?.dispose();
  graph = null;
  if (containerRef.value) containerRef.value.innerHTML = '';
});
</script>

<template>
  <div class="sm-graph">
    <div ref="containerRef" class="x6-canvas"></div>
  </div>
</template>

<style scoped>
.sm-graph { position: relative; width: 100%; height: 100%; overflow: hidden; }
.x6-canvas { width: 100%; height: 100%; }
.x6-canvas :deep(.x6-node) { cursor: move; }
.x6-canvas :deep(.x6-edge) { cursor: pointer; }
</style>
