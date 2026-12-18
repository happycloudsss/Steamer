<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ owner?: string; tags?: string[]; compact?: boolean }>();
const initial = computed(() => (props.owner ?? '?').replace(/^@/, '').slice(0, 1).toUpperCase());
const ownerName = computed(() => props.owner ? props.owner.replace(/^@/, '') : '未指派');
const tagColor = (t: string) => {
  if (t === 'blocked') return 'r';
  if (t === 'wip' || t === 'decision-pending') return 'y';
  if (t === 'note') return 'b';
  if (t === 'known-issue') return 'v';
  return '';
};
</script>

<template>
  <span class="entity-tag">
    <span class="avatar" :title="ownerName">{{ initial }}</span>
    <span v-if="!compact" class="owner">{{ ownerName }}</span>
    <span v-for="t in tags ?? []" :key="t" class="chip" :class="tagColor(t)">{{ t }}</span>
  </span>
</template>

<style scoped>
.entity-tag { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.avatar {
  width: 18px; height: 18px; border-radius: 50%; background: #EAF2FF; color: var(--blue);
  font-size: 10px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto;
}
.owner { font-size: 11px; color: var(--t2); }
</style>
