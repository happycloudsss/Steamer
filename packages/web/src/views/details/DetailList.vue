<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NInput } from 'naive-ui';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import StatusDot from '@/components/StatusDot.vue';
import EmptyState from '@/components/EmptyState.vue';

const router = useRouter();
const details = ref<any[]>([]);
const counts = ref({ behavior: 0, ui: 0, integration: 0 });
const tab = ref<'all' | 'behavior' | 'ui' | 'integration'>('all');
const keyword = ref('');

const KIND_LABEL: Record<string, string> = { behavior: 'behavior detail', ui: 'UI design detail', integration: 'integration detail' };

const filtered = computed(() => {
  return details.value.filter(d => {
    if (tab.value !== 'all' && d.kind !== tab.value) return false;
    if (keyword.value.trim()) {
      const k = keyword.value.trim().toLowerCase();
      if (!`${d.name} ${d.title ?? ''} ${d.summary ?? ''} ${(d.bindsTo ?? []).join(' ')}`.toLowerCase().includes(k)) return false;
    }
    return true;
  });
});

async function load() {
  try {
    const d = await apiGet('/api/details');
    details.value = d.details ?? [];
    counts.value = d.counts ?? counts.value;
  } catch { /* ignore */ }
}

function open(d: any) {
  router.push(`/detail/${encodeURIComponent(d.path || d.name)}`);
}

watch(() => workspace.dirtyVersion, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <h1>设计细节</h1>
      <p>behavior detail（逐条回放行为）与 UI design detail（交互语义层=规范，呈现层=框架相关）分工</p>
      <div class="spacer"></div>
      <NInput v-model:value="keyword" size="small" placeholder="搜索 detail…" style="width: 200px" clearable />
      <div class="seg">
        <button :class="{ on: tab === 'all' }" @click="tab = 'all'">全部 {{ details.length }}</button>
        <button :class="{ on: tab === 'behavior' }" @click="tab = 'behavior'">behavior {{ counts.behavior }}</button>
        <button :class="{ on: tab === 'ui' }" @click="tab = 'ui'">ui {{ counts.ui }}</button>
        <button :class="{ on: tab === 'integration' }" @click="tab = 'integration'">integration {{ counts.integration }}</button>
      </div>
    </div>

    <div class="card">
      <EmptyState v-if="!filtered.length" title="没有匹配的 detail" description="details/*.detail.md 经 refresh 进入索引" />
      <table v-else class="data-table">
        <thead>
          <tr><th>标题</th><th>角色</th><th>绑定实体</th><th>状态</th><th>来源</th><th>路径</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="d in filtered" :key="d.path" class="clickable" @click="open(d)">
            <td>
              <div style="font-weight: 600">{{ d.title || d.name }}</div>
              <div class="muted">{{ d.summary || d.name }}</div>
              <span v-if="d.tension" class="chip y" style="margin-top: 4px">张力：{{ d.tension.slice(0, 40) }}</span>
            </td>
            <td><span class="chip" :class="d.kind === 'ui' ? 'g' : (d.kind === 'behavior' ? 'b' : 'v')">{{ KIND_LABEL[d.kind] ?? d.kind }}</span></td>
            <td>
              <a v-for="e in d.bindsTo" :key="e" class="entity-chip" @click.stop="router.push(`/entity/${e}`)">{{ e }}</a>
            </td>
            <td><StatusDot :state="d.status === 'final' ? 'final' : 'draft'" :label="d.status === 'final' ? '定稿' : '草稿'" show-label /></td>
            <td class="muted">{{ d.discoveredDuring || '—' }}</td>
            <td class="mono muted">{{ d.path }}</td>
            <td><button class="link-btn" @click.stop="open(d)">打开 →</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: #fff; }
.seg button { border: 0; background: transparent; padding: 5px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.entity-chip { cursor: pointer; margin-right: 4px; font-size: 11.5px; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; }
</style>
