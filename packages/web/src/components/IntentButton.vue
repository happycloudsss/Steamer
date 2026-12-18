<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NTooltip } from 'naive-ui';
import { apiPost } from '@/api/client';
import { reloadSummary } from '@/stores/workspace';
import { message } from '@/ui';

const props = defineProps<{
  intent: string;
  entity?: string;
  stack?: string;
  detail?: string;
  path?: string;
  label: string;
  type?: 'default' | 'primary' | 'info' | 'success' | 'warning' | 'error';
  size?: 'tiny' | 'small' | 'medium';
  disabled?: boolean;
  confirmText?: string;
  effectWish?: string;
}>();
const emit = defineEmits<{ (e: 'started', taskId: string): void }>();
const router = useRouter();
const loading = ref(false);

async function run() {
  if (loading.value) return;
  if (props.confirmText) {
    // 用原生 confirm 保持组件轻量；拒绝则不发起
    if (!window.confirm(props.confirmText)) return;
  }
  loading.value = true;
  try {
    const r = await apiPost(`/api/intent/${props.intent}`, {
      entity: props.entity, stack: props.stack, detail: props.detail, path: props.path,
      effectWish: props.effectWish,
    });
    message.success(`已发起 AI 任务：${props.label}（任务 ${String(r.taskId).slice(0, 8)}）`);
    emit('started', r.taskId);
    reloadSummary();
  } catch (e: any) {
    message.error(`发起任务失败：${e?.message ?? e}`);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <NTooltip trigger="hover">
    <template #trigger>
      <NButton
        :size="size ?? 'small'"
        :type="type ?? 'primary'"
        :secondary="(type ?? 'primary') !== 'primary'"
        :loading="loading"
        :disabled="disabled"
        @click.stop="run"
      >{{ label }}</NButton>
    </template>
    将按「上下文包最小化」只带相关 spec/detail/缺口/栈配置；默认新开会话（状态在文件不在对话）
  </NTooltip>
</template>
