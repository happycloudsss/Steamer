<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import { highlightCode } from '@/utils/highlight';
import { renderMarkdown } from '@/utils/markdown';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import StatusDot from '@/components/StatusDot.vue';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ entity: string; details: any[] }>();
const router = useRouter();
const uiDetails = computed(() => (props.details ?? []).filter(d => d.kind === 'ui'));
const semanticHtml = ref<Record<string, string>>({});
const activeIdx = ref(0);

async function loadSemantic() {
  for (const d of uiDetails.value) {
    const sem = d.layers?.semantic ?? '';
    if (sem) semanticHtml.value[d.name] = await highlightCode(sem, 'yaml');
  }
}
watch(() => uiDetails.value.map(d => d.name).join(','), loadSemantic);
onMounted(() => {
  loadSemantic();
  loadDetailIndex();
});

const draftDetailName = computed(() => resolveUiDetailName(props.entity));

function presentationHtml(raw: unknown): string {
  const text = String(raw ?? '').replace(/^##[^\n]*\n?/, '');
  return renderMarkdown(text);
}
</script>

<template>
  <div>
    <div class="row" style="margin-bottom: 10px; justify-content: space-between">
      <div class="row">
        <b>UI design detail（交互语义层 + 呈现层）</b>
        <span class="chip g">交互语义层=规范</span>
        <span class="chip y">呈现层=框架相关，重放时允许重新诠释</span>
      </div>
      <IntentButton intent="revise-detail" :entity="entity" :detail="uiDetails[activeIdx]?.name ?? draftDetailName" label="让 AI 修订 UI detail" size="small" type="info" />
    </div>
    <EmptyState v-if="!uiDetails.length" title="缺 UI design detail" description="可在 specs 标 ui:false 豁免，或让 AI 起草">
      <div style="margin-top: 8px"><IntentButton intent="revise-detail" :entity="entity" :detail="draftDetailName" label="让 AI 起草 UI design detail" size="small" /></div>
    </EmptyState>
    <template v-else>
      <div class="detail-tabs">
        <button v-for="(d, i) in uiDetails" :key="d.name" :class="{ on: activeIdx === i }" @click="activeIdx = i">
          <StatusDot :state="d.status === 'final' ? 'final' : 'draft'" :size="7" />
          {{ d.title || d.name }}
          <span class="chip">{{ d.status === 'final' ? '定稿' : '草稿' }}</span>
        </button>
      </div>
      <template v-for="(d, i) in uiDetails" :key="d.name">
        <div v-if="activeIdx === i" class="ui-grid">
          <div class="card card-pad">
            <div class="card-title">
              <b>交互语义层</b>
              <div class="row">
                <span class="muted">字段→控件 / 列表列·排序·过滤 / 命令可见性·二次确认 / 状态色</span>
                <button class="link-btn" @click="router.push(`/detail/${encodeURIComponent(d.path)}`)">打开原文 →</button>
              </div>
            </div>
            <div class="shiki-wrap" v-html="semanticHtml[d.name] || '<pre>（无 YAML 语义层）</pre>'"></div>
          </div>
          <div class="card card-pad">
            <div class="card-title"><b>呈现层（框架相关）</b><small>非契约；重放时允许重新诠释</small></div>
            <div class="md-body" v-html="presentationHtml(d.layers?.presentation)"></div>
            <div class="divider"></div>
            <div class="muted">摘要：{{ d.summary || '—' }}</div>
            <div v-if="d.tension" class="tension">张力：{{ d.tension }}</div>
            <div style="margin-top: 10px">
              <IntentButton intent="revise-detail" :entity="entity" :detail="d.name" label="让 AI 修订此 detail" size="small" type="warning" />
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.detail-tabs { display: flex; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
.detail-tabs button {
  display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--line); background: #fff;
  border-radius: 6px; padding: 5px 9px; font-size: 12px; cursor: pointer; color: var(--t2);
}
.detail-tabs button.on { border-color: var(--blue); color: var(--blue); background: #F4F9FF; font-weight: 600; }
.ui-grid { display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 14px; align-items: start; }
.shiki-wrap { max-height: 520px; overflow: auto; }
.shiki-wrap :deep(pre) { margin: 0; padding: 11px 12px; font-size: 11.5px; line-height: 1.6; border-radius: 6px; font-family: "Cascadia Code", Consolas, monospace; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; }
.tension { margin-top: 8px; background: #FFF4E3; color: #8A5200; padding: 7px 9px; border-radius: 6px; font-size: 12px; }
@media (max-width: 1180px) { .ui-grid { grid-template-columns: 1fr; } }
</style>
