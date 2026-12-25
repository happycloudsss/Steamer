<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NModal, NSelect } from 'naive-ui';
import { apiGet, apiPost } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { message } from '@/ui';
import EmptyState from '@/components/EmptyState.vue';
import IntentButton from '@/components/IntentButton.vue';
import SchemaErGraphX6 from '@/components/SchemaErGraphX6.vue';

const route = useRoute();
const router = useRouter();

const schema = ref<any>({
  models: [], relations: [], contexts: [], conventions: null, modelHash: '',
  ddl: { files: [], stale: false, exists: false },
  issues: [], lint: { schema: 0, ddl: 0, errors: 0, warns: 0 },
});
const loading = ref(false);
const validating = ref(false);
const validation = ref<any | null>(null);
const exportState = ref<{ show: boolean; format: string; filename: string; content: string }>({
  show: false, format: 'mermaid', filename: '', content: '',
});

const context = computed(() => String(route.query.context ?? 'all'));
const models = computed<any[]>(() => schema.value.models ?? []);
const contexts = computed<string[]>(() => schema.value.contexts ?? []);
const CONTEXT_COLORS = ['#2B7FFF', '#18A058', '#6B4DC4', '#F0A020', '#0E9AA7', '#C2410C'];
const colors = computed(() => {
  const out: Record<string, string> = { '未归属': '#6B7280' };
  contexts.value.forEach((c, i) => { out[c] = CONTEXT_COLORS[i % CONTEXT_COLORS.length]; });
  return out;
});
const visibleModels = computed(() => context.value === 'all'
  ? models.value
  : models.value.filter(m => (m.context ?? '未归属') === context.value));
const visibleNames = computed(() => new Set(visibleModels.value.map(m => m.name)));
const visibleRelations = computed(() => (schema.value.relations ?? [])
  .filter((r: any) => visibleNames.value.has(r.from) && visibleNames.value.has(r.to)));
const contextOptions = computed(() => [
  { label: `全部上下文（${models.value.length}）`, value: 'all' },
  ...contexts.value.map(c => ({ label: c, value: c })),
]);

const ddlStatus = computed(() => {
  const ddl = schema.value.ddl ?? {};
  if (!ddl.exists) return { label: '未生成 DDL', cls: '' };
  if (ddl.stale) return { label: 'DDL 已过期（@modelHash 不匹配）', cls: 'y' };
  if ((schema.value.lint?.ddl ?? 0) > 0) return { label: `DDL 有 ${schema.value.lint.ddl} 条校验提示`, cls: 'y' };
  return { label: `DDL 已同步（${(ddl.files ?? []).length} 个文件）`, cls: 'g' };
});
const pgVersion = computed(() => schema.value.conventions?.dialects?.postgresql?.version ?? '');
const errorCount = computed(() => (schema.value.issues ?? []).filter((i: any) => i.level === 'error').length);
const warnCount = computed(() => (schema.value.issues ?? []).filter((i: any) => i.level === 'warn').length);

async function load() {
  loading.value = true;
  try {
    schema.value = await apiGet('/api/schema');
  } catch (e: any) {
    message.error(`加载数据模型失败：${e?.message ?? e}`);
  } finally {
    loading.value = false;
  }
}

function setContext(v: string) {
  router.replace({ path: '/schema', query: v === 'all' ? {} : { context: v } });
}

function onNodeClick(m: any) {
  if (m.mapsTo) router.push({ path: `/entity/${m.mapsTo}`, query: { tab: 'storage' } });
  else message.info(`${m.name} 是基础表（kind=${m.kind ?? 'infra'}），不映射领域实体`);
}

async function validateDdl() {
  if (validating.value) return;
  validating.value = true;
  try {
    validation.value = await apiPost('/api/schema/ddl/validate', {});
    if (validation.value.ok) {
      const pg = validation.value.postgres;
      if (!validation.value.postgresConfigured) message.success('DDL 静态校验通过（未配置 STEAMER_PG_URL，跳过真实 PostgreSQL 验证）');
      else if (pg?.skipped) message.success(`DDL 静态校验通过（${pg.reason ?? 'PostgreSQL 验证已跳过'}）`);
      else if (pg?.ok) message.success(`DDL 静态校验与真实 PostgreSQL 验证通过（${pg.tables?.length ?? 0} 张表，事务回滚）`);
      else message.warning(`DDL 静态校验通过，但真实 PostgreSQL 验证失败：${pg?.error ?? '未知错误'}`);
    } else {
      message.warning(`DDL 校验发现 ${validation.value.issues.filter((i: any) => i.level === 'error').length} 个 error`);
    }
    await load();
  } catch (e: any) {
    message.error(`校验失败：${e?.message ?? e}`);
  } finally {
    validating.value = false;
  }
}

async function exportAs(format: 'mermaid' | 'dbml') {
  try {
    const r = await apiGet<any>(`/api/schema/export?format=${format}`);
    exportState.value = { show: true, format: r.format, filename: r.filename, content: r.content };
  } catch (e: any) {
    message.error(`导出失败：${e?.message ?? e}`);
  }
}

async function openDiffDraft() {
  try {
    const d = await apiGet<any>('/api/schema/diff');
    exportState.value = {
      show: true,
      format: 'sql',
      filename: 'schema-diff.sql',
      content: d.sql,
    };
    if (d.manualNotes?.length) message.warning(`迁移草稿含 ${d.manualNotes.length} 项人工确认项（已列在 SQL 注释中）`);
    else if (!d.hasChanges) message.info('当前逻辑模型与 PostgreSQL DDL 一致，无增量变更');
  } catch (e: any) {
    message.error(`生成迁移草稿失败：${e?.message ?? e}`);
  }
}

async function copyExport() {
  try {
    await navigator.clipboard.writeText(exportState.value.content);
    message.success('已复制到剪贴板');
  } catch {
    message.warning('复制失败，请手动选择文本复制');
  }
}

function downloadExport() {
  const blob = new Blob([exportState.value.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportState.value.filename;
  a.click();
  URL.revokeObjectURL(url);
}

watch(() => workspace.dirtyVersion, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <h1>数据模型</h1>
      <p>逻辑数据模型 schema/*.model.md → ER 图与 PostgreSQL DDL；只读派生，DDL 一致性由 R-DDL-* 校验</p>
      <div class="spacer"></div>
      <IntentButton
        intent="gen-ddl"
        dialect="postgresql"
        label="生成/更新 PostgreSQL DDL"
        type="primary"
        :confirm-text="'将基于 schema/*.model.md 与 conventions 生成/更新 db/ddl/postgresql/*.sql（仅 PostgreSQL，不生成 SQLite/MySQL DDL），完成后自动 refresh 并做 R-DDL 校验。继续？'"
      />
      <NButton size="small" secondary @click="exportAs('mermaid')">导出 Mermaid</NButton>
      <NButton size="small" secondary @click="exportAs('dbml')">导出 DBML</NButton>
      <NButton size="small" secondary @click="openDiffDraft">迁移草稿</NButton>
      <NButton size="small" secondary :loading="validating" @click="validateDdl">校验 DDL</NButton>
    </div>

    <div class="card card-pad summary-bar">
      <span class="chip b">模型 {{ models.length }}</span>
      <span class="chip">方言 PostgreSQL {{ pgVersion }}</span>
      <span class="chip" :class="ddlStatus.cls">{{ ddlStatus.label }}</span>
      <span v-if="errorCount" class="chip r">error {{ errorCount }}</span>
      <span v-if="warnCount" class="chip y">warn {{ warnCount }}</span>
      <span v-if="!errorCount && !warnCount" class="chip g">R-SCHEMA / R-DDL 零告警</span>
      <span class="muted mono hash">modelHash {{ schema.modelHash || '—' }}</span>
    </div>

    <div class="card graph-card">
      <div class="graph-head">
        <div>
          <b>ER 图</b>
          <span class="muted" style="margin-left: 8px">表卡片显示列与 PK/FK · 边标签为引用列与基数（引用方 N : 被引用方 1）· 点击表卡片跳转映射实体</span>
        </div>
        <NSelect
          size="small"
          style="width: 190px"
          :value="context"
          :options="contextOptions"
          @update:value="setContext"
        />
      </div>
      <div class="graph-canvas">
        <EmptyState v-if="loading" title="加载中…" />
        <EmptyState
          v-else-if="!models.length"
          title="暂无逻辑数据模型"
          description="在 schema/ 下添加 <Model>.model.md 与 conventions.md 后点击「刷新索引」"
        />
        <EmptyState v-else-if="!visibleModels.length" title="当前上下文没有数据模型" description="切换上方上下文筛选" />
        <SchemaErGraphX6
          v-else
          :models="visibleModels"
          :relations="visibleRelations"
          :colors="colors"
          @node-click="onNodeClick"
        />
      </div>
      <div class="legend-row">
        <span class="legend-item">
          <svg width="34" height="8"><line x1="0" y1="4" x2="34" y2="4" stroke="#2B7FFF" stroke-width="1.8" /></svg>
          物理外键（physical，生成 FOREIGN KEY）
        </span>
        <span class="legend-item">
          <svg width="34" height="8"><line x1="0" y1="4" x2="34" y2="4" stroke="#F0A020" stroke-width="1.8" stroke-dasharray="5 4" /></svg>
          逻辑引用（logical，跨模块不生成外键）
        </span>
        <span class="muted legend-note">上下文过滤仅作用于视图，不改数据；布局保存在 .steamer/layout/schema.json</span>
      </div>
    </div>

    <div class="card card-pad" style="margin-top: 14px">
      <div class="card-title">
        <b>模型清单（{{ visibleModels.length }}）</b>
        <small>映射实体 → 点击查看实体「存储模型」页签</small>
      </div>
      <EmptyState v-if="!visibleModels.length" title="当前范围没有模型" />
      <table v-else class="data-table">
        <thead>
          <tr><th>模型</th><th>物理表</th><th>上下文</th><th>kind</th><th>映射实体</th><th>列 / 索引</th><th>DDL</th></tr>
        </thead>
        <tbody>
          <tr v-for="m in visibleModels" :key="m.name">
            <td class="mono"><b>{{ m.name }}</b></td>
            <td class="mono">{{ m.schema ? m.schema + '.' : '' }}{{ m.table }}</td>
            <td><span class="chip" :style="{ color: colors[m.context ?? '未归属'], background: '#F4F7FC' }">{{ m.context ?? '未归属' }}</span></td>
            <td><span class="chip" :class="m.kind === 'entity' ? 'b' : (m.kind === 'join' ? 'v' : '')">{{ m.kind }}</span></td>
            <td>
              <a v-if="m.mapsTo" class="entity-link" @click="router.push({ path: `/entity/${m.mapsTo}`, query: { tab: 'storage' } })">{{ m.mapsTo }} →</a>
              <span v-else class="muted">—</span>
            </td>
            <td class="mono">{{ m.columns?.length ?? 0 }} / {{ m.indexes?.length ?? 0 }}</td>
            <td>
              <span v-if="!schema.ddl?.exists" class="chip">未生成</span>
              <span v-else-if="schema.ddl?.stale" class="chip y">过期</span>
              <span v-else class="chip g">已校验</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div class="muted" style="margin-top: 8px">
        方言类型映射：schema/conventions.md（{{ schema.conventions?.path ?? '缺失' }}）· 逻辑类型与物理 DDL 的差异由 R-DDL-01..05 报告
      </div>
    </div>

    <div class="card card-pad" style="margin-top: 14px">
      <div class="card-title">
        <b>逻辑模型 / DDL 校验（{{ (schema.issues ?? []).length }}）</b>
        <small>确定性规则 R-SCHEMA-* / R-DDL-*</small>
      </div>
      <EmptyState v-if="!(schema.issues ?? []).length" title="没有校验问题" description="逻辑模型与 PostgreSQL DDL 完全一致" />
      <div v-else class="issue-list">
        <div v-for="(i, idx) in schema.issues" :key="idx" class="issue-row">
          <span class="chip" :class="i.level === 'error' ? 'r' : (i.level === 'warn' ? 'y' : 'b')">{{ i.level }}</span>
          <span class="mono issue-rule">{{ i.ruleId }}</span>
          <span class="mono muted issue-target">{{ i.target }}</span>
          <span class="issue-msg">{{ i.message }}</span>
        </div>
      </div>
      <template v-if="validation">
        <div class="divider"></div>
        <div class="validation-box">
          <div class="row" style="gap: 8px; align-items: center">
            <b>最近一次 DDL 校验</b>
            <span class="chip" :class="validation.ok ? 'g' : 'r'">{{ validation.ok ? '静态校验通过' : '静态校验失败' }}</span>
            <span class="chip">DDL 文件 {{ validation.ddlFiles?.length ?? 0 }} 个</span>
            <span class="chip">{{ validation.postgresConfigured ? 'STEAMER_PG_URL 已配置' : '未配置 STEAMER_PG_URL（跳过真实库）' }}</span>
          </div>
          <div v-if="validation.postgres" class="muted" style="margin-top: 6px">
            <template v-if="validation.postgres.skipped">真实 PostgreSQL 验证已跳过：{{ validation.postgres.reason }}</template>
            <template v-else-if="validation.postgres.ok">真实 PostgreSQL 验证通过：创建 {{ validation.postgres.tables?.length ?? 0 }} 张表（事务内回滚，无残留）</template>
            <template v-else>真实 PostgreSQL 验证失败：{{ validation.postgres.error }}</template>
          </div>
        </div>
      </template>
    </div>

    <NModal :show="exportState.show" @update:show="v => { if (!v) exportState.show = false; }">
      <div class="export-dialog" @click.stop>
        <div class="export-head">
          <b>{{ exportState.format === 'dbml' ? 'DBML 导出' : (exportState.format === 'sql' ? 'PostgreSQL 增量迁移草稿（additive only）' : 'Mermaid ER 导出') }} · {{ exportState.filename }}</b>
          <div class="row" style="gap: 6px">
            <NButton size="tiny" secondary @click="copyExport">复制</NButton>
            <NButton size="tiny" type="primary" @click="downloadExport">下载</NButton>
            <NButton size="tiny" @click="exportState.show = false">关闭</NButton>
          </div>
        </div>
        <pre class="export-pre">{{ exportState.content }}</pre>
      </div>
    </NModal>
  </div>
</template>

<style scoped>
.summary-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
.hash { margin-left: auto; font-size: 11px; }
.graph-card { overflow: hidden; }
.graph-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 14px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.graph-canvas { position: relative; height: 620px; }
.legend-row { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 9px 14px; border-top: 1px solid var(--line); background: #FAFBFD; font-size: 11px; }
.legend-item { display: inline-flex; align-items: center; gap: 5px; color: var(--t2); }
.legend-note { flex-basis: 100%; }
.entity-link { color: var(--blue); cursor: pointer; font-size: 11.5px; }
.issue-list { display: flex; flex-direction: column; gap: 6px; }
.issue-row { display: flex; align-items: baseline; gap: 8px; font-size: 11.5px; line-height: 1.55; }
.issue-rule { font-size: 11px; color: var(--t2); flex: 0 0 auto; }
.issue-target { font-size: 10.5px; flex: 0 0 auto; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.issue-msg { flex: 1; min-width: 0; }
.validation-box { margin-top: 10px; }
.export-dialog {
  width: min(760px, 92vw); max-height: 82vh; display: flex; flex-direction: column;
  background: #fff; border-radius: 10px; padding: 14px 16px; box-shadow: 0 18px 50px rgba(15, 25, 50, .22);
}
.export-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.export-pre {
  margin: 0; padding: 10px 12px; background: #F7F9FC; border: 1px solid var(--line); border-radius: 8px;
  font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; line-height: 1.6;
  overflow: auto; max-height: 62vh; white-space: pre; color: #1F2329;
}
</style>
