<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import StatusDot from '@/components/StatusDot.vue';
import IntentButton from '@/components/IntentButton.vue';
import EntityTag from '@/components/EntityTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import { highlightCode } from '@/utils/highlight';

const route = useRoute();
const router = useRouter();
const detail = ref<any | null>(null);
const error = ref('');
const viewMode = ref<'rendered' | 'raw'>('rendered');
const highlighted = ref('');
const semanticHtml = ref('');
const owner = ref('');

const pathParam = computed(() => String(route.params.path ?? ''));

async function loadOwner(d: any) {
  owner.value = '';
  const entityName = d?.bindsTo?.[0];
  if (!entityName) return;
  try {
    const info = await apiGet(`/api/manifest/entity/${encodeURIComponent(entityName)}`);
    owner.value = info?.overview?.owner ?? info?.entity?.owner ?? '';
  } catch { /* 实体缺失时优雅降级为未指派 */ }
}

async function load() {
  error.value = '';
  detail.value = null;
  owner.value = '';
  try {
    let d;
    try {
      d = await apiGet(`/api/detail/${encodeURIComponent(pathParam.value)}`);
    } catch {
      // 兼容直接传 name 的路由
      d = await apiGet(`/api/detail/${encodeURIComponent(pathParam.value.split('/').pop() ?? pathParam.value)}`);
    }
    detail.value = d;
    highlighted.value = await highlightCode(d.raw, 'markdown');
    if (d.kind === 'ui' && d.layers?.semantic) {
      semanticHtml.value = await highlightCode(d.layers.semantic, 'yaml');
    }
    await loadOwner(d);
  } catch (e: any) {
    error.value = e?.message ?? '加载 detail 失败';
  }
}

watch(() => workspace.dirtyVersion, load);
watch(pathParam, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <button class="back-btn" @click="router.push('/details')">← 设计细节</button>
      <h1>{{ detail?.title || detail?.name || pathParam }}</h1>
      <div class="spacer"></div>
      <template v-if="detail">
        <IntentButton
          intent="revise-detail"
          :entity="detail.bindsTo?.[0]"
          :detail="detail.name"
          label="让 AI 修订此 detail"
          type="primary"
        />
      </template>
    </div>

    <EmptyState v-if="error" :title="error" description="detail 可能已被移除或路径不正确" />
    <template v-else-if="detail">
      <div class="card card-pad meta-card">
        <div class="row wrap" style="gap: 8px">
          <span class="chip" :class="detail.kind === 'ui' ? 'g' : (detail.kind === 'behavior' ? 'b' : 'v')">
            {{ detail.kind === 'ui' ? 'UI design detail' : detail.kind === 'behavior' ? 'behavior detail' : detail.kind }}
          </span>
          <StatusDot :state="detail.status === 'final' ? 'final' : 'draft'" :label="detail.status === 'final' ? '定稿' : '草稿'" show-label />
          <span class="muted">绑定实体：</span>
          <a v-for="e in detail.bindsTo ?? []" :key="e" class="entity-link" @click="router.push(`/entity/${encodeURIComponent(e)}`)">{{ e }}</a>
          <span v-if="!(detail.bindsTo ?? []).length" class="muted">无</span>
          <span class="muted">负责人：</span>
          <EntityTag v-if="owner" :owner="owner" />
          <span v-else class="muted">未指派</span>
          <span class="muted mono">{{ detail.path }}</span>
        </div>
        <div v-if="detail.summary" class="summary">{{ detail.summary }}</div>
        <div v-if="detail.tension" class="tension"><b>规格张力：</b>{{ detail.tension }}</div>
        <div v-if="detail.kind === 'ui'" class="ui-note">
          交互语义层是规范（字段→控件 / 状态色 / 命令可见性 / 二次确认 / 列表列与过滤）；呈现层为框架相关，重放时允许被目标栈重新诠释。
        </div>
        <div class="muted" style="margin-top: 6px">正文只读，不提供在线编辑器；编辑入口统一为「让 AI 修订」。</div>
      </div>

      <div class="view-tabs">
        <button :class="{ on: viewMode === 'rendered' }" @click="viewMode = 'rendered'">渲染视图</button>
        <button :class="{ on: viewMode === 'raw' }" @click="viewMode = 'raw'">md 原文高亮</button>
      </div>

      <div class="card card-pad main-card">
        <div v-if="viewMode === 'rendered'" class="md-body" v-html="detail.html"></div>
        <div v-else class="shiki-wrap" v-html="highlighted"></div>

        <template v-if="detail.kind === 'ui' && detail.layers?.semantic">
          <div class="divider"></div>
          <div class="card-title"><b>交互语义层（YAML 已解析为结构化规范）</b><small>code block · 重放时必带</small></div>
          <div class="shiki-wrap yaml" v-html="semanticHtml"></div>
        </template>
      </div>
    </template>
    <div v-else class="empty-note">加载 detail…</div>
  </div>
</template>

<style scoped>
.back-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
.meta-card { margin-bottom: 12px; }
.entity-link { cursor: pointer; font-weight: 600; }
.summary { margin-top: 8px; font-size: 12.5px; line-height: 1.6; color: var(--t2); }
.tension { margin-top: 8px; background: #FFF4E3; color: #8A5200; border-radius: 6px; padding: 7px 10px; font-size: 12px; }
.ui-note { margin-top: 8px; background: #F2FBF6; color: #146C43; border-radius: 6px; padding: 7px 10px; font-size: 11.5px; }
.view-tabs { display: flex; gap: 4px; margin-bottom: 8px; }
.view-tabs button { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
.view-tabs button.on { background: #EAF2FF; border-color: #C9DEFF; color: var(--blue); font-weight: 600; }
.main-card { max-width: 980px; }
.shiki-wrap :deep(pre) { margin: 0; padding: 12px 14px; font-size: 11.5px; line-height: 1.65; border-radius: 6px; overflow: auto; font-family: "Cascadia Code", Consolas, monospace; }
.shiki-wrap.yaml { border: 1px solid var(--line); border-radius: 6px; }
</style>
