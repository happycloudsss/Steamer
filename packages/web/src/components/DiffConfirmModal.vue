<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NModal } from 'naive-ui';
import { html as diff2html } from 'diff2html';
import 'diff2html/bundles/css/diff2html.min.css';

const props = defineProps<{
  show: boolean;
  preview: any | null;
  loading?: boolean;
}>();
const emit = defineEmits<{ (e: 'update:show', v: boolean): void; (e: 'confirm'): void }>();

function localizeDiffHtml(html: string): string {
  return html
    .replace(/Files changed \((\d+)\)/g, '变更文件（$1）')
    .replace(/>CHANGED</g, '>已修改<')
    .replace(/>MODIFIED</g, '>已修改<')
    .replace(/>ADDED</g, '>新增<')
    .replace(/>DELETED</g, '>已删除<')
    .replace(/>RENAMED</g, '>已重命名<')
    .replace(/>COPIED</g, '>已复制<');
}

const renderedDiff = computed(() => {
  if (!props.preview?.diff) return '';
  try {
    const html = diff2html(props.preview.diff, 'line-by-line', {
      drawFileList: false,
      matching: 'lines',
      outputFormat: 'line-by-line',
    });
    return localizeDiffHtml(html);
  } catch {
    return '';
  }
});
</script>

<template>
  <NModal :show="show" @update:show="v => emit('update:show', v)" :mask-closable="!loading">
    <div class="diff-modal">
      <div class="head">
        <div>
          <div class="title">确认写入 md</div>
          <div class="subtitle mono">{{ preview?.path ?? preview?.fileName }}</div>
        </div>
        <div class="stats">
          <span class="chip g">+{{ preview?.additions ?? 0 }}</span>
          <span class="chip r">-{{ preview?.deletions ?? 0 }}</span>
        </div>
      </div>
      <div class="hint">灰色提示：网站不直写 md，每次改动先预览 diff，确认后才落盘并触发 refresh。</div>
      <div v-if="preview?.cascade" class="cascade" :class="{ warn: preview.cascade.affectedEntities?.length }">
        <b>级联影响：</b>{{ preview.cascade.message }}
        <div v-for="a in preview.cascade.affectedEntities ?? []" :key="a.name + a.reason" class="muted">
          · {{ a.name }}：{{ a.reason }}（{{ a.from }} → {{ a.to }}）
        </div>
      </div>
      <div class="diff-wrap">
        <div v-if="renderedDiff" v-html="renderedDiff"></div>
        <pre v-else class="fallback mono">{{ preview?.diff || '（无差异）' }}</pre>
      </div>
      <div class="foot">
        <NButton :disabled="loading" @click="emit('update:show', false)">取消</NButton>
        <NButton type="primary" :loading="loading" :disabled="!preview?.diff" @click="emit('confirm')">确认提交</NButton>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.diff-modal {
  width: min(880px, 92vw); max-height: 88vh; display: flex; flex-direction: column;
  background: #fff; border-radius: 10px; padding: 18px 20px; box-shadow: 0 18px 50px rgba(15, 25, 50, .22);
}
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.title { font-size: 16px; font-weight: 650; }
.subtitle { font-size: 11.5px; color: var(--t2); margin-top: 2px; }
.stats { display: flex; gap: 6px; }
.hint { font-size: 11.5px; color: var(--t2); background: #F7F8FA; border-radius: 6px; padding: 7px 10px; margin: 10px 0; }
.cascade { font-size: 12px; background: #F7F8FA; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; }
.cascade.warn { background: #FFF4E3; color: #8A5200; border: 1px solid #FFE2B8; }
.diff-wrap { flex: 1; overflow: auto; border: 1px solid var(--line); border-radius: 6px; min-height: 180px; max-height: 52vh; }
.fallback { margin: 0; padding: 10px; font-size: 11.5px; white-space: pre-wrap; }
.foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
</style>
