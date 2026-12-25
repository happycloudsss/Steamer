<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ node: any; graph?: any }>();
const data = computed(() => props.node?.getData?.() ?? {});
const model = computed(() => data.value.model ?? {});
</script>

<template>
  <div class="st-node" :style="{ '--ctx': data.color || '#6B7280' }" :title="model.name">
    <div class="st-head">
      <span class="st-accent"></span>
      <div class="st-title">
        <div class="st-name">{{ model.name }}</div>
        <div class="st-table">{{ model.schema ? model.schema + '.' : '' }}{{ model.table }}</div>
      </div>
      <span v-if="data.context" class="st-ctx">{{ data.context }}</span>
    </div>
    <div class="st-cols">
      <div
        v-for="c in model.columns ?? []"
        :key="c.name"
        class="st-col"
        :class="{ pk: c.primaryKey, fk: c.foreignKey }"
      >
        <span class="st-key">{{ c.primaryKey ? 'PK' : (c.foreignKey ? 'FK' : '') }}</span>
        <span class="st-col-name">{{ c.name }}</span>
        <span class="st-col-type">{{ c.type }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.st-node {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  border: 1px solid #DCE2EC;
  border-radius: 9px;
  box-shadow: 0 2px 7px rgba(20, 30, 60, .08);
  box-sizing: border-box;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
}
.st-head { display: flex; align-items: center; gap: 7px; padding: 7px 9px 6px; background: #F8FAFD; border-bottom: 1px solid #E7EBF2; }
.st-accent { width: 4px; height: 26px; border-radius: 2px; background: var(--ctx); flex: 0 0 4px; }
.st-title { flex: 1; min-width: 0; }
.st-name { font-size: 12px; font-weight: 700; color: #1F2329; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.st-table { font-size: 9.5px; color: #7C8AA5; font-family: ui-monospace, Consolas, monospace; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.st-ctx { font-size: 9px; color: #6B7280; background: #EEF2F8; padding: 1px 5px; border-radius: 4px; white-space: nowrap; }
.st-cols { flex: 1; min-height: 0; padding: 4px 0; overflow: hidden; }
.st-col { display: flex; align-items: center; gap: 5px; height: 19px; padding: 0 9px; font-size: 10px; color: #374151; box-sizing: border-box; }
.st-key { width: 18px; flex: 0 0 18px; font-size: 8.5px; font-weight: 700; text-align: center; border-radius: 3px; }
.st-col.pk .st-key { color: #B26A00; background: #FFF4E3; }
.st-col.fk .st-key { color: #1E56B3; background: #EAF2FF; }
.st-col-name { flex: 1; min-width: 0; font-family: ui-monospace, Consolas, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.st-col-type { color: #8A95A8; font-size: 9px; font-family: ui-monospace, Consolas, monospace; white-space: nowrap; }
</style>
