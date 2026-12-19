<script lang="ts">
export interface RelationCardRow {
  dir?: '→' | '←';
  kindLabel: string;
  field?: string;
  fullField?: string;
  color: string;
  lineStyle: 'solid' | 'dashed' | 'dotted';
}

export interface RelationCardData {
  id: string;
  title: string;
  rows: RelationCardRow[];
}
</script>

<script setup lang="ts">
const props = defineProps<{
  card: RelationCardData;
  index: number;
}>();
</script>

<template>
  <div class="relation-card">
    <div class="rc-head">
      <span class="rc-index">{{ props.index }}</span>
      <span class="rc-title" :title="props.card.title">{{ props.card.title }}</span>
      <span class="rc-count">{{ props.card.rows.length }} 条</span>
    </div>
    <div v-for="(row, i) in props.card.rows" :key="i" class="rc-row">
      <span
        class="rc-swatch"
        :style="{ borderTopColor: row.color, borderTopStyle: row.lineStyle }"
      ></span>
      <span v-if="row.dir" class="rc-dir">{{ row.dir }}</span>
      <span class="rc-kind" :style="{ color: row.color }">{{ row.kindLabel }}</span>
      <span v-if="row.field" class="rc-field" :title="row.fullField || row.field">{{ row.field }}</span>
    </div>
  </div>
</template>

<style scoped>
.relation-card {
  box-sizing: border-box;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: #FFFFFF;
  border: 1px solid #E2E7F0;
  border-radius: 8px;
  font-family: "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", system-ui, -apple-system, sans-serif;
  transition: border-color .15s, box-shadow .15s;
}
.rc-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  line-height: 18px;
}
.rc-index {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #5B6B82;
  color: #FFFFFF;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.rc-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 650;
  color: #1F2329;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rc-count {
  flex: 0 0 auto;
  font-size: 10px;
  color: #8A94A6;
  background: #F3F5F9;
  padding: 0 6px;
  border-radius: 999px;
  line-height: 16px;
}
.rc-row {
  height: 18px;
  line-height: 18px;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 11px;
}
.rc-swatch {
  flex: 0 0 14px;
  width: 14px;
  height: 0;
  border-top-width: 2px;
  border-top-style: solid;
}
.rc-dir {
  flex: 0 0 auto;
  color: #8A94A6;
  font-size: 10.5px;
}
.rc-kind {
  flex: 0 0 auto;
  font-weight: 600;
  white-space: nowrap;
}
.rc-field {
  min-width: 0;
  color: #5B6675;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
