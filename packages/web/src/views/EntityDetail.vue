<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NInput } from 'naive-ui';
import { apiGet, apiPost } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { loadDetailIndex, nextNewDetailName, resolveUiDetailName } from '@/stores/details';
import StatusDot from '@/components/StatusDot.vue';
import EntityTag from '@/components/EntityTag.vue';
import IntentButton from '@/components/IntentButton.vue';
import DiffConfirmModal from '@/components/DiffConfirmModal.vue';
import EmptyState from '@/components/EmptyState.vue';
import SpecTab from './entity/SpecTab.vue';
import PseudoTab from './entity/PseudoTab.vue';
import UiTab from './entity/UiTab.vue';
import StorageTab from './entity/StorageTab.vue';
import { message } from '@/ui';

const route = useRoute();
const router = useRouter();
const data = ref<any | null>(null);
const error = ref('');
const activeTab = ref('spec');

const TABS = [
  { key: 'spec', label: '规格' },
  { key: 'state', label: '状态机' },
  { key: 'details', label: '设计细节' },
  { key: 'pseudo', label: '伪代码' },
  { key: 'impl', label: '实现' },
  { key: 'ui', label: '界面设计' },
  { key: 'storage', label: '存储模型' },
];

const preview = ref<any | null>(null);
const previewShow = ref(false);
const committing = ref(false);
const noteDrafts = reactive<Record<string, { body: string; tag: string }>>({});
const noteOpen = ref<string | null>(null);

const entityName = computed(() => String(route.params.name));
const uiDetailName = computed(() => data.value?.details?.find((d: any) => d.kind === 'ui')?.name ?? resolveUiDetailName(data.value?.name ?? entityName.value));
const newDetailName = computed(() => nextNewDetailName(data.value?.name ?? entityName.value));
const impls = computed(() => Object.entries(data.value?.entity?.impl ?? {}).map(([key, v]: any) => ({ key, ...v })));
const backendImpls = computed(() => impls.value.filter(i => i.side === 'backend'));
const defaultStack = computed(() => backendImpls.value[0]?.stack ?? 'python');

function backendStages(e: any) {
  const be = Object.values(e.impl ?? {}).filter((i: any) => i.side === 'backend') as any[];
  const implState = !be.length ? 'absent' : be.some(i => i.completeness === 'complete') ? 'complete' : (be.some(i => i.completeness === 'partial') ? 'partial' : 'unknown');
  return [
    { label: '规格', state: e.spec?.state === 'done' ? 'done' : e.spec?.state },
    { label: '伪代码', state: e.pseudo?.state ?? 'absent' },
    { label: '后端实现', state: implState },
    { label: '契约测试', state: e.test?.state ?? 'absent' },
    { label: 'sync', state: e.sync?.state ?? 'absent' },
  ];
}
function feStages(e: any) {
  return [
    { label: 'UI detail', state: e.fe?.uiDetail?.state ?? 'absent' },
    { label: '前端实现', state: e.fe?.impl?.state ?? 'absent' },
    { label: '交互测试', state: e.fe?.test?.state ?? 'absent' },
  ];
}
function archStages(e: any) {
  return [
    { label: '架构设计', state: e.arch?.design?.state ?? 'absent' },
    { label: '架构实现', state: e.arch?.impl?.state ?? 'absent' },
    { label: '架构检查', state: e.arch?.check?.state ?? 'absent' },
  ];
}
function completenessOf(e: any): string {
  const list = Object.values(e.impl ?? {}) as any[];
  if (!list.length) return 'none';
  const rank: Record<string, number> = { none: 0, unknown: 1, partial: 2, complete: 3 };
  return list.reduce((a, b) => (rank[a] <= rank[b.completeness] ? a : b.completeness), 'complete');
}
function annotationsFor(ref: string) {
  return (data.value?.annotations ?? []).filter((a: any) => a.target?.ref === ref || a.target?.ref?.startsWith(ref + '.') || a.target?.ref === data.value?.name);
}
function toggleNote(ref: string) {
  noteOpen.value = noteOpen.value === ref ? null : ref;
  if (!noteDrafts[ref]) noteDrafts[ref] = { body: '', tag: 'note' };
}
async function submitNote(ref: string) {
  const d = noteDrafts[ref];
  if (!d?.body?.trim()) { message.warning('请填写备注'); return; }
  try {
    await apiPost('/api/annotations', { target: { type: 'impl', ref }, body: d.body.trim(), author: 'me', tags: [d.tag] });
    d.body = '';
    noteOpen.value = null;
    message.success('备注已追加');
    await load();
  } catch (e: any) { message.error(e?.message ?? '保存失败'); }
}

async function load() {
  error.value = '';
  try {
    data.value = await apiGet(`/api/manifest/entity/${encodeURIComponent(entityName.value)}`);
    const qtab = String(route.query.tab ?? '');
    if (qtab && TABS.some(t => t.key === qtab)) activeTab.value = qtab;
    else if (!TABS.some(t => t.key === activeTab.value)) activeTab.value = 'spec';
  } catch (e: any) {
    error.value = e?.message ?? '加载失败';
    data.value = null;
  }
}
function setTab(k: string) {
  activeTab.value = k;
  router.replace({ path: `/entity/${entityName.value}`, query: k === 'spec' ? {} : { tab: k } });
}

async function requestDiff(payload: any) {
  try {
    preview.value = await apiPost('/api/diff/preview', payload);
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
    message.success(`已写入 ${r.path}，级联：${r.cascade?.message ?? '已刷新'}`);
    previewShow.value = false;
    preview.value = null;
    await load();
  } catch (e: any) {
    message.error(e?.message ?? '提交失败');
  } finally {
    committing.value = false;
  }
}

watch(() => workspace.dirtyVersion, load);
watch(() => route.params.name, () => { activeTab.value = 'spec'; load(); });
watch(() => route.query.tab, () => { const t = String(route.query.tab ?? 'spec'); if (TABS.some(x => x.key === t)) activeTab.value = t; });
onMounted(() => { load(); loadDetailIndex(); });
</script>

<template>
  <div>
    <div class="page-head">
      <button class="back-btn" @click="router.push('/entities')">← 实体</button>
      <h1>{{ entityName }}</h1>
      <p v-if="data">概览 + 标签页：规格 / 状态机 / 设计细节 / 伪代码 / 实现 / 界面设计 / 存储模型</p>
      <div class="spacer"></div>
      <template v-if="data">
        <IntentButton
          intent="replay-entity"
          :entity="data.name"
          :stack="defaultStack"
          :label="`重放 ${data.name}（${defaultStack}）`"
          type="warning"
          :confirm-text="`将按上下文包重放 ${data.name}（${defaultStack}），完成后只回写源码 @specHash 并 refresh。继续？`"
        />
        <IntentButton
          intent="revise-detail"
          :entity="data.name"
          :detail="uiDetailName"
          label="让 AI 修订 detail"
          type="info"
        />
      </template>
    </div>

    <EmptyState v-if="error" :title="error" description="检查实体名是否正确，或点击右上角「刷新索引」" />
    <template v-else-if="data">
      <!-- 首屏概览卡 -->
      <div class="card card-pad overview">
        <div class="ov-top">
          <div>
            <div class="row wrap" style="gap: 8px">
              <span class="ov-name">{{ data.name }}</span>
              <span class="chip b">{{ data.overview.context ?? '未归属' }}</span>
              <span class="chip">规格 {{ data.overview.specVersion }}</span>
              <StatusDot :state="data.overview.completeness" show-label />
              <EntityTag :owner="data.overview?.owner ?? data.entity?.owner" :tags="data.overview.tags" />
            </div>
            <div class="ov-summary">{{ data.overview.summary || '（无摘要）' }}</div>
          </div>
          <div class="ov-artifacts">
            <button class="artifact-link" @click="setTab('spec')">specs<br><span class="mono">{{ data.overview.specPath }}</span></button>
            <button class="artifact-link" @click="setTab('details')">detail<br><span>{{ data.overview.detailCount }} 条</span></button>
            <button class="artifact-link" @click="router.push('/entities?view=graph&context=' + encodeURIComponent(data.overview.context ?? ''))">关系图<br><span>只读派生</span></button>
          </div>
        </div>

        <div class="stage-cards">
          <div class="stage-card">
            <div class="sc-title">后端泳道</div>
            <div class="stage-lines">
              <span v-for="s in backendStages(data.entity)" :key="s.label" class="stage-pill"><StatusDot :state="s.state" :size="8" />{{ s.label }}</span>
            </div>
          </div>
          <div class="stage-card">
            <div class="sc-title">前端泳道</div>
            <div class="stage-lines">
              <span v-for="s in feStages(data.entity)" :key="s.label" class="stage-pill"><StatusDot :state="s.state" :size="8" />{{ s.label }}</span>
            </div>
          </div>
          <div class="stage-card">
            <div class="sc-title">架构泳道</div>
            <div class="stage-lines">
              <span v-for="s in archStages(data.entity)" :key="s.label" class="stage-pill"><StatusDot :state="s.state" :size="8" />{{ s.label }}</span>
            </div>
          </div>
          <div class="stage-card sync-card" :class="{ warn: data.entity.sync?.state === 'stale' }">
            <div class="sc-title">sync</div>
            <div class="row" style="gap: 6px">
              <StatusDot :state="data.entity.sync?.state" show-label />
              <span v-if="data.entity.staleReason" class="muted">{{ data.entity.staleReason }}</span>
            </div>
            <div class="muted mono" v-if="data.entity.sync?.specHashAtGen">生成时 @specHash {{ data.entity.sync.specHashAtGen }}<template v-if="data.entity.sync?.currentSpecHash"> · 当前 {{ data.entity.sync.currentSpecHash }}</template></div>
            <div class="muted">sync 与 completeness 分开裁定：有代码 ≠ 同步</div>
          </div>
        </div>

        <div class="ov-bottom">
          <div class="rel-block">
            <span class="muted">关系：</span>
            <span v-for="(r, i) in data.relations ?? []" :key="i" class="chip" style="cursor:pointer" @click="router.push(`/entity/${r.from === data.name ? r.to : r.from}`)">
              {{ r.from === data.name ? '→' : '←' }} {{ r.from === data.name ? r.to : r.from }} · {{ r.kind }}
            </span>
            <span v-if="!(data.relations ?? []).length" class="muted">无</span>
          </div>
          <div class="ann-block">
            <span class="muted">人工备注：</span>
            <span v-for="a in annotationsFor(data.name).slice(0, 3)" :key="a.id" class="chip" :class="a.tags?.includes('blocked') ? 'r' : (a.tags?.includes('wip') ? 'y' : 'b')" :title="a.body">{{ a.tags?.[0] }}: {{ a.body.slice(0, 26) }}</span>
            <span v-if="!annotationsFor(data.name).length" class="muted">暂无</span>
          </div>
        </div>
      </div>

      <!-- 标签页 -->
      <div class="tabbar">
        <button v-for="t in TABS" :key="t.key" :class="{ on: activeTab === t.key }" @click="setTab(t.key)">{{ t.label }}</button>
      </div>

      <div v-if="activeTab === 'spec'">
        <SpecTab :data="data" @request-diff="requestDiff" />
      </div>

      <div v-else-if="activeTab === 'state'">
        <div class="card card-pad">
          <div class="card-title">
            <b>状态机</b>
            <NButton size="small" type="primary" @click="router.push(`/state-machine/${data.name}`)">打开状态机可视化编辑器 →</NButton>
          </div>
          <div class="row wrap" style="gap: 6px; margin-bottom: 10px">
            <span v-for="s in data.spec?.states ?? []" :key="s.name" class="chip" :class="s.name === data.spec?.initial ? 'b' : (s.kind === 'final' ? 'g' : '')">
              {{ s.name }}{{ s.name === data.spec?.initial ? ' · initial' : (s.kind === 'final' ? ' · final' : '') }}
            </span>
          </div>
          <table class="data-table">
            <thead><tr><th>action</th><th>from</th><th>to</th><th>guard</th><th>raises</th></tr></thead>
            <tbody>
              <tr v-for="t in data.spec?.transitions ?? []" :key="t.action">
                <td class="mono">{{ t.action }}</td><td class="mono">{{ t.from }}</td><td class="mono">{{ t.to }}</td>
                <td class="mono muted">{{ t.guard || '—' }}</td><td>{{ t.raises?.join(', ') || '—' }}</td>
              </tr>
            </tbody>
          </table>
          <div class="muted" style="margin-top: 8px">编辑器提供拖拽/连线建转移、自动布局、Mermaid/矩阵导出；任何改动经 diff 确认后写回 Transitions 表格。</div>
        </div>
      </div>

      <div v-else-if="activeTab === 'details'">
        <div class="row" style="margin-bottom: 10px; justify-content: space-between">
          <div class="row">
            <b>绑定到 {{ data.name }} 的设计细节（{{ data.details.length }}）</b>
            <span class="muted">点击 detail 查看原文；行为细节定稿前会被列为预检张力</span>
          </div>
          <IntentButton intent="revise-detail" :entity="data.name" :detail="newDetailName" label="让 AI 新增 detail" size="small" type="info" />
        </div>
        <EmptyState v-if="!data.details.length" title="没有绑定 detail" description="让 AI 起草行为 / UI detail" />
        <div v-else class="details-grid">
          <div v-for="d in data.details" :key="d.path" class="card card-pad d-card">
            <div class="row" style="justify-content: space-between; align-items: flex-start; gap: 8px">
              <div>
                <div class="row wrap" style="gap: 6px">
                  <b>{{ d.title || d.name }}</b>
                  <span class="chip" :class="d.kind === 'ui' ? 'g' : (d.kind === 'behavior' ? 'b' : 'v')">{{ d.kind === 'ui' ? 'UI design detail' : d.kind === 'behavior' ? 'behavior detail' : d.kind }}</span>
                  <StatusDot :state="d.status === 'final' ? 'final' : 'draft'" :label="d.status === 'final' ? '定稿' : '草稿'" show-label />
                  <span v-if="d.tension" class="chip y">有张力</span>
                </div>
                <div class="muted mono" style="margin-top: 3px">{{ d.path }}</div>
              </div>
              <div class="row" style="gap: 5px">
                <NButton size="tiny" secondary @click="router.push(`/detail/${encodeURIComponent(d.path)}`)">打开原文</NButton>
                <IntentButton intent="revise-detail" :entity="data.name" :detail="d.name" label="让 AI 修订" size="tiny" type="info" />
              </div>
            </div>
            <div class="d-summary">{{ d.summary || '（无摘要）' }}</div>
            <div v-if="d.tension" class="tension">张力：{{ d.tension }}</div>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'pseudo'">
        <PseudoTab :entity="data.name" />
      </div>

      <div v-else-if="activeTab === 'impl'">
        <div class="card card-pad">
          <div class="card-title">
            <b>实现文件与同步状态（两维度：sync × completeness）</b>
            <div class="row">
              <IntentButton intent="gen-impl" :entity="data.name" stack="python" label="让 AI 生成实现" size="small" />
            </div>
          </div>
          <EmptyState v-if="!impls.length" title="暂无实现文件" description="位于 src/<stack>/ 下；文件头写 @specHash <当前spec哈希> 才会被判 synced">
            <div style="margin-top: 8px"><IntentButton intent="gen-impl" :entity="data.name" stack="python" label="生成 Python 实现" size="small" /></div>
          </EmptyState>
          <table v-else class="data-table">
            <thead>
              <tr><th>side / stack</th><th>path</th><th>sync</th><th>completeness</th><th>@specHash</th><th>test</th><th>declared coverage</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="i in impls" :key="i.key">
                <td><span class="chip b">{{ i.side }}</span> <span class="mono">{{ i.stack }}</span></td>
                <td class="mono">{{ i.path }}</td>
                <td><StatusDot :state="i.sync === 'synced' ? 'synced' : (i.sync === 'stale' ? 'stale' : 'unknown')" :label="i.sync" show-label /></td>
                <td><StatusDot :state="i.completeness" :label="i.completeness" show-label /></td>
                <td class="mono muted">{{ i.specHashAtGen ?? '缺标记' }}</td>
                <td class="mono">{{ i.testResult ? `${i.testResult.passed}/${i.testResult.total}` : '—' }}</td>
                <td class="muted">cmd: {{ i.declaredCoverage?.commands?.join(', ') || '—' }}<br>inv: {{ i.declaredCoverage?.invariants?.join(', ') || '—' }}</td>
                <td>
                  <IntentButton v-if="i.side === 'backend'" intent="replay-entity" :entity="data.name" :stack="i.stack" label="重放" size="tiny" type="warning" />
                </td>
              </tr>
            </tbody>
          </table>
          <div class="divider"></div>
          <div class="muted">
            判定确定性：completeness=complete 需测试全绿且 declared coverage 覆盖 spec 声明的全部命令/不变式；缺 @coverage 与 @test → unknown（灰色，不瞎判完成）。
            sync 由 @specHash 与当前 spec 哈希比对；CLI 回写后 refresh 自动判定。
          </div>
          <div class="impl-notes">
            <div class="row" style="justify-content: space-between; margin-top: 12px">
              <b>实现备注（追加到 annotations.jsonl）</b>
              <button class="link-btn" @click="toggleNote(`${data.name}.impl`)">+ 添加备注</button>
            </div>
            <div v-for="a in annotationsFor(`${data.name}.impl`).concat(annotationsFor(data.name).filter((a:any) => a.target?.type === 'impl'))" :key="a.id" class="ann-line">
              <span class="chip" :class="a.tags?.includes('blocked') ? 'r' : 'b'">{{ a.tags?.[0] }}</span> {{ a.body }} <span class="muted">— {{ a.author || '匿名' }}</span>
            </div>
            <div v-if="noteOpen === `${data.name}.impl`" class="note-box">
              <NInput v-model:value="noteDrafts[`${data.name}.impl`].body" type="textarea" size="small" placeholder="记录实现约定 / 已知问题 / 阻塞…" />
              <div class="row" style="margin-top: 6px; gap: 8px">
                <select v-model="noteDrafts[`${data.name}.impl`].tag" class="tag-select">
                  <option value="note">note</option><option value="wip">wip</option><option value="blocked">blocked</option><option value="known-issue">known-issue</option>
                </select>
                <NButton size="tiny" type="primary" @click="submitNote(`${data.name}.impl`)">追加保存</NButton>
                <NButton size="tiny" @click="noteOpen = null">取消</NButton>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'ui'">
        <UiTab :entity="data.name" :details="data.details" />
      </div>

      <div v-else-if="activeTab === 'storage'">
        <StorageTab :entity="data.name" />
      </div>
    </template>
    <div v-else class="empty-note">加载中…</div>

    <DiffConfirmModal v-model:show="previewShow" :preview="preview" :loading="committing" @confirm="confirmCommit" />
  </div>
</template>

<style scoped>
.back-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
.overview { margin-bottom: 14px; }
.ov-top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.ov-name { font-size: 20px; font-weight: 750; }
.ov-summary { margin-top: 7px; font-size: 12.5px; color: var(--t2); line-height: 1.6; }
.ov-artifacts { display: flex; gap: 8px; }
.artifact-link { border: 1px solid var(--line); background: #FAFBFD; border-radius: 6px; padding: 6px 9px; font-size: 10.5px; color: var(--t2); cursor: pointer; text-align: left; line-height: 1.5; }
.artifact-link:hover { border-color: #C7D6F5; background: #fff; }
.stage-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.stage-card { border: 1px solid var(--line); border-radius: 7px; padding: 9px 10px; background: #FCFDFF; }
.stage-card.sync-card.warn { background: #FFFBF3; border-color: #FFE2B8; }
.sc-title { font-size: 10.5px; color: var(--t2); font-weight: 600; margin-bottom: 6px; letter-spacing: .4px; }
.stage-lines { display: flex; flex-wrap: wrap; gap: 5px 9px; }
.stage-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--t1); }
.ov-bottom { display: flex; flex-direction: column; gap: 6px; margin-top: 11px; font-size: 11.5px; }
.rel-block, .ann-block { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.tabbar { display: flex; gap: 2px; border-bottom: 1px solid var(--line); margin-bottom: 12px; }
.tabbar button { border: 0; background: transparent; padding: 8px 14px; font-size: 12.5px; color: var(--t2); cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.tabbar button:hover { color: var(--t1); }
.tabbar button.on { color: var(--blue); font-weight: 650; border-bottom-color: var(--blue); }
.details-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; }
.d-summary { font-size: 12px; margin-top: 7px; line-height: 1.55; }
.tension { margin-top: 7px; background: #FFF4E3; color: #8A5200; padding: 6px 8px; border-radius: 5px; font-size: 11.5px; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; }
.ann-line { font-size: 11.5px; padding: 4px 0; line-height: 1.5; }
.note-box { margin-top: 8px; background: #F7F8FA; border-radius: 6px; padding: 8px; }
.tag-select { font-size: 11px; border: 1px solid var(--line); border-radius: 5px; padding: 3px 5px; background: #fff; }
@media (max-width: 1180px) {
  .stage-cards { grid-template-columns: repeat(2, 1fr); }
}
</style>
