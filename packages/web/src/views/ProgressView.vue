<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import StatusDot from '@/components/StatusDot.vue';
import IntentButton from '@/components/IntentButton.vue';
import StatCards from './progress/StatCards.vue';
import ProgressMatrix from './progress/ProgressMatrix.vue';
import TodoPanel from './progress/TodoPanel.vue';

const route = useRoute();
const router = useRouter();
const rows = ref<any[]>([]);
const annotations = ref<any[]>([]);
const loaded = ref(false);

const view = computed(() => String(route.query.view ?? 'overview'));
const filterStale = computed(() => route.query.filter === 'stale');

async function load() {
  try {
    const [m, a] = await Promise.all([apiGet('/api/manifest/matrix'), apiGet('/api/annotations').catch(() => ({ annotations: [] }))]);
    rows.value = m.rows ?? [];
    annotations.value = a.annotations ?? [];
  } catch { /* ignore */ } finally {
    loaded.value = true;
  }
}

function setView(v: string) {
  const q: any = { ...route.query, view: v === 'overview' ? undefined : v };
  router.replace({ path: '/progress', query: q });
}
function toggleStale() {
  const q: any = { ...route.query };
  if (filterStale.value) delete q.filter; else q.filter = 'stale';
  router.replace({ path: '/progress', query: q });
}
function removeFilter() {
  const q: any = { ...route.query };
  delete q.filter;
  router.replace({ path: '/progress', query: q });
}

watch(() => workspace.dirtyVersion, () => { load(); });
onMounted(() => { load(); loadDetailIndex(); });
</script>

<template>
  <div>
    <div class="page-head">
      <h1>进度看板</h1>
      <p>答案永远从当前源 rebuild；本页只读索引，不执行 refresh 以外的任何写入</p>
      <div class="spacer"></div>
      <div class="seg">
        <button :class="{ on: view === 'overview' }" @click="setView('overview')">总览</button>
        <button :class="{ on: view === 'entity' }" @click="setView('entity')">单实体</button>
        <button :class="{ on: view === 'todo' }" @click="setView('todo')">待办聚合</button>
      </div>
      <button class="filter-btn" :class="{ on: filterStale }" @click="toggleStale">
        {{ filterStale ? '✓ 只看 stale' : '只看 stale' }}
      </button>
    </div>

    <div v-if="filterStale" class="filter-banner">
      当前筛选：仅 stale 实体（spec 改于 impl 之后）
      <button class="link-btn" @click="removeFilter">清除筛选</button>
    </div>

    <StatCards />

    <div class="mt14">
      <template v-if="view === 'overview'">
        <div class="overview-grid">
          <ProgressMatrix :rows="rows" :filter-stale="filterStale" />
          <TodoPanel :rows="rows" :annotations="annotations" />
        </div>
      </template>

      <template v-else-if="view === 'entity'">
        <div v-if="!rows.length" class="card card-pad empty-note">暂无实体</div>
        <div v-else class="entity-grid">
          <div v-for="r in rows.filter((x:any) => !filterStale || x.sync?.state === 'stale')" :key="r.name" class="card card-pad entity-card">
            <div class="row" style="justify-content: space-between">
              <RouterLink :to="`/entity/${r.name}`" class="entity-title">{{ r.name }}</RouterLink>
              <span class="chip">{{ r.context ?? '未归属' }}</span>
            </div>
            <div class="muted" style="margin: 4px 0 9px">{{ r.summary || '（无摘要）' }}</div>
            <div class="stage-row">
              <span>后端</span>
              <StatusDot :state="r.spec?.state === 'done' ? 'done' : r.spec?.state" title="规格" />
              <StatusDot :state="r.pseudo?.state" title="伪代码" />
              <StatusDot :state="Object.keys(r.impl ?? {}).length ? 'partial' : 'absent'" title="实现" />
              <StatusDot :state="r.test?.state" title="契约测试" />
              <StatusDot :state="r.sync?.state" title="sync" />
            </div>
            <div class="stage-row">
              <span>前端</span>
              <StatusDot :state="r.fe?.uiDetail?.state" title="UI detail" />
              <StatusDot :state="r.fe?.impl?.state" title="前端实现" />
              <StatusDot :state="r.fe?.test?.state" title="交互测试" />
              <span class="sep"></span>
              <span>架构</span>
              <StatusDot :state="r.arch?.check?.state" title="架构检查" />
            </div>
            <div class="row" style="margin-top: 10px; gap: 6px">
              <IntentButton intent="replay-entity" :entity="r.name" :stack="'python'" label="重放此实体" size="tiny" type="warning" />
              <IntentButton intent="revise-detail" :entity="r.name" :detail="resolveUiDetailName(r.name)" label="让 AI 修订" size="tiny" type="info" />
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <TodoPanel :rows="rows" :annotations="annotations" />
      </template>
    </div>
    <div v-if="loaded && !rows.length && view !== 'overview'" class="muted" style="margin-top: 10px">索引为空：请点击右上角「刷新索引」，或检查 specs/ 目录是否存在。</div>
  </div>
</template>

<style scoped>
.mt14 { margin-top: 14px; }
.overview-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 14px; align-items: start; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: #fff; }
.seg button { border: 0; background: transparent; padding: 5px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.filter-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.filter-btn.on { background: #FFF4E3; border-color: #FFD9A6; color: #9A5B00; font-weight: 600; }
.filter-banner { background: #FFF4E3; color: #8A5200; border-radius: 6px; padding: 7px 11px; font-size: 12px; margin-bottom: 12px; display: flex; gap: 10px; align-items: center; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; padding: 0; }
.entity-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 12px; }
.entity-title { font-weight: 700; font-size: 14px; }
.stage-row { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--t2); margin-top: 6px; }
.sep { width: 1px; height: 12px; background: var(--line); margin: 0 4px; }
@media (max-width: 1180px) {
  .overview-grid { grid-template-columns: 1fr; }
}
</style>
