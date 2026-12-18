<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { apiGet } from '@/api/client';
import { highlightCode } from '@/utils/highlight';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ entity: string }>();
const content = ref<any | null>(null);
const highlighted = ref('');
const error = ref('');

async function load() {
  error.value = '';
  content.value = null;
  try {
    const r = await apiGet(`/api/pseudo/${encodeURIComponent(props.entity)}`);
    content.value = r;
    highlighted.value = await highlightCode(r.raw, 'markdown');
  } catch (e: any) {
    error.value = e?.message ?? '暂无伪代码';
  }
}
watch(() => props.entity, load);
onMounted(load);
</script>

<template>
  <div class="card card-pad">
    <div class="card-title">
      <b>伪代码（PDL）</b>
      <div class="row">
        <span v-if="content" class="muted mono">{{ content.path }}</span>
        <IntentButton intent="gen-pseudo" :entity="entity" :label="content ? '让 AI 更新伪代码' : '让 AI 生成伪代码'" size="small" type="primary" />
      </div>
    </div>
    <EmptyState v-if="!content" :title="error || '暂无伪代码'" description="在 assets/pdl/ 放置 <Entity>.pdl.md，或让 AI 基于 spec 生成">
      <div style="margin-top: 8px"><IntentButton intent="gen-pseudo" :entity="entity" label="让 AI 生成伪代码" size="small" /></div>
    </EmptyState>
    <div v-else class="shiki-wrap" v-html="highlighted"></div>
  </div>
</template>

<style scoped>
.shiki-wrap :deep(pre) { margin: 0; padding: 12px 14px; font-size: 12px; line-height: 1.65; border-radius: 6px; overflow: auto; font-family: "Cascadia Code", Consolas, monospace; }
</style>
