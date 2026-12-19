<script setup lang="ts">
export interface LaneColumn { key: string; label: string }
export interface LaneGroup { key: string; label: string; columns: LaneColumn[] }
defineProps<{ groups: LaneGroup[] }>();
</script>

<template>
  <thead>
    <tr class="lane-groups">
      <th class="entity-col" rowspan="2">实体</th>
      <th v-for="g in groups" :key="g.key" :colspan="g.columns.length" class="lane-group" :class="'g-' + g.key">{{ g.label }}</th>
    </tr>
    <tr class="lane-cols">
      <template v-for="g in groups" :key="g.key">
        <th v-for="c in g.columns" :key="g.key + c.key" class="lane-col" :class="'g-' + g.key">{{ c.label }}</th>
      </template>
    </tr>
  </thead>
</template>

<style scoped>
.lane-groups th { text-align: center; font-size: 11px; border-bottom: 1px solid var(--line); padding: 7px 6px; white-space: nowrap; }
.lane-group.g-backend { background: #F3F8FF; color: #2366C9; }
.lane-group.g-frontend { background: #F3FBF6; color: #148049; }
.lane-group.g-arch { background: #F8F5FF; color: #5B3FBF; }
.lane-cols th { text-align: center; font-size: 10.5px; background: #FAFBFD; color: var(--t2); font-weight: 500; padding: 6px 6px; white-space: nowrap; min-width: 58px; }
.lane-col.g-backend { background: #F8FBFF; }
.lane-col.g-frontend { background: #F8FDFA; }
.lane-col.g-arch { background: #FBF9FF; }
.entity-col { text-align: left !important; vertical-align: middle !important; min-width: 132px; }
</style>
