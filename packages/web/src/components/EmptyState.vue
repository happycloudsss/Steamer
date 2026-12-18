<script setup lang="ts">
defineProps<{ title: string; description?: string }>();
</script>

<template>
  <div class="empty-state">
    <div class="icon">◌</div>
    <div class="title">{{ title }}</div>
    <div v-if="description" class="desc">{{ description }}</div>
    <slot />
  </div>
</template>

<style scoped>
.empty-state { padding: 36px 18px; text-align: center; color: var(--t3); }
.icon { font-size: 26px; margin-bottom: 6px; color: #C6CCD8; }
.title { font-size: 13px; color: var(--t2); font-weight: 600; }
.desc { font-size: 12px; margin-top: 5px; }
</style>
