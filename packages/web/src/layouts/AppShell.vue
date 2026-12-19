<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NInput, NModal, NPopselect } from 'naive-ui';
import AppIcon from '@/components/AppIcon.vue';
import { GROUPS, NAV } from '@/nav';
import {
  cleanupDrafts, initWorkspaceStream, openFolder, reloadWorkspace,
  workspace, formatRelativeTime, setIndexRefreshError,
} from '@/stores/workspace';
import { appSettings, loadAppSettings, loadCliHealth } from '@/stores/settings';
import { loadDetailIndex } from '@/stores/details';
import { apiGet, apiPost } from '@/api/client';
import { message, dialog } from '@/ui';

const route = useRoute();
const router = useRouter();
const pathModal = ref(false);
const pathInput = ref('');
const opening = ref(false);
const refreshing = ref(false);
const gitRefreshing = ref(false);

const grouped = computed(() => GROUPS.map(g => ({ group: g, items: NAV.filter(n => n.group === g) })));

function isActive(path: string): boolean {
  const p = route.path;
  if (path === '/progress') return p === '/' || p.startsWith('/progress');
  if (path === '/tasks') return p.startsWith('/tasks') || p.startsWith('/task/');
  if (path === '/entities') return p.startsWith('/entities') || p.startsWith('/entity/') || p.startsWith('/state-machine/');
  if (path === '/details') return p.startsWith('/details') || p.startsWith('/detail/');
  if (path === '/architecture') return p.startsWith('/architecture') || p.startsWith('/adr/');
  return p.startsWith(path);
}

const folderOptions = computed(() => {
  const recent = workspace.info.recent ?? [];
  const opts = recent.slice(0, 8).map(r => ({ label: r, value: r }));
  if (!recent.includes(workspace.info.root) && workspace.info.root) {
    opts.unshift({ label: workspace.info.root, value: workspace.info.root });
  }
  opts.push({ label: '输入其他路径…', value: '__input__' });
  return opts;
});

async function chooseFolder(v: string) {
  if (v === '__input__') {
    pathInput.value = '';
    pathModal.value = true;
    return;
  }
  await doOpen(v);
}

async function doOpen(path: string) {
  if (!path.trim()) return;
  opening.value = true;
  try {
    await openFolder(path.trim());
    setIndexRefreshError('');
    await loadAppSettings();
    pathModal.value = false;
    message.success(`已打开工作区：${workspace.info.name}`);
    router.push('/progress');
  } catch (e: any) {
    const raw = String(e?.message ?? '打开文件夹失败');
    const msg = raw.replace(/steamer init/g, 'npm run steamer -- init');
    if (msg.includes('索引刷新失败')) setIndexRefreshError(msg.replace(/^索引刷新失败[:：]\s*/, ''));
    message.error(msg);
  } finally {
    opening.value = false;
    void loadCliHealth();
  }
}

function cleanup() {
  if (!workspace.drafts.length) return;
  dialog.warning({
    title: '清理沙箱草稿',
    content: `将删除 .steamer/sandbox/ 下全部 ${workspace.drafts.length} 个 scratch 草稿（不影响真相源）`,
    positiveText: '清理',
    negativeText: '取消',
    onPositiveClick: async () => {
      const n = await cleanupDrafts();
      message.success(`已清理 ${n} 个草稿`);
    },
  });
}

async function refreshGit() {
  if (gitRefreshing.value) return;
  gitRefreshing.value = true;
  try {
    workspace.git = await apiGet('/api/git/status');
    message.success('git 状态已刷新');
  } catch (e: any) {
    message.error(`刷新 git 状态失败：${e?.message ?? e}`);
  } finally {
    gitRefreshing.value = false;
  }
}

async function refreshIndex() {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    const r: any = await apiPost('/api/refresh', {});
    if (r?.skipped || r?.refreshed === false) {
      message.warning('索引刷新被跳过：可能已有刷新正在进行，请稍后重试');
      return;
    }
    setIndexRefreshError('');
    await reloadWorkspace();
    workspace.dirtyVersion++;
    const version = r?.version ?? r?.indexVersion ?? workspace.summary.indexVersion;
    const stale = r?.stale ?? workspace.summary.staleCount;
    const diagCount = Array.isArray(r?.diagnostics) ? r.diagnostics.length : 0;
    message.success(`索引已刷新：v${version}${stale !== undefined ? ` · ${stale} 个 stale` : ''}${diagCount ? ` · ${diagCount} 条诊断` : ''}`);
  } catch (e: any) {
    const reason = String(e?.message ?? e);
    setIndexRefreshError(reason);
    message.error(`刷新索引失败：${reason}`);
  } finally {
    refreshing.value = false;
    void loadCliHealth();
  }
}

const gitLabel = computed(() => {
  if (!workspace.git.repo) return '非 git 仓库';
  if (workspace.git.specsChanged) return 'git 有规格改动';
  return workspace.git.clean ? 'git 状态正常' : 'git 有未提交改动';
});
const gitDotClass = computed(() => {
  if (!workspace.git.repo) return 'gray';
  return workspace.git.clean ? 'g' : 'y';
});
const isMockMode = computed(() => appSettings.adapter === 'mock');
const adapterHealthIcon = computed(() => {
  const h = appSettings.health;
  if (!h.loaded) return h.loading ? '…' : '?';
  return h.available ? '✓' : '✗';
});
const adapterHealthClass = computed(() => {
  const h = appSettings.health;
  if (!h.loaded) return 'pending';
  return h.available ? 'ok' : 'bad';
});
const adapterHealthTitle = computed(() => {
  const h = appSettings.health;
  const lines = [`适配器：${h.adapter || appSettings.adapter || '—'}`, `可执行文件：${h.bin || '—'}`];
  if (h.resolved) lines.push(`解析路径：${h.resolved}`);
  if (h.message) lines.push(h.message);
  if (!h.loaded) lines.push(h.loading ? '正在检查 CLI 状态…' : '尚未获取 CLI 状态');
  return lines.join('\n');
});

onMounted(async () => {
  initWorkspaceStream();
  await Promise.all([reloadWorkspace(), loadAppSettings()]);
  await Promise.all([loadCliHealth(), loadDetailIndex(true)]);
});
</script>

<template>
  <div class="shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="logo">S</div>
        <div>
          <div class="brand-name">Steamer</div>
          <div class="brand-sub">蒸笼 · 规格开发工作台</div>
        </div>
      </div>
      <nav class="nav">
        <div v-for="g in grouped" :key="g.group" class="nav-group">
          <div class="group-title">{{ g.group }}</div>
          <RouterLink
            v-for="item in g.items"
            :key="item.path"
            :to="item.path"
            class="nav-item"
            :class="{ active: isActive(item.path) }"
          >
            <AppIcon :name="item.icon" :size="15" />
            <span class="nav-label">{{ item.label }}</span>
            <span v-if="item.badge === 'lint' && (workspace.summary.lint.red + workspace.summary.lint.yellow) > 0" class="nav-badge warn">
              {{ workspace.summary.lint.red + workspace.summary.lint.yellow }}
            </span>
            <span v-if="item.badge === 'tasks' && workspace.summary.runningTasks > 0" class="nav-badge run">
              {{ workspace.summary.runningTasks }}
            </span>
          </RouterLink>
        </div>
      </nav>
      <div class="side-foot">
        <div class="foot-line clickable" :title="workspace.git.output || gitLabel" @click="refreshGit">
          <span class="foot-dot" :class="gitDotClass"></span>
          {{ gitLabel }}<span v-if="gitRefreshing" class="foot-more"> · 刷新中…</span><span v-else class="foot-more"> · ↻</span>
        </div>
        <div class="foot-line" :title="workspace.sseConnected ? '实时事件流已连接' : '实时事件流已断开，页面可能不是最新'">
          <span class="foot-dot" :class="workspace.sseConnected ? 'g' : 'y'"></span>
          {{ workspace.sseConnected ? '实时连接正常' : '实时连接已断开' }} · v{{ workspace.summary.indexVersion }}
        </div>
        <div class="foot-line clickable" @click="cleanup">
          <span class="foot-dot" :class="workspace.drafts.length ? 'y' : 'gray'"></span>
          草稿 {{ workspace.drafts.length }} 个<template v-if="workspace.drafts.length"> · 点击清理</template>
        </div>
      </div>
    </aside>

    <div class="main-col">
      <header class="topbar">
        <div class="tb-left">
          <NPopselect
            :options="folderOptions"
            :value="null"
            trigger="click"
            @update:value="chooseFolder"
          >
            <button class="folder-btn" title="打开文件夹 / 最近工作区">
              <AppIcon name="folder" :size="15" />
              <span class="folder-path mono">{{ workspace.info.root || '加载中…' }}</span>
              <span v-if="workspace.info.name" class="chip" title="当前项目名">{{ workspace.info.name }}</span>
              <span class="caret">▾</span>
            </button>
          </NPopselect>
        </div>

        <div class="tb-right">
          <button class="refresh-btn" :class="{ error: !!workspace.indexRefreshError }" :disabled="refreshing" title="重新扫描项目文件并重建索引" @click="refreshIndex">
            {{ refreshing ? '刷新中…' : (workspace.indexRefreshError ? '↻ 重试刷新索引' : '↻ 刷新索引') }}
          </button>

          <RouterLink v-if="isMockMode" class="tb-chip mock-chip" to="/settings" title="当前 AI 适配器为 mock（离线演示），不会调用真实 CLI">
            Mock 模式
          </RouterLink>
          <RouterLink
            v-else-if="appSettings.adapter"
            class="tb-chip adapter-chip"
            :class="adapterHealthClass"
            to="/settings"
            :title="adapterHealthTitle"
          >
            适配器 {{ appSettings.adapter }} {{ adapterHealthIcon }}
          </RouterLink>

          <RouterLink class="tb-chip stale-chip" :class="{ zero: workspace.summary.staleCount === 0 }" to="/progress?filter=stale" title="stale 实体数">
            <span class="dot-inline" :style="{ background: workspace.summary.staleCount ? 'var(--orange)' : 'var(--green)' }"></span>
            {{ workspace.summary.staleCount }} stale
          </RouterLink>

          <RouterLink class="tb-lint" to="/lint" title="lint：红 / 黄 / 建议">
            <span class="lint-item"><i style="background: var(--red)"></i>{{ workspace.summary.lint.red }}</span>
            <span class="lint-item"><i style="background: var(--orange)"></i>{{ workspace.summary.lint.yellow }}</span>
            <span class="lint-item"><i style="background: var(--green)"></i>{{ workspace.summary.lint.suggest }}</span>
          </RouterLink>

          <RouterLink class="tb-chip task-chip" to="/tasks" title="AI 任务">
            <span class="dot-inline" :class="{ spinning: workspace.summary.runningTasks > 0 }" :style="{ background: workspace.summary.runningTasks > 0 ? 'var(--blue)' : 'var(--gray)' }"></span>
            <template v-if="workspace.summary.runningTasks > 0">AI 任务 {{ workspace.summary.runningTasks }} 运行中</template>
            <template v-else>AI 空闲</template>
          </RouterLink>

          <span class="tb-version mono" :title="workspace.summary.updatedAt ? '更新于 ' + formatRelativeTime(workspace.summary.updatedAt) : ''">
            索引 v{{ workspace.summary.indexVersion }}
            <span v-if="workspace.updatedFlash" class="updated-flash">已更新</span>
            <span v-else-if="workspace.loading" class="muted">加载中…</span>
          </span>

          <RouterLink class="gear" to="/settings" title="设置">
            <AppIcon name="settings" :size="17" />
          </RouterLink>
        </div>
      </header>

      <div v-if="workspace.indexRefreshError" class="index-error-banner" role="alert">
        <span class="ieb-text">索引刷新失败：{{ workspace.indexRefreshError }}</span>
        <button class="ieb-retry" :disabled="refreshing" @click="refreshIndex">{{ refreshing ? '刷新中…' : '重试' }}</button>
      </div>

      <main class="content">
        <div v-if="isMockMode" class="mock-banner">
          当前为 <b>Mock 演示模式</b>：AI 任务不会调用真实 CLI，产出仅用于演示。可在
          <RouterLink to="/settings">设置</RouterLink> 中切换适配器。
        </div>
        <RouterView />
      </main>
    </div>

    <NModal v-model:show="pathModal" preset="card" title="打开文件夹" style="width: 560px">
      <div class="muted" style="margin-bottom: 8px">输入项目根目录绝对路径（包含 specs/ 或 .steamer/ 的文件夹）。</div>
      <NInput v-model:value="pathInput" placeholder="例如 /path/to/your-project" @keyup.enter="doOpen(pathInput)" />
      <div class="row" style="justify-content: flex-end; margin-top: 14px; gap: 8px">
        <NButton @click="pathModal = false">取消</NButton>
        <NButton type="primary" :loading="opening" @click="doOpen(pathInput)">打开并 refresh</NButton>
      </div>
    </NModal>
  </div>
</template>

<style scoped>
.shell { display: flex; height: 100%; min-width: 1024px; overflow: hidden; }
.sidebar {
  width: var(--side-w); flex: 0 0 var(--side-w); height: 100%; min-height: 0; background: var(--side); color: #C9D1E0;
  display: flex; flex-direction: column; overflow: hidden;
}
.brand { display: flex; align-items: center; gap: 10px; padding: 18px 16px 14px; }
.logo {
  width: 30px; height: 30px; border-radius: 8px; background: linear-gradient(135deg, #2B7FFF, #5F8BFF);
  color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 16px;
}
.brand-name { font-size: 15px; font-weight: 700; color: #fff; letter-spacing: .3px; }
.brand-sub { font-size: 10px; color: #8A94A8; margin-top: 1px; }
.nav { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 10px; overscroll-behavior: contain; }
.nav-group { margin-bottom: 10px; }
.group-title { font-size: 10px; color: #6D7890; padding: 9px 8px 5px; letter-spacing: 1px; }
.nav-item {
  display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 6px; color: #B9C2D4;
  font-size: 12.5px; text-decoration: none; position: relative; margin-bottom: 2px;
}
.nav-item:hover { background: rgba(255, 255, 255, .06); color: #fff; text-decoration: none; }
.nav-item.active { background: #2B7FFF; color: #fff; font-weight: 600; }
.nav-label { flex: 1; }
.nav-badge { font-size: 10px; border-radius: 9px; padding: 1px 6px; font-weight: 600; }
.nav-badge.warn { background: #F0A020; color: #3A2600; }
.nav-badge.run { background: #57A6FF; color: #082047; }
.side-foot { border-top: 1px solid rgba(255,255,255,.08); padding: 10px 14px 12px; font-size: 10.5px; color: #8F9AAF; }
.foot-line { display: flex; align-items: center; gap: 6px; padding: 3px 0; line-height: 1.5; }
.foot-line.clickable { cursor: pointer; }
.foot-line.clickable:hover { color: #D8E2F5; }
.foot-more { color: #6D7890; }
.foot-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex: 0 0 auto; }
.foot-dot.g { background: #18A058; }
.foot-dot.y { background: #F0A020; }
.foot-dot.gray { background: #6B7280; }

.main-col { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; height: 100%; }
.topbar {
  height: 52px; flex: 0 0 52px; background: #fff; border-bottom: 1px solid var(--line);
  display: flex; align-items: center; justify-content: space-between; padding: 0 16px; gap: 12px;
}
.tb-left { min-width: 0; flex: 1; display: flex; }
.folder-btn {
  display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--line); background: #FAFBFD;
  border-radius: 6px; padding: 5px 9px; cursor: pointer; color: var(--t1); max-width: 100%; min-width: 0;
}
.folder-btn:hover { border-color: #C9D4E8; background: #fff; }
.folder-path { font-size: 11px; color: var(--t2); max-width: 300px; min-width: 0; flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left; }
.caret { color: var(--t3); font-size: 10px; }
.tb-right { display: flex; align-items: center; gap: 10px; flex: 0 0 auto; }
.refresh-btn {
  display: inline-flex; align-items: center; border: 1px solid var(--line); background: #FAFBFD;
  border-radius: 6px; padding: 5px 9px; font-size: 11.5px; color: var(--t1); cursor: pointer; white-space: nowrap;
}
.refresh-btn:hover:not(:disabled) { border-color: #C9D4E8; background: #fff; }
.refresh-btn:disabled { opacity: .6; cursor: default; }
.refresh-btn.error { border-color: #F5C2C7; background: #FDECEF; color: #B23850; }
.mock-chip { background: #FFF4E3; color: #9A5B00; font-weight: 600; border-color: #FFE2B8; }
.adapter-chip { font-weight: 600; }
.adapter-chip.ok { background: #E7F7EE; color: #148049; border-color: #BFE8D0; }
.adapter-chip.bad { background: #FDECEF; color: #B23850; border-color: #F5C2C7; }
.adapter-chip.pending { background: #F1F3F7; color: var(--t2); }
.index-error-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  background: #FDECEF; color: #B23850; border-bottom: 1px solid #F5C2C7;
  padding: 7px 16px; font-size: 11.5px; line-height: 1.5; flex: 0 0 auto;
}
.ieb-text { min-width: 0; word-break: break-word; }
.ieb-retry { border: 1px solid #E7A6B0; background: #fff; color: #B23850; border-radius: 5px; padding: 2px 9px; font-size: 11px; cursor: pointer; flex: 0 0 auto; }
.ieb-retry:hover:not(:disabled) { background: #FFF5F7; }
.ieb-retry:disabled { opacity: .6; cursor: default; }
.tb-chip, .tb-lint {
  display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--t1);
  padding: 5px 8px; border-radius: 6px; border: 1px solid transparent; text-decoration: none;
}
.tb-chip:hover, .tb-lint:hover { background: #F4F6FA; text-decoration: none; }
.stale-chip { background: #FFF4E3; color: #9A5B00; }
.stale-chip.zero { background: #E7F7EE; color: #148049; }
.dot-inline { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
.dot-inline.spinning { animation: pulse 1.1s infinite ease-in-out; }
@keyframes pulse { 0%, 100% { opacity: .35; transform: scale(.8); } 50% { opacity: 1; transform: scale(1.15); } }
.tb-lint { gap: 8px; }
.lint-item { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; }
.lint-item i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.tb-version { font-size: 11px; color: var(--t2); white-space: nowrap; }
.updated-flash { color: #148049; background: #E7F7EE; padding: 1px 5px; border-radius: 4px; margin-left: 4px; }
.gear { color: var(--t2); display: inline-flex; padding: 6px; border-radius: 6px; }
.gear:hover { background: #F4F6FA; color: var(--t1); }
.content { flex: 1; min-height: 0; overflow-y: auto; overflow-x: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 18px 22px 40px; }
.mock-banner { background: #FFF4E3; color: #8A5200; border: 1px solid #FFE2B8; border-radius: 6px; padding: 7px 11px; font-size: 11.5px; margin-bottom: 12px; }
.mock-banner a { color: #8A5200; text-decoration: underline; }
@media (max-width: 1180px) {
  .folder-path { max-width: 160px; }
  .tb-right { gap: 6px; }
  .tb-version { display: none; }
}
</style>
