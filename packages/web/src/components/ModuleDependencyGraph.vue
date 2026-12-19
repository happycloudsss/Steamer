<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Graph } from '@antv/x6';
import { register } from '@antv/x6-vue-shape';
import ModuleNode from '@/components/ModuleNode.vue';
import { layoutGraph } from '@/utils/graphLayout';

interface ArchModule {
  name: string;
  description?: string;
  owns?: string[];
  dependsOn?: string[];
}
interface Point { x: number; y: number }
interface EdgeMeta { id: string; from: string; to: string; cycle: boolean }

const props = defineProps<{
  modules: ArchModule[];
  cycles: string[][];
  selected: string;
}>();
const emit = defineEmits<{ (e: 'module-click', id: string): void }>();

const NODE_W = 190;
const NODE_H = 66;

register({ shape: 'steamer-module', component: ModuleNode });

const containerRef = ref<HTMLDivElement | null>(null);
const loading = ref(true);

let graph: Graph | null = null;
let edgeMetas: EdgeMeta[] = [];
let hoveredId = '';
let rebuildSeq = 0;

function validPoint(p: any): p is Point {
  return !!p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function computeCycleInfo() {
  const edgeSet = new Set<string>();
  const nodeSet = new Set<string>();
  for (const c of props.cycles ?? []) {
    if (!Array.isArray(c)) continue;
    for (let i = 0; i < c.length; i++) {
      if (typeof c[i] === 'string') nodeSet.add(c[i]);
      if (i < c.length - 1) edgeSet.add(`${c[i]}->${c[i + 1]}`);
    }
  }
  return { edgeSet, nodeSet };
}

async function computeAutoLayout(modules: ArchModule[], edgesRaw: { from: string; to: string }[]): Promise<Record<string, Point>> {
  if (!modules.length) return {};
  let pos: Record<string, Point> = {};
  try {
    pos = await layoutGraph(
      modules.map(m => ({ id: m.name, width: NODE_W, height: NODE_H })),
      edgesRaw.map((e, i) => ({ id: `e${i}:${e.from}->${e.to}`, source: e.from, target: e.to })),
      { direction: 'RIGHT', spacing: 76, layerSpacing: 132 },
    );
  } catch { pos = {}; }
  const out: Record<string, Point> = {};
  modules.forEach((m, i) => {
    out[m.name] = validPoint(pos[m.name]) ? pos[m.name] : { x: Math.floor(i / 3) * 260, y: (i % 3) * 120 };
  });
  // 归一化坐标原点，避免布局偏移造成画布上方大片留白
  let minX = Infinity;
  let minY = Infinity;
  for (const p of Object.values(out)) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
  }
  if (Number.isFinite(minX) && Number.isFinite(minY)) {
    for (const m of modules) out[m.name] = { x: out[m.name].x - minX, y: out[m.name].y - minY };
  }
  return out;
}

function fitGraph() {
  if (!graph) return;
  requestAnimationFrame(() => {
    try {
      graph?.zoomToFit({ padding: 20, maxScale: 1 });
      graph?.centerContent();
    } catch { /* ignore */ }
  });
}

function applyHover() {
  if (!graph) return;
  for (const meta of edgeMetas) {
    const cell: any = graph.getCellById(meta.id);
    if (!cell) continue;
    const connected = !hoveredId || meta.from === hoveredId || meta.to === hoveredId;
    cell.attr('line/strokeOpacity', connected ? 1 : 0.16);
    const base = meta.cycle ? 2.2 : 1.6;
    cell.attr('line/strokeWidth', !hoveredId ? base : connected ? base + 0.8 : base);
  }
}

function applySelection() {
  if (!graph) return;
  for (const m of props.modules ?? []) {
    const cell: any = graph.getCellById(m.name);
    if (!cell) continue;
    const prev = cell.getData?.() ?? {};
    const nextSelected = props.selected === m.name;
    if (!!prev.selected === nextSelected) continue;
    cell.setData({ ...prev, selected: nextSelected });
    const view: any = graph.findViewByCell(cell);
    view?.renderVueComponent?.();
  }
}

function createGraphInstance() {
  if (!containerRef.value) return;
  const g = new Graph({
    container: containerRef.value,
    autoResize: true,
    background: { color: 'transparent' },
    panning: { enabled: true, eventTypes: ['leftMouseDown'] },
    mousewheel: { enabled: true, minScale: 0.4, maxScale: 1.6, zoomAtMousePosition: true },
    interacting: {
      nodeMovable: false,
      edgeLabelMovable: false,
      edgeMovable: false,
      vertexMovable: false,
      vertexAddable: false,
      arrowheadMovable: false,
    },
  });
  graph = g;

  g.on('node:click', ({ node }: any) => {
    emit('module-click', node.id);
  });
  g.on('cell:mouseenter', ({ cell }: any) => {
    if (!cell?.isNode?.()) return;
    hoveredId = cell.id;
    applyHover();
  });
  g.on('cell:mouseleave', ({ cell }: any) => {
    if (!cell?.isNode?.()) return;
    if (hoveredId === cell.id) {
      hoveredId = '';
      applyHover();
    }
  });
}

function disposeGraph() {
  graph?.dispose();
  graph = null;
  if (containerRef.value) containerRef.value.innerHTML = '';
}

function buildEdges(modules: ArchModule[], edgeSet: Set<string>) {
  const names = new Set(modules.map(m => m.name));
  const seen = new Set<string>();
  const list: { from: string; to: string; cycle: boolean }[] = [];
  for (const m of modules) {
    for (const d of m.dependsOn ?? []) {
      if (!d || !names.has(d) || d === m.name) continue;
      const key = `${m.name}->${d}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ from: m.name, to: d, cycle: edgeSet.has(key) });
    }
  }
  return list;
}

async function rebuild() {
  if (!containerRef.value) return;
  const seq = ++rebuildSeq;
  const modules = props.modules ?? [];
  const { edgeSet, nodeSet } = computeCycleInfo();

  if (!modules.length) {
    disposeGraph();
    edgeMetas = [];
    loading.value = false;
    return;
  }

  loading.value = true;
  const edgesRaw = buildEdges(modules, edgeSet);
  const positions = await computeAutoLayout(modules, edgesRaw);
  if (seq !== rebuildSeq) return;

  disposeGraph();
  createGraphInstance();
  if (!graph) return;
  hoveredId = '';

  const nodeCells = modules.map(m => ({
    id: m.name,
    shape: 'steamer-module',
    x: positions[m.name].x,
    y: positions[m.name].y,
    width: NODE_W,
    height: NODE_H,
    data: {
      name: m.name,
      description: m.description ?? '',
      ownsCount: (m.owns ?? []).length,
      dependsCount: (m.dependsOn ?? []).length,
      inCycle: nodeSet.has(m.name),
      selected: props.selected === m.name,
    },
  }));

  edgeMetas = edgesRaw.map((e, i) => ({ id: `dep:${i}:${e.from}->${e.to}`, from: e.from, to: e.to, cycle: e.cycle }));
  const edgeCells = edgesRaw.map((e, i) => {
    const color = e.cycle ? '#D03050' : '#7D8AA5';
    const line: any = {
      stroke: color,
      strokeWidth: e.cycle ? 2.2 : 1.6,
      strokeLinecap: 'round',
      targetMarker: { name: 'classic', size: 7 },
    };
    if (e.cycle) line.strokeDasharray = '6 4';
    const cell: any = {
      id: edgeMetas[i].id,
      source: e.from,
      target: e.to,
      router: { name: 'manhattan', args: { padding: 14, step: 12 } },
      connector: { name: 'rounded', args: { radius: 8 } },
      attrs: { line },
      data: { from: e.from, to: e.to, cycle: e.cycle },
    };
    if (e.cycle) {
      cell.labels = [{
        attrs: {
          label: {
            text: '成环',
            fill: '#C22B48',
            fontSize: 10,
            fontWeight: 600,
            fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
            textAnchor: 'middle',
            textVerticalAnchor: 'middle',
          },
          body: {
            fill: '#FFF1F2',
            stroke: '#F5B5BD',
            strokeWidth: 1,
            rx: 7,
            ry: 7,
            refWidth: '170%',
            refHeight: '190%',
            refX: '-35%',
            refY: '-45%',
          },
        },
        position: { distance: 0.55, options: { ensureLegibility: true } },
      }];
    }
    return cell;
  });

  graph.addNodes(nodeCells);
  graph.addEdges(edgeCells);
  fitGraph();
  loading.value = false;
}

function zoomIn() { graph?.zoom(1.2, { minScale: 0.4, maxScale: 1.6 }); }
function zoomOut() { graph?.zoom(1 / 1.2, { minScale: 0.4, maxScale: 1.6 }); }
function zoomFit() { fitGraph(); }

onMounted(() => {
  if (!containerRef.value) return;
  rebuild();
});

watch(
  () => [props.modules, props.cycles],
  () => { void rebuild(); },
);

watch(() => props.selected, applySelection);

onBeforeUnmount(() => {
  rebuildSeq++;
  disposeGraph();
});
</script>

<template>
  <div class="module-graph">
    <div ref="containerRef" class="x6-canvas"></div>
    <div v-if="loading" class="canvas-mask">布局计算中…</div>
    <div class="graph-tools">
      <button title="放大" @click="zoomIn">＋</button>
      <button title="缩小" @click="zoomOut">－</button>
      <button title="适配视图" @click="zoomFit">⤢</button>
    </div>
    <div class="graph-hint">悬停节点高亮直接依赖 · 点击节点定位 ADR · 滚轮缩放 · 拖拽空白平移</div>
  </div>
</template>

<style scoped>
.module-graph { position: relative; width: 100%; height: 100%; overflow: hidden; }
.x6-canvas {
  width: 100%;
  height: 100%;
  background: radial-gradient(circle, #E9EDF4 1px, transparent 1px);
  background-size: 18px 18px;
}
.x6-canvas :deep(.x6-node) { cursor: pointer; }
.canvas-mask {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(255, 255, 255, .7); color: var(--t2); font-size: 12px; z-index: 4;
}
.graph-tools { position: absolute; top: 12px; right: 12px; z-index: 5; display: flex; flex-direction: column; gap: 4px; }
.graph-tools button {
  width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 6px; background: #fff; color: var(--t1);
  font-size: 14px; line-height: 1; cursor: pointer; box-shadow: 0 1px 3px rgba(20, 30, 60, .08);
}
.graph-tools button:hover { border-color: #C7D6F5; color: var(--blue); background: #FAFBFD; }
.graph-hint {
  position: absolute; left: 12px; bottom: 10px; z-index: 3;
  font-size: 10.5px; color: var(--t3); background: rgba(255, 255, 255, .88);
  padding: 2px 8px; border-radius: 999px; pointer-events: none;
}
</style>
