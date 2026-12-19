<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ state: string; label?: string; size?: number; showLabel?: boolean }>();

const LABELS: Record<string, string> = {
  complete: '自报完成', synced: '同步', done: '完成', partial: '进行中', stale: 'stale（spec 改于 impl 之后）',
  draft: '草稿', none: '无', absent: '未开始', unknown: '未知', blocked: '阻塞', running: '运行中', final: '定稿',
};

const color = computed(() => {
  switch (props.state) {
    case 'complete': case 'synced': case 'done': case 'final':
      return 'var(--green)';
    case 'partial': case 'stale': case 'draft': case 'running':
      return 'var(--orange)';
    case 'blocked': case 'none': case 'absent':
      return 'var(--red)';
    case 'unknown':
    default:
      return 'var(--gray)';
  }
});

const text = computed(() => props.label ?? LABELS[props.state] ?? props.state);
const titleText = computed(() => props.state === 'complete'
  ? '自报完成：完整度来自代码中的 @coverage / @test 声明，不代表外部独立验证'
  : text.value);
const isStale = computed(() => props.state === 'stale');
</script>

<template>
  <span class="status-dot-wrap" :title="titleText">
    <span class="dot" :class="{ stale: isStale }" :style="{ width: (size ?? 9) + 'px', height: (size ?? 9) + 'px', background: color }"></span>
    <span v-if="showLabel" class="dot-label">{{ text }}</span>
  </span>
</template>

<style scoped>
.status-dot-wrap { display: inline-flex; align-items: center; gap: 5px; }
.dot { display: inline-block; border-radius: 50%; flex: 0 0 auto; }
.dot.stale { background-image: linear-gradient(45deg, transparent 42%, rgba(255,255,255,.9) 42%, rgba(255,255,255,.9) 58%, transparent 58%); }
.dot-label { font-size: 11px; color: var(--t2); }
</style>
