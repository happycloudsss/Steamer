<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NInput, NSelect } from 'naive-ui';
import { apiDelete, apiGet, apiPost } from '@/api/client';
import { onSse } from '@/api/events';
import { workspace, reloadSummary } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import NonSimBadge from '@/components/NonSimBadge.vue';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';
import { confirmDialog, message } from '@/ui';

const props = defineProps<{ entities: string[]; entity: string }>();
const emit = defineEmits<{ (e: 'update:entity', v: string): void }>();
const router = useRouter();

const drafts = ref<any[]>([]);
const effectWish = ref('');
const draftName = ref('');
const generating = ref(false);
const selected = ref<any | null>(null);
const iframeEl = ref<HTMLIFrameElement | null>(null);
const sandboxDir = ref('.steamer/sandbox/');
let unsubs: (() => void)[] = [];

const entityOptions = computed(() => props.entities.map(e => ({ label: e, value: e })));

async function loadDrafts() {
  try {
    const r = await apiGet('/api/sandbox/drafts');
    drafts.value = r.drafts ?? [];
    sandboxDir.value = r.sandboxDir ?? sandboxDir.value;
    if (selected.value) {
      const still = drafts.value.find(d => d.name === selected.value.name);
      if (!still) selected.value = null;
    }
  } catch { /* ignore */ }
}

function slug(s: string): string {
  return s.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

async function generate() {
  if (!props.entity) { message.warning('请选择实体'); return; }
  const name = draftName.value.trim() || slug(`${props.entity}-${effectWish.value || 'preview'}`) || `${props.entity.toLowerCase()}-preview`;
  const ok = await confirmDialog({
    title: '确认发起 gen-preview',
    content: `将为实体 ${props.entity} 生成一次性预览草稿到 .steamer/sandbox/${name}/（scratch，不修改 specs/ details/ src/）。是否继续？`,
    positiveText: '发起任务',
  });
  if (!ok) return;
  generating.value = true;
  try {
    const r = await apiPost('/api/intent/gen-preview', {
      entity: props.entity,
      path: name,
      effectWish: effectWish.value.trim(),
    });
    message.success(`已发起 gen-preview 任务（${String(r.taskId).slice(0, 8)}），草稿将生成到 .steamer/sandbox/${name}/`);
    effectWish.value = '';
    draftName.value = '';
    reloadSummary();
    router.push(`/task/${r.taskId}`);
  } catch (e: any) {
    message.error(e?.message ?? '生成预览失败');
  } finally {
    generating.value = false;
  }
}

function preview(d: any) {
  selected.value = d;
}
function closePreview() {
  selected.value = null;
}

async function removeDraft(d: any) {
  if (!window.confirm(`删除草稿 ${d.name}？只影响 .steamer/sandbox/，不触碰 specs/`)) return;
  try {
    await apiDelete(`/api/sandbox/drafts/${encodeURIComponent(d.name)}`);
    if (selected.value?.name === d.name) selected.value = null;
    message.success('草稿已删除');
    await loadDrafts();
    reloadSummary();
  } catch (e: any) { message.error(e?.message ?? '删除失败'); }
}

async function sendSpecToIframe() {
  if (!iframeEl.value?.contentWindow || !selected.value) return;
  const entity = selected.value.meta?.entity || props.entity;
  let payload: any = { entity };
  try {
    const [model, entityData] = await Promise.all([
      apiGet(`/api/sandbox/model/${encodeURIComponent(entity)}`),
      apiGet(`/api/manifest/entity/${encodeURIComponent(entity)}`).catch(() => null),
    ]);
    payload = {
      entity,
      fields: model.ui?.fields,
      states: model.states,
      commands: model.ui?.commands,
      overview: entityData?.overview,
    };
  } catch { /* send minimal */ }
  iframeEl.value.contentWindow.postMessage({ type: 'steamer:spec', payload }, '*');
}

function onIframeMessage(ev: MessageEvent) {
  if (ev.data?.type === 'steamer:draft-ready') {
    sendSpecToIframe();
  }
}

const iframeSrc = computed(() => selected.value ? `/sandbox-static/${encodeURIComponent(selected.value.name)}/index.html` : '');
const settlementDetail = computed(() => resolveUiDetailName(selected.value?.meta?.entity || props.entity));
const settlementWish = computed(() => {
  if (!selected.value) return '';
  const metaWish = selected.value.meta?.effectWish;
  return metaWish
    ? `根据预览草稿 ${selected.value.name} 沉淀：${metaWish}`
    : `根据预览草稿 ${selected.value.name} 沉淀到 UI detail`;
});

watch(() => workspace.dirtyVersion, loadDrafts);
onMounted(() => {
  loadDrafts();
  loadDetailIndex();
  window.addEventListener('message', onIframeMessage);
  unsubs.push(onSse('task.done', () => { setTimeout(() => { loadDrafts(); reloadSummary(); }, 150); }));
});
onUnmounted(() => {
  window.removeEventListener('message', onIframeMessage);
  unsubs.forEach(u => u());
});
</script>

<template>
  <div class="draft-panel">
    <div class="card card-pad">
      <div class="card-title">
        <b>草稿生成器 · gen-preview</b>
        <small>输出圈定在 .steamer/sandbox/&lt;name&gt;/ · scratch 临时草稿</small>
      </div>
      <div class="gen-grid">
        <div>
          <label class="lbl">目标实体</label>
          <NSelect :value="entity" :options="entityOptions" size="small" @update:value="(v: string) => emit('update:entity', v)" />
        </div>
        <div>
          <label class="lbl">草稿目录名（可选）</label>
          <NInput v-model:value="draftName" size="small" placeholder="自动生成" />
        </div>
        <div class="span2">
          <label class="lbl">想看什么效果（effectWish）</label>
          <NInput v-model:value="effectWish" size="small" placeholder="例如：看看批次详情页改成左表单右状态机的效果" @keyup.enter="generate" />
        </div>
        <div class="span2 row">
          <NButton type="primary" size="small" :loading="generating" @click="generate">生成一次性预览草稿</NButton>
          <span class="muted">上下文包只带：目标 spec + UI 交互语义层 + 目标栈 + 本效果描述；不改真相源、不写 index.db、不触发 refresh</span>
        </div>
      </div>
    </div>

    <div class="draft-grid" style="margin-top: 14px">
      <div class="card card-pad">
        <div class="card-title">
          <b>沙箱草稿（{{ drafts.length }}）</b>
          <small class="mono">{{ sandboxDir }}</small>
        </div>
        <EmptyState v-if="!drafts.length" title="暂无草稿" description="填写「想看什么效果」生成 gen-preview 草稿；scratch 临时草稿可随时清空" />
        <div v-for="d in drafts" :key="d.name" class="draft-card" :class="{ active: selected?.name === d.name }">
          <div class="row" style="justify-content: space-between; align-items: flex-start; gap: 8px">
            <div>
              <div class="row wrap" style="gap: 6px">
                <b>{{ d.name }}</b>
                <span class="scratch-chip">scratch 临时草稿</span>
                <span class="chip y">非仿真</span>
              </div>
              <div class="muted" style="margin-top: 3px">{{ d.meta?.intent || 'gen-preview' }} · 实体 {{ d.meta?.entity || '—' }} · {{ (d.files ?? []).join(', ') }}</div>
              <div v-if="d.meta?.effectWish" class="muted">效果：{{ d.meta.effectWish }}</div>
            </div>
            <div class="row" style="gap: 5px">
              <NButton size="tiny" type="primary" secondary @click="preview(d)">预览</NButton>
              <NButton size="tiny" type="error" secondary @click="removeDraft(d)">删除</NButton>
            </div>
          </div>
        </div>
      </div>

      <div class="card card-pad preview-card">
        <div class="card-title">
          <b>草稿预览</b>
          <small v-if="selected" class="mono">/sandbox-static/{{ selected.name }}/index.html</small>
        </div>
        <template v-if="selected">
          <NonSimBadge>此预览为一次性视觉草稿（scratch），非仿真、非验收依据；未修改 specs/ details/ src/</NonSimBadge>
          <div class="iframe-frame">
            <div class="frame-bar">
              <span class="scratch-chip">scratch 临时草稿</span>
              <span class="muted mono">{{ selected.name }}</span>
              <div class="spacer"></div>
              <button class="link-btn" @click="closePreview">关闭预览</button>
            </div>
            <iframe
              ref="iframeEl"
              :src="iframeSrc"
              sandbox="allow-scripts"
              class="draft-iframe"
              title="草稿预览"
              @load="sendSpecToIframe"
            ></iframe>
          </div>
          <div class="row" style="margin-top: 10px; gap: 8px; flex-wrap: wrap">
            <IntentButton
              intent="revise-detail"
              :entity="selected.meta?.entity || entity"
              :detail="settlementDetail"
              :effect-wish="settlementWish"
              label="沉淀到 UI detail"
              size="small"
              type="primary"
            />
            <span class="muted">将修订 UI detail：<span class="mono">{{ settlementDetail }}</span>；草稿满意后，把交互结论沉淀回 details/（走 AI 修订 + diff 确认）</span>
          </div>
        </template>
        <EmptyState v-else title="选择一个草稿进行预览" description="预览经 iframe sandbox=allow-scripts 隔离；主应用通过 postMessage 传入规格数据" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.lbl { display: block; font-size: 11px; color: var(--t2); margin-bottom: 4px; }
.gen-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.span2 { grid-column: 1 / -1; }
.draft-grid { display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: 14px; align-items: start; }
.draft-card { border: 1px solid var(--line); border-radius: 7px; padding: 9px 11px; margin-bottom: 8px; background: #FCFDFF; }
.draft-card.active { border-color: #BFD8FF; background: #F6FAFF; }
.scratch-chip { font-size: 10px; border: 1px dashed #9CA3AF; color: #6B7280; border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
.iframe-frame { border: 1px solid var(--line); border-radius: 7px; overflow: hidden; }
.frame-bar { display: flex; align-items: center; gap: 8px; padding: 6px 9px; background: #FAFBFD; border-bottom: 1px solid var(--line); }
.draft-iframe { width: 100%; height: 390px; border: 0; display: block; background: #fff; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; }
@media (max-width: 1180px) {
  .draft-grid { grid-template-columns: 1fr; }
  .gen-grid { grid-template-columns: 1fr; }
}
</style>
