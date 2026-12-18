<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NSelect } from 'naive-ui';
import { VueFlow, MarkerType } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import StatusDot from '@/components/StatusDot.vue';
import EntityTag from '@/components/EntityTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import { layoutGraph } from '@/utils/graphLayout';

const route = useRoute();
const router = useRouter();

const matrix = ref<any[]>([]);
const rel = ref<any>({ nodes: [], allNodes: [], edges: [], contexts: [], selected: 'all', legends: [] });
const loading = ref(false);
const graphNodes = ref<any[]>([]);
const graphEdges = ref<any[]>([]);
const layoutReady = ref(false);

const view = computed(() => String(route.query.view ?? 'list'));
const context = computed(() => String(route.query.context ?? 'all'));

const CONTEXT_COLORS = ['#2B7FFF', '#18A058', '#6B4DC4', '#F0A020', '#0E9AA7', '#C2410C'];
function contextColor(ctx: string): string {
  const all = rel.value.contexts ?? [];
  const i = all.indexOf(ctx);
  return i >= 0 ? CONTEXT_COLORS[i % CONTEXT_COLORS.length] : '#6B7280';
}
const KIND_META: Record<string, { label: string; color: string; dash?: string }> = {
  'logical-fk': { label: '逻辑外键', color: '#2B7FFF' },
  'aggregate-ref': { label: '聚合引用', color: '#18A058', dash: '6 4' },
  bindsTo: { label: 'bindsTo', color: '#6B4DC4', dash: '2 4' },
};

async function load() {
  loading.value = true;
  try {
    const [mx, r] = await Promise.all([
      apiGet('/api/manifest/matrix'),
      apiGet(`/api/relations?context=${encodeURIComponent(context.value)}`),
    ]);
    matrix.value = mx.rows ?? [];
    rel.value = r;
    await buildGraph();
  } catch { /* ignore */ } finally {
    loading.value = false;
  }
}

async function buildGraph() {
  const nodes = rel.value.nodes ?? [];
  const edges = rel.value.edges ?? [];
  if (!nodes.length) {
    graphNodes.value = [];
    graphEdges.value = [];
    layoutReady.value = true;
    return;
  }
  layoutReady.value = false;
  const pos = await layoutGraph(
    nodes.map(n => ({ id: n.id, width: 165, height: 54 })),
    edges.map((e: any, i: number) => ({ id: `${e.from}-${e.to}-${e.kind}-${i}`, source: e.from, target: e.to })),
    { direction: 'RIGHT', spacing: 54 },
  );
  graphNodes.value = nodes.map(n => ({
    id: n.id,
    position: pos[n.id] ?? { x: 0, y: 0 },
    data: { label: n.name },
    label: n.stale ? `${n.name} · stale` : n.name,
    style: {
      border: `2px solid ${n.stale ? 'var(--orange)' : contextColor(n.context)}`,
      borderRadius: '8px',
      background: '#fff',
      width: '165px',
      fontSize: '12px',
      fontWeight: 600,
      color: '#1F2329',
      boxShadow: '0 1px 4px rgba(20,30,60,.08)',
    },
  }));
  graphEdges.value = edges.map((e: any, i: number) => {
    const meta = KIND_META[e.kind] ?? { label: e.kind, color: '#9CA3AF' };
    return {
      id: `${e.from}-${e.to}-${e.kind}-${i}`,
      source: e.from,
      target: e.to,
      label: `${meta.label}${e.field ? ' · ' + e.field : ''}`,
      type: 'default',
      animated: e.kind === 'aggregate-ref',
      style: {
        stroke: meta.color,
        strokeWidth: 1.8,
        strokeDasharray: meta.dash,
      },
      labelStyle: { fill: meta.color, fontSize: 10 },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.85 },
      markerEnd: { type: MarkerType.ArrowClosed, color: meta.color, width: 14, height: 14 },
    };
  });
  layoutReady.value = true;
}

function setView(v: string) {
  router.replace({ path: '/entities', query: { ...route.query, view: v === 'list' ? undefined : v } });
}
function setContext(v: string) {
  router.replace({ path: '/entities', query: { ...route.query, context: v === 'all' ? undefined : v } });
}
function onNodeClick(ev: any) {
  const id = ev?.node?.id;
  if (id) router.push(`/entity/${id}`);
}
function filteredMatrix() {
  if (context.value === 'all') return matrix.value;
  return matrix.value.filter(r => (r.context ?? '未归属') === context.value);
}
const contextOptions = computed(() => [
  { label: `全部上下文（${rel.value.allNodes?.length ?? 0}）`, value: 'all' },
  ...(rel.value.contexts ?? []).map((c: string) => ({ label: c, value: c })),
]);

watch(() => workspace.dirtyVersion, load);
watch(() => [route.query.view, route.query.context], load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <h1>实体</h1>
      <p>列表 / 关系图双视图；关系由 spec 关联声明与 detail.bindsTo 派生，只读</p>
      <div class="spacer"></div>
      <NSelect
        size="small"
        style="width: 190px"
        :value="context"
        :options="contextOptions"
        @update:value="setContext"
      />
      <div class="seg">
        <button :class="{ on: view === 'list' }" @click="setView('list')">列表</button>
        <button :class="{ on: view === 'graph' }" @click="setView('graph')">关系图</button>
      </div>
    </div>

    <!-- 列表视图 -->
    <template v-if="view === 'list'">
      <EmptyState v-if="!filteredMatrix().length" title="暂无实体" description="在 specs/ 中添加 *.spec.md 后运行 refresh" />
      <div v-else class="entity-grid">
        <div v-for="r in filteredMatrix()" :key="r.name" class="card card-pad e-card" @click="router.push(`/entity/${r.name}`)">
          <div class="row" style="justify-content: space-between; align-items: flex-start">
            <div>
              <div class="e-name">{{ r.name }}</div>
              <div class="muted">{{ r.summary || '（无摘要）' }}</div>
            </div>
            <span class="chip" :style="{ color: contextColor(r.context ?? '未归属'), background: '#F4F7FC' }">{{ r.context ?? '未归属' }}</span>
          </div>
          <div class="muted" style="margin-top: 6px">规格版本 {{ r.spec?.version }} · {{ r.detailCount }} 条 detail</div>
          <div class="e-row">
            <EntityTag :owner="r.owner" :tags="r.tags" />
          </div>
          <div class="e-row stages">
            <span class="muted">同步</span>
            <StatusDot :state="r.sync?.state" show-label />
            <span class="muted" style="margin-left: 8px">覆盖</span>
            <StatusDot :state="r.completeness" show-label />
          </div>
        </div>
      </div>
    </template>

    <!-- 关系图视图 -->
    <template v-else>
      <div class="card graph-card">
        <div class="graph-head">
          <div>
            <b>实体关系图</b>
            <span class="muted" style="margin-left: 8px">节点=实体（颜色区分配置上下文），线型=关系种类；只读，不提供手写建边</span>
          </div>
          <span class="chip">上下文过滤仅作用于视图，不改数据</span>
        </div>
        <div class="graph-canvas">
          <EmptyState v-if="!rel.nodes?.length" title="当前上下文无实体" description="切换上方上下文筛选" />
          <VueFlow
            v-else-if="layoutReady"
            :nodes="graphNodes"
            :edges="graphEdges"
            :fit-view-on-init="true"
            :nodes-draggable="false"
            :nodes-connectable="false"
            :elements-selectable="true"
            :min-zoom="0.35"
            :max-zoom="1.8"
            @node-click="onNodeClick"
          />
          <div v-else class="empty-note">布局计算中…</div>
        </div>
        <div class="legend-row">
          <span v-for="(m, k) in KIND_META" :key="k" class="legend-item">
            <svg width="34" height="8"><line x1="0" y1="4" x2="34" y2="4" :stroke="m.color" stroke-width="1.8" :stroke-dasharray="m.dash" /></svg>
            {{ m.label }}（{{ k }}）
          </span>
          <span class="muted">关系为单向派生线，不表示导航方向；其余关系（事件/集成等）以列表展示</span>
        </div>
      </div>

      <div class="card card-pad" style="margin-top: 14px">
        <div class="card-title"><b>关系明细（当前视图 {{ rel.edges?.length ?? 0 }} 条）</b><small>来自 SQLite relations 表</small></div>
        <EmptyState v-if="!rel.edges?.length" title="当前范围没有派生关系" />
        <table v-else class="data-table">
          <thead><tr><th>from</th><th>to</th><th>kind</th><th>field / via</th></tr></thead>
          <tbody>
            <tr v-for="(e, i) in rel.edges" :key="i">
              <td><a @click="router.push(`/entity/${e.from}`)" style="cursor:pointer">{{ e.from }}</a></td>
              <td><a @click="router.push(`/entity/${e.to}`)" style="cursor:pointer">{{ e.to }}</a></td>
              <td><span class="chip" :class="e.kind === 'logical-fk' ? 'b' : (e.kind === 'aggregate-ref' ? 'g' : 'v')">{{ KIND_META[e.kind]?.label ?? e.kind }} · {{ e.kind }}</span></td>
              <td class="mono muted">{{ e.field ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<style scoped>
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: #fff; }
.seg button { border: 0; background: transparent; padding: 5px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.entity-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.e-card { cursor: pointer; transition: border-color .15s, box-shadow .15s; }
.e-card:hover { border-color: #C7D6F5; box-shadow: 0 5px 16px rgba(30, 60, 120, .08); }
.e-name { font-size: 14.5px; font-weight: 700; margin-bottom: 3px; }
.e-row { margin-top: 8px; }
.stages { display: flex; align-items: center; gap: 6px; }
.graph-card { overflow: hidden; }
.graph-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 14px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.graph-canvas { height: 470px; background: radial-gradient(circle, #EDF0F5 1px, transparent 1px); background-size: 18px 18px; }
.graph-canvas :deep(.vue-flow) { background: transparent; }
.legend-row { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 9px 14px; border-top: 1px solid var(--line); background: #FAFBFD; font-size: 11px; }
.legend-item { display: inline-flex; align-items: center; gap: 5px; color: var(--t2); }
</style>
