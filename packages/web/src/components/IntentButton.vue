<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NModal, NTooltip } from 'naive-ui';
import { apiPost } from '@/api/client';
import { reloadSummary } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import { isWriteIntent } from '@/utils/intents';
import { message } from '@/ui';

const props = defineProps<{
  intent: string;
  entity?: string;
  stack?: string;
  detail?: string;
  path?: string;
  dialect?: string;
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
const noteOpen = ref(false);
const confirmOpen = ref(false);
const noteDraft = ref('');
const detailDraft = ref('');

const supportsDescription = computed(() => props.intent === 'revise-detail' || props.intent === 'gen-preview');
const needsConfirm = computed(() => isWriteIntent(props.intent) || !!props.confirmText);
const noteTitle = computed(() => props.intent === 'gen-preview' ? '想看什么效果（可选）' : '修订说明 / 想改什么（可选）');
const notePlaceholder = computed(() => props.intent === 'gen-preview'
  ? '例如：看看批次详情页改成左表单右状态机的效果'
  : '例如：把状态色说明改清楚，并补充失败回滚的边界情况');
const resolvedDetail = computed(() => props.detail ?? (props.intent === 'revise-detail' ? resolveUiDetailName(props.entity ?? '') : undefined));

const targetSummary = computed(() => {
  const parts: string[] = [props.intent];
  if (props.entity) parts.push(`实体 ${props.entity}`);
  if (props.stack) parts.push(`栈 ${props.stack}`);
  if (resolvedDetail.value) parts.push(`detail ${resolvedDetail.value}`);
  if (props.path) parts.push(`路径 ${props.path}`);
  if (props.dialect) parts.push(`方言 ${props.dialect}`);
  return parts.join(' · ');
});

const confirmDescription = computed(() => props.confirmText
  ?? '该操作会调用 AI 并可能写入/修改项目文件（回写后自动 refresh）。是否继续？');

onMounted(() => { void loadDetailIndex(); });

async function openNoteDialog() {
  if (loading.value || props.disabled) return;
  noteDraft.value = props.effectWish ?? '';
  detailDraft.value = props.detail ?? (props.intent === 'revise-detail' ? resolveUiDetailName(props.entity ?? '') : '');
  noteOpen.value = true;
  if (props.intent === 'revise-detail' && !props.detail) {
    await loadDetailIndex();
    if (!detailDraft.value) detailDraft.value = resolveUiDetailName(props.entity ?? '');
  }
}

function openConfirmDialog() {
  if (loading.value || props.disabled) return;
  confirmOpen.value = true;
}

function run() {
  if (loading.value || props.disabled) return;
  if (supportsDescription.value) {
    void openNoteDialog();
    return;
  }
  if (needsConfirm.value) {
    openConfirmDialog();
    return;
  }
  void submit();
}

async function submit() {
  if (loading.value) return;
  loading.value = true;
  try {
    const effectWish = noteDraft.value.trim() || props.effectWish;
    const detail = props.intent === 'revise-detail'
      ? (detailDraft.value.trim() || resolvedDetail.value || props.detail)
      : props.detail;
    const r = await apiPost(`/api/intent/${props.intent}`, {
      entity: props.entity, stack: props.stack, detail, path: props.path,
      dialect: props.dialect, effectWish,
    });
    message.success(`已发起 AI 任务：${props.label}（任务 ${String(r.taskId).slice(0, 8)}）`);
    emit('started', r.taskId);
    noteOpen.value = false;
    confirmOpen.value = false;
    reloadSummary();
    router.push(`/task/${r.taskId}`);
  } catch (e: any) {
    message.error(`发起任务失败：${e?.message ?? e}`);
  } finally {
    loading.value = false;
  }
}

function cancelNote() {
  if (loading.value) return;
  noteOpen.value = false;
}
function cancelConfirm() {
  if (loading.value) return;
  confirmOpen.value = false;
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
    将按「上下文包最小化」只带相关 spec/detail/缺口/栈配置；默认新开会话（状态在文件不在对话）<template v-if="supportsDescription">；点击可填写可选说明</template><template v-if="needsConfirm">；会写文件的意图需确认后发起</template>
  </NTooltip>

  <NModal :show="noteOpen" @update:show="v => { if (!v) cancelNote(); }">
    <div class="intent-note-dialog" @click.stop>
      <div class="ind-title">{{ label }}</div>
      <div class="ind-sub">{{ targetSummary }}</div>
      <template v-if="intent === 'revise-detail'">
        <label class="ind-label">detail 名称</label>
        <input
          v-model="detailDraft"
          class="ind-input"
          placeholder="例如 wo-ui"
          spellcheck="false"
          @keydown.ctrl.enter="submit"
          @keydown.meta.enter="submit"
        />
        <div class="ind-hint">默认取该实体已绑定的 UI detail 名；新建时自动避开已存在的 detail 名，可手动修改。</div>
      </template>
      <label class="ind-label">{{ noteTitle }}</label>
      <textarea
        v-model="noteDraft"
        class="ind-textarea"
        rows="5"
        maxlength="4000"
        :placeholder="notePlaceholder"
        @keydown.ctrl.enter="submit"
        @keydown.meta.enter="submit"
      ></textarea>
      <div class="ind-hint">不填写也可直接发起；填写后会把说明作为 effectWish 放入上下文包。</div>
      <div v-if="isWriteIntent(intent)" class="ind-warn">该任务会修改项目文件（经 AI 回写 / diff 确认后生效），请确认目标无误。</div>
      <div class="ind-foot">
        <NButton size="small" :disabled="loading" @click="cancelNote">取消</NButton>
        <NButton size="small" type="primary" :loading="loading" @click="submit">确认发起任务</NButton>
      </div>
    </div>
  </NModal>

  <NModal :show="confirmOpen" @update:show="v => { if (!v) cancelConfirm(); }">
    <div class="intent-note-dialog" @click.stop>
      <div class="ind-title">确认发起：{{ label }}</div>
      <div class="ind-sub">{{ targetSummary }}</div>
      <div class="ind-warn" style="margin-top: 12px">{{ confirmDescription }}</div>
      <div class="ind-foot">
        <NButton size="small" :disabled="loading" @click="cancelConfirm">取消</NButton>
        <NButton size="small" type="primary" :loading="loading" @click="submit">确认发起任务</NButton>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.intent-note-dialog {
  width: min(540px, 92vw); max-height: 80vh; overflow-y: auto;
  background: #fff; border-radius: 10px; padding: 16px 18px;
  box-shadow: 0 18px 50px rgba(15, 25, 50, .22);
}
.ind-title { font-size: 14px; font-weight: 650; color: var(--t1); }
.ind-sub { margin-top: 4px; font-size: 11px; color: var(--t3); line-height: 1.55; word-break: break-all; }
.ind-label { display: block; margin-top: 12px; font-size: 11.5px; color: var(--t2); }
.ind-input {
  width: 100%; margin-top: 5px; border: 1px solid var(--line); border-radius: 6px;
  padding: 6px 9px; font: inherit; font-size: 12px; line-height: 1.5; box-sizing: border-box;
}
.ind-input:focus { outline: none; border-color: var(--blue); box-shadow: 0 0 0 2px rgba(43,127,255,.12); }
.ind-textarea {
  width: 100%; margin-top: 5px; border: 1px solid var(--line); border-radius: 6px;
  padding: 8px 9px; font: inherit; font-size: 12px; line-height: 1.6; resize: vertical;
  max-height: 38vh; min-height: 92px; overflow-y: auto; box-sizing: border-box;
}
.ind-textarea:focus { outline: none; border-color: var(--blue); box-shadow: 0 0 0 2px rgba(43,127,255,.12); }
.ind-hint { margin-top: 5px; font-size: 10.5px; color: var(--t3); line-height: 1.5; }
.ind-warn {
  margin-top: 10px; background: #FFF1F2; color: #A52642; border: 1px solid #F5C2C7;
  border-radius: 6px; padding: 7px 9px; font-size: 11.5px; line-height: 1.55;
}
.ind-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
</style>
