<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton } from 'naive-ui';

const route = useRoute();
const router = useRouter();
const attempted = computed(() => route.fullPath);
</script>

<template>
  <div class="not-found">
    <div class="card card-pad nf-card">
      <div class="nf-code">404</div>
      <h1>页面不存在</h1>
      <p class="muted">找不到地址 <span class="mono">{{ attempted }}</span> 对应的页面，可能是链接写错或该资源已被移除。</p>
      <div class="row nf-actions">
        <NButton type="primary" size="small" @click="router.push('/progress')">返回进度看板</NButton>
        <NButton size="small" secondary @click="router.push('/entities')">查看实体列表</NButton>
        <NButton size="small" secondary @click="router.back()">返回上一页</NButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.not-found { display: flex; justify-content: center; padding: 60px 16px; }
.nf-card { width: min(560px, 100%); text-align: center; padding: 34px 28px; }
.nf-code { font-size: 44px; font-weight: 800; color: var(--blue); letter-spacing: 1px; line-height: 1.1; }
.nf-card h1 { font-size: 18px; margin: 10px 0 8px; }
.nf-card p { margin: 0; line-height: 1.7; word-break: break-all; }
.nf-actions { justify-content: center; margin-top: 18px; flex-wrap: wrap; }
</style>
