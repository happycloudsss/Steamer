<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiGet } from '@/api/client';
import EmptyState from '@/components/EmptyState.vue';
import { highlightCode } from '@/utils/highlight';

const route = useRoute();
const router = useRouter();
const adr = ref<any | null>(null);
const error = ref('');
const mode = ref<'rendered' | 'raw'>('rendered');
const highlighted = ref('');

async function load() {
  error.value = '';
  adr.value = null;
  try {
    const r = await apiGet(`/api/adr/${encodeURIComponent(String(route.params.id))}`);
    adr.value = r;
    highlighted.value = await highlightCode(r.raw, 'markdown');
  } catch (e: any) {
    error.value = e?.message ?? 'ADR 不存在';
  }
}

watch(() => route.params.id, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <button class="back-btn" @click="router.push('/architecture')">← 架构设计</button>
      <h1>{{ adr?.id }} · {{ adr?.title || 'ADR' }}</h1>
      <div class="spacer"></div>
      <div v-if="adr" class="seg">
        <button :class="{ on: mode === 'rendered' }" @click="mode = 'rendered'">渲染</button>
        <button :class="{ on: mode === 'raw' }" @click="mode = 'raw'">原文高亮</button>
      </div>
    </div>
    <EmptyState v-if="error" :title="error" description="返回架构设计查看全部 ADR" />
    <div v-else-if="adr" class="card card-pad">
      <div class="row wrap" style="gap: 8px; margin-bottom: 10px">
        <span class="mono chip">{{ adr.id }}</span>
        <span class="chip" :class="adr.status === 'accepted' ? 'g' : (adr.status === 'deprecated' ? 'r' : 'y')">{{ adr.status }}</span>
        <span class="muted mono">{{ adr.path }}</span>
      </div>
      <div v-if="mode === 'rendered'" class="md-body" v-html="adr.html"></div>
      <div v-else class="shiki-wrap" v-html="highlighted"></div>
    </div>
  </div>
</template>

<style scoped>
.back-btn { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 4px 9px; font-size: 11.5px; cursor: pointer; color: var(--t2); }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
.seg button { border: 0; background: #fff; padding: 4px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.shiki-wrap :deep(pre) { margin: 0; padding: 12px 14px; font-size: 12px; line-height: 1.65; border-radius: 6px; overflow: auto; }
</style>
