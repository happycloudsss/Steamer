<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ node: any; graph?: any }>();

const data = computed(() => props.node?.getData?.() ?? {});
</script>

<template>
  <div
    class="mod-node"
    :class="{ cycle: data.inCycle, selected: data.selected }"
    :title="data.description || data.name"
  >
    <span class="mod-bar"></span>
    <div class="mod-body">
      <div class="mod-top">
        <span class="mod-name">{{ data.name }}</span>
        <span v-if="data.inCycle" class="mod-badge">成环</span>
      </div>
      <div class="mod-desc">{{ data.description || '未填写模块说明' }}</div>
      <div class="mod-meta">
        <span>owns {{ data.ownsCount ?? 0 }}</span>
        <span>依赖 {{ data.dependsCount ?? 0 }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mod-node {
  width: 100%;
  height: 100%;
  display: flex;
  overflow: hidden;
  box-sizing: border-box;
  background: #FFFFFF;
  border: 1px solid #DDE3EE;
  border-radius: 9px;
  box-shadow: 0 2px 6px rgba(20, 30, 60, .07);
  font-family: "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", system-ui, -apple-system, sans-serif;
  transition: border-color .15s, box-shadow .15s;
}
.mod-bar { width: 4px; flex: 0 0 4px; background: #5B7BB5; }
.mod-body { flex: 1; min-width: 0; padding: 7px 10px; display: flex; flex-direction: column; justify-content: center; gap: 3px; }
.mod-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mod-name { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 650; color: #1F2329; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mod-badge { flex: 0 0 auto; font-size: 10px; font-weight: 600; color: #C22B48; background: #FFF1F2; border: 1px solid #F5C2C7; border-radius: 4px; padding: 0 5px; line-height: 15px; }
.mod-desc { font-size: 10px; color: #6B7280; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mod-meta { display: flex; align-items: center; gap: 8px; font-size: 10px; color: #8A94A6; line-height: 14px; }
.mod-node.cycle { border-color: #F0B5BE; }
.mod-node.cycle .mod-bar { background: #D03050; }
.mod-node.selected { border-color: #2B7FFF; box-shadow: 0 0 0 2px rgba(43, 127, 255, .16), 0 2px 6px rgba(20, 30, 60, .08); }
.mod-node.selected .mod-bar { background: #2B7FFF; }
</style>
