<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ node: any; graph?: any }>();

const data = computed(() => props.node?.getData?.() ?? {});
</script>

<template>
  <div class="ent-node" :style="{ '--ctx': data.color || '#6B7280' }" :title="data.name">
    <span class="ent-accent"></span>
    <div class="ent-body">
      <div class="ent-name">{{ data.name }}</div>
      <div class="ent-meta">
        <span class="ent-ctx">{{ data.context || '未归属' }}</span>
        <span v-if="data.stale" class="ent-stale">stale</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ent-node {
  width: 100%;
  height: 100%;
  display: flex;
  overflow: hidden;
  background: #fff;
  border: 1px solid #E5E8EF;
  border-radius: 9px;
  box-shadow: 0 2px 6px rgba(20, 30, 60, .08);
  box-sizing: border-box;
  font-family: "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", system-ui, -apple-system, sans-serif;
}
.ent-accent { width: 4px; flex: 0 0 4px; background: var(--ctx); }
.ent-body { flex: 1; min-width: 0; padding: 8px 10px; display: flex; flex-direction: column; justify-content: center; gap: 4px; }
.ent-name { font-size: 12.5px; font-weight: 650; color: #1F2329; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ent-meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ent-ctx { font-size: 10px; color: #6B7280; background: #F3F5F9; padding: 1px 6px; border-radius: 4px; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ent-stale { font-size: 10px; color: #B26A00; background: #FFF4E3; padding: 1px 6px; border-radius: 4px; font-weight: 600; }
</style>
