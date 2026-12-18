<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { workspace } from '@/stores/workspace';

const router = useRouter();
const s = computed(() => workspace.summary);
const staleRate = computed(() => s.value.entityCount ? Math.round((s.value.staleCount / s.value.entityCount) * 100) : 0);
</script>

<template>
  <div class="grid-4 stat-cards">
    <div class="card card-pad stat" @click="router.push('/entities')">
      <div class="label">实体总数</div>
      <div class="value">{{ s.entityCount }}</div>
      <div class="sub">{{ s.detailCount }} 条 detail · {{ s.adrCount }} 份 ADR</div>
    </div>
    <div class="card card-pad stat" @click="router.push('/progress?filter=stale')">
      <div class="label">stale <span class="muted">（spec 改于 impl 之后）</span></div>
      <div class="value" :class="{ warn: s.staleCount > 0 }">{{ s.staleCount }}<span class="unit">/ {{ s.entityCount }}</span></div>
      <div class="sub">占比 {{ staleRate }}% · 点击筛选</div>
    </div>
    <div class="card card-pad stat" @click="router.push('/lint')">
      <div class="label">lint 问题</div>
      <div class="value lint-vals">
        <span class="red">{{ s.lint.red }}</span>
        <span class="orange">{{ s.lint.yellow }}</span>
        <span class="green">{{ s.lint.suggest }}</span>
      </div>
      <div class="sub">红=错误 · 黄=警告 · 绿=建议（不阻断）</div>
    </div>
    <div class="card card-pad stat" @click="router.push('/tasks')">
      <div class="label">CLI 任务</div>
      <div class="value">{{ s.runningTasks }}<span class="unit">运行中</span></div>
      <div class="sub">{{ s.runningTasks > 0 ? '点击查看任务进度' : 'AI 空闲 · 点击查看历史任务' }}</div>
    </div>
  </div>
</template>

<style scoped>
.stat { cursor: pointer; transition: border-color .15s, box-shadow .15s; }
.stat:hover { border-color: #C7D6F5; box-shadow: 0 4px 14px rgba(30, 60, 120, .08); }
.label { font-size: 11.5px; color: var(--t2); }
.value { font-size: 26px; font-weight: 700; line-height: 1.35; margin-top: 3px; }
.value.warn { color: var(--orange); }
.unit { font-size: 11px; color: var(--t3); font-weight: 400; margin-left: 4px; }
.sub { font-size: 10.5px; color: var(--t3); margin-top: 3px; }
.lint-vals { display: flex; gap: 10px; font-size: 22px; }
.lint-vals .red { color: var(--red); }
.lint-vals .orange { color: var(--orange); }
.lint-vals .green { color: var(--green); }
</style>
