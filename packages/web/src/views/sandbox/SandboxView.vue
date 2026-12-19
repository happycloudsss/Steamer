<script setup lang="ts">
import { computed, defineAsyncComponent, onErrorCaptured, onMounted, ref, watch } from 'vue';
import { NButton, NModal } from 'naive-ui';
import { apiGet } from '@/api/client';
import { workspace, reloadSummary } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';
import CapabilityPreview from './slots/CapabilityPreview.vue';
import StateSim from './slots/StateSim.vue';
import AlgoTrace from './slots/AlgoTrace.vue';
import ConcurrencyStory from './slots/ConcurrencyStory.vue';
import DraftPanel from './DraftPanel.vue';

const slots = ref<any[]>([]);
const activeSlot = ref('capability');
const entities = ref<string[]>([]);
const focusEntity = ref('');
const focusUiDetail = computed(() => resolveUiDetailName(focusEntity.value));
const slotError = ref('');
const gitOpen = ref(false);
const gitData = ref<any | null>(null);
const loadingGit = ref(false);

const SLOT_COMPONENTS: Record<string, any> = {
  capability: CapabilityPreview,
  'state-sim': StateSim,
  'algo-trace': AlgoTrace,
  'concurrency-story': ConcurrencyStory,
};

const currentComp = computed(() => SLOT_COMPONENTS[activeSlot.value]);

async function load() {
  try {
    const [s, mx] = await Promise.all([
      apiGet('/api/sandbox/slots'),
      apiGet('/api/manifest/matrix'),
    ]);
    slots.value = s.slots ?? [];
    entities.value = (mx.rows ?? []).map((r: any) => r.name);
    if (!focusEntity.value || !entities.value.includes(focusEntity.value)) focusEntity.value = entities.value[0] ?? '';
  } catch { /* ignore */ }
}

function setSlot(id: string) {
  activeSlot.value = id;
  slotError.value = '';
}
function setEntity(v: string) {
  focusEntity.value = v;
}

onErrorCaptured((err) => {
  slotError.value = `槽位渲染异常（已隔离，不影响其他槽位）：${(err as any)?.message ?? err}`;
  return false;
});

async function openGit() {
  gitOpen.value = true;
  loadingGit.value = true;
  try {
    gitData.value = await apiGet('/api/git/status');
  } catch (e: any) {
    gitData.value = { repo: false, ok: false, output: e?.message ?? '获取失败' };
  } finally {
    loadingGit.value = false;
  }
}

watch(() => workspace.dirtyVersion, load);
onMounted(async () => {
  loadDetailIndex();
  await load();
  await reloadSummary();
});
</script>

<template>
  <div>
    <div class="page-head">
      <h1>设计预览</h1>
      <p>4 槽位设计辅助：前两槽声明式（L1），后两槽 + 草稿必须带「视觉示意，非仿真」标；沙箱零写入真相源</p>
      <div class="spacer"></div>
      <span class="chip g">零写入 · 不触发 refresh（草稿生成前）</span>
    </div>

    <div class="slot-tabs">
      <button v-for="s in slots" :key="s.id" :class="{ on: activeSlot === s.id }" @click="setSlot(s.id)">
        <span class="slot-name">{{ s.name }}</span>
        <span class="slot-meta">
          <span class="chip" :class="s.level === 'L1' ? 'b' : 'v'">{{ s.level }}</span>
          <span v-if="s.nonSim" class="chip y">非仿真</span>
        </span>
      </button>
      <button :class="{ on: activeSlot === 'drafts' }" @click="setSlot('drafts')">
        <span class="slot-name">草稿（gen-preview）</span>
        <span class="slot-meta"><span class="chip">{{ workspace.drafts.length }}</span></span>
      </button>
    </div>

    <div v-if="slots.length" class="slot-desc muted">
      {{ activeSlot === 'drafts' ? 'DraftPanel：生成一次性预览草稿 → iframe sandbox 隔离渲染 → postMessage 传规格数据 → 可沉淀回 UI detail' : (slots.find(s => s.id === activeSlot)?.description || '') }}
      <template v-if="slots.find(s => s.id === activeSlot)"> · 产物形态：{{ slots.find(s => s.id === activeSlot)?.artifact }}</template>
    </div>

    <div v-if="!slots.length" class="empty-note">加载槽位…</div>
    <div v-else-if="slotError" class="card card-pad">
      <EmptyState title="槽位异常已隔离" :description="slotError">
        <div style="margin-top: 8px"><NButton size="small" @click="slotError = ''; setSlot(activeSlot)">重试</NButton></div>
      </EmptyState>
    </div>
    <template v-else>
      <div v-if="activeSlot === 'drafts'">
        <DraftPanel :entities="entities" :entity="focusEntity" @update:entity="setEntity" />
      </div>
      <div v-else class="slot-host">
        <component
          :is="currentComp"
          :key="activeSlot"
          :entities="entities"
          :entity="focusEntity"
          @update:entity="setEntity"
        />
      </div>
    </template>

    <div class="zero-bar">
      <span class="zero-badge"><b>零写入</b> · specs/ {{ workspace.git.specsChanged ? '有未提交改动（非沙箱写入）' : '无变更' }} · 沙箱操作只读真相源 + 假数据</span>
      <div class="spacer"></div>
      <IntentButton
        intent="revise-detail"
        :entity="focusEntity"
        :detail="focusUiDetail"
        label="沉淀到 UI detail"
        size="small"
        type="primary"
      />
      <NButton size="small" secondary @click="openGit">查看 git status</NButton>
    </div>

    <NModal v-model:show="gitOpen" preset="card" title="git status（沙箱零写入证据）" style="width: 680px">
      <div v-if="loadingGit" class="muted">读取中…</div>
      <template v-else-if="gitData">
        <div class="row wrap" style="gap: 8px; margin-bottom: 8px">
          <span class="chip" :class="gitData.repo ? 'b' : ''">{{ gitData.repo ? 'git 仓库' : '非 git 仓库' }}</span>
          <span class="chip" :class="gitData.clean ? 'g' : 'y'">{{ gitData.clean ? '工作区干净' : '有未提交改动' }}</span>
          <span class="chip" :class="gitData.specsChanged ? 'y' : 'g'">specs/details/architecture/adr：{{ gitData.specsChanged ? '有改动' : '无改动' }}</span>
        </div>
        <pre class="git-out">{{ gitData.output || '（无输出）' }}</pre>
        <div class="muted" style="margin-top: 8px">.steamer/ 下索引、会话、草稿均为 gitignore 的本地派生文件，不会出现在 git 变更中。</div>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.slot-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.slot-tabs button {
  border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 8px 11px; cursor: pointer;
  display: inline-flex; flex-direction: column; gap: 4px; text-align: left; min-width: 150px; color: var(--t1);
}
.slot-tabs button:hover { border-color: #C7D6F5; }
.slot-tabs button.on { border-color: var(--blue); background: #F4F9FF; box-shadow: 0 0 0 2px rgba(43,127,255,.1); }
.slot-name { font-size: 12.5px; font-weight: 600; }
.slot-meta { display: flex; gap: 4px; }
.slot-desc { margin-bottom: 12px; font-size: 11.5px; line-height: 1.6; }
.zero-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 16px; padding: 10px 12px;
  border-radius: 8px; background: #F1FBF5; border: 1px solid #BFE8D2;
}
.zero-badge { font-size: 11.5px; color: #146C43; }
.git-out { background: #F7F8FA; border-radius: 6px; padding: 10px; font-size: 11.5px; max-height: 300px; overflow: auto; margin: 0; white-space: pre-wrap; font-family: Consolas, monospace; }
</style>
