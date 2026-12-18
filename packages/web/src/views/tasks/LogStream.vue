<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';

const props = defineProps<{ lines: string[]; running?: boolean; height?: number }>();
const box = ref<HTMLElement | null>(null);

watch(() => props.lines.length, async () => {
  await nextTick();
  if (box.value) box.value.scrollTop = box.value.scrollHeight;
});
</script>

<template>
  <div ref="box" class="log-stream" :style="{ maxHeight: (height ?? 260) + 'px' }">
    <div v-if="!lines.length" class="log-empty">等待日志输出…</div>
    <div v-for="(l, i) in lines" :key="i" class="log-line">
      <span class="log-no">{{ String(i + 1).padStart(2, '0') }}</span>
      <span>{{ l }}</span>
    </div>
    <div v-if="running" class="log-cursor">▍</div>
  </div>
</template>

<style scoped>
.log-stream {
  background: #171C26; color: #D6DEEB; border-radius: 7px; padding: 9px 11px; overflow: auto;
  font-family: "Cascadia Code", Consolas, monospace; font-size: 11.5px; line-height: 1.7;
}
.log-empty { color: #7A879C; }
.log-line { display: flex; gap: 8px; white-space: pre-wrap; word-break: break-word; }
.log-no { color: #55627A; flex: 0 0 20px; user-select: none; }
.log-cursor { color: #57A6FF; animation: blink 1s infinite; }
@keyframes blink { 50% { opacity: 0; } }
</style>
