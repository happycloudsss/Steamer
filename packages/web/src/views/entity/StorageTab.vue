<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NButton } from 'naive-ui';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import EmptyState from '@/components/EmptyState.vue';
import IntentButton from '@/components/IntentButton.vue';

const props = defineProps<{ entity: string }>();
const router = useRouter();
const data = ref<any | null>(null);
const missing = ref(false);
const loading = ref(true);
const error = ref('');

const model = computed(() => data.value?.model ?? null);
const tableKey = computed(() => {
  const m = model.value;
  if (!m) return '';
  return m.schema ? `${m.schema}.${m.table}` : m.table;
});
const relatedIssues = computed(() => {
  const m = model.value;
  if (!m) return [];
  const list: any[] = data.value?.issues ?? [];
  return list.filter(i =>
    String(i.target ?? '').includes(tableKey.value)
    || String(i.target ?? '').includes(m.name)
    || String(i.message ?? '').includes(tableKey.value)
    || String(i.message ?? '').includes(` ${m.name}`));
});
const ddlStatus = computed(() => {
  const ddl = data.value?.ddl;
  if (!ddl?.exists) return { label: '未生成 DDL', cls: '' };
  if (ddl.stale) return { label: 'DDL 已过期（@modelHash 不匹配）', cls: 'y' };
  if (relatedIssues.value.some(i => i.ruleId?.startsWith('R-DDL-'))) return { label: 'DDL 有待处理校验提示', cls: 'y' };
  return { label: 'DDL 已同步', cls: 'g' };
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await apiGet(`/api/schema/model/${encodeURIComponent(props.entity)}`);
    missing.value = false;
  } catch (e: any) {
    data.value = null;
    if (e?.status === 404) missing.value = true;
    else error.value = e?.message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

watch(() => props.entity, load);
watch(() => workspace.dirtyVersion, load);
onMounted(load);
</script>

<template>
  <div>
    <div v-if="loading" class="empty-note">加载中…</div>
    <EmptyState v-else-if="error" :title="error" description="请稍后重试或刷新索引" />
    <EmptyState
      v-else-if="missing || !model"
      title="该实体尚未声明逻辑数据模型"
      description="在 schema/ 下添加 <Model>.model.md 并设置 mapsTo: 实体名；随后可在数据模型页生成 PostgreSQL DDL"
    >
      <div style="margin-top: 8px">
        <IntentButton intent="gen-ddl" dialect="postgresql" label="生成 PostgreSQL DDL" size="small" />
      </div>
    </EmptyState>
    <template v-else>
      <div class="card card-pad">
        <div class="card-title">
          <div class="row" style="gap: 8px; align-items: center; flex-wrap: wrap">
            <b>{{ model.name }}</b>
            <span class="chip b mono">{{ tableKey }}</span>
            <span class="chip">上下文 {{ model.context ?? '未归属' }}</span>
            <span class="chip" :class="model.kind === 'entity' ? 'b' : (model.kind === 'join' ? 'v' : '')">kind {{ model.kind }}</span>
            <span class="chip" :class="ddlStatus.cls">{{ ddlStatus.label }}</span>
          </div>
          <div class="row" style="gap: 6px">
            <NButton size="tiny" secondary @click="router.push('/schema' + (model.context ? `?context=${encodeURIComponent(model.context)}` : ''))">打开 ER 图 →</NButton>
            <IntentButton intent="gen-ddl" dialect="postgresql" label="生成/更新 PostgreSQL DDL" size="tiny" />
          </div>
        </div>
        <div class="muted mono" style="font-size: 11px; margin-top: 4px">
          {{ data.model.path }} · modelHash {{ data.modelHash }}
        </div>

        <div class="divider"></div>
        <div class="sec-title">列（{{ model.columns?.length ?? 0 }}）</div>
        <table class="data-table">
          <thead>
            <tr><th>name</th><th>逻辑类型</th><th>可空</th><th>key</th><th>ref</th><th>onDelete</th><th>default</th><th>check</th><th>comment</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in model.columns" :key="c.name">
              <td class="mono"><b>{{ c.name }}</b></td>
              <td class="mono">{{ c.type }}</td>
              <td>{{ c.nullable ? '是' : '否' }}</td>
              <td>
                <span v-if="c.primaryKey" class="chip y">PK</span>
                <span v-if="c.foreignKey" class="chip b" style="margin-left: 3px">FK</span>
                <span v-if="!c.primaryKey && !c.foreignKey" class="muted">—</span>
              </td>
              <td class="mono">
                <template v-if="c.ref">
                  {{ c.ref.raw }}
                  <span class="chip" :class="c.refKind === 'physical' ? 'b' : 'y'" style="margin-left: 4px">{{ c.refKind ?? 'physical' }}</span>
                </template>
                <span v-else class="muted">—</span>
              </td>
              <td class="mono muted">{{ c.onDelete || '—' }}</td>
              <td class="mono muted">{{ c.defaultValue ?? '—' }}</td>
              <td class="mono muted">{{ c.check || '—' }}</td>
              <td class="muted">{{ c.comment || '—' }}</td>
            </tr>
          </tbody>
        </table>

        <template v-if="(model.indexes ?? []).length">
          <div class="sec-title" style="margin-top: 14px">索引（{{ model.indexes.length }}）</div>
          <table class="data-table">
            <thead><tr><th>name</th><th>columns</th><th>unique</th><th>where</th></tr></thead>
            <tbody>
              <tr v-for="idx in model.indexes" :key="idx.name">
                <td class="mono">{{ idx.name }}</td>
                <td class="mono">{{ idx.columns?.join(', ') }}</td>
                <td>{{ idx.unique ? '是' : '否' }}</td>
                <td class="mono muted">{{ idx.where || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </template>

        <template v-if="(data.relations ?? []).length">
          <div class="sec-title" style="margin-top: 14px">引用关系（{{ data.relations.length }}）</div>
          <div class="row wrap" style="gap: 6px">
            <span v-for="r in data.relations" :key="r.id" class="chip" :class="r.refKind === 'physical' ? 'b' : 'y'">
              {{ r.from }}.{{ r.column }} → {{ r.to }}.{{ r.refColumn }} · {{ r.refKind }}
            </span>
          </div>
        </template>

        <div class="sec-title" style="margin-top: 14px">DDL 状态</div>
        <div v-if="!data.ddl?.exists" class="muted">尚未生成 db/ddl/postgresql/*.sql；可点击「生成/更新 PostgreSQL DDL」。</div>
        <div v-else class="muted">
          <span v-for="f in data.ddl.files" :key="f.path" class="chip" :class="f.stale ? 'y' : 'g'" style="margin-right: 6px">
            {{ f.path }} · @modelHash {{ f.modelHash ?? '缺失' }}{{ f.stale ? '（已过期）' : '' }}
          </span>
        </div>

        <template v-if="relatedIssues.length">
          <div class="sec-title" style="margin-top: 14px">校验提示（{{ relatedIssues.length }}）</div>
          <div class="issue-list">
            <div v-for="(i, idx) in relatedIssues" :key="idx" class="issue-row">
              <span class="chip" :class="i.level === 'error' ? 'r' : (i.level === 'warn' ? 'y' : 'b')">{{ i.level }}</span>
              <span class="mono issue-rule">{{ i.ruleId }}</span>
              <span>{{ i.message }}</span>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.card-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.sec-title { font-size: 11.5px; font-weight: 650; color: var(--t1); margin: 0 0 7px; }
.issue-list { display: flex; flex-direction: column; gap: 5px; }
.issue-row { display: flex; align-items: baseline; gap: 8px; font-size: 11.5px; line-height: 1.5; }
.issue-rule { font-size: 11px; color: var(--t2); }
</style>
