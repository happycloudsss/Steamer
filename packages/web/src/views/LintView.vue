<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NSelect } from 'naive-ui';
import { apiGet, apiPost } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { loadDetailIndex, resolveUiDetailName } from '@/stores/details';
import IntentButton from '@/components/IntentButton.vue';
import EmptyState from '@/components/EmptyState.vue';
import { message } from '@/ui';

const route = useRoute();
const router = useRouter();
const issues = ref<any[]>([]);
const annotations = ref<any[]>([]);
const entities = ref<string[]>([]);
const selected = ref('');
const preflight = ref<any | null>(null);
const preLoading = ref(false);
const levelFilter = ref<'all' | 'error' | 'warn' | 'suggestion' | 'info'>('all');
const noteOpen = ref<string | null>(null);
const noteDraft = reactive<Record<string, { body: string; tag: string }>>({});

const filtered = computed(() => {
  if (levelFilter.value === 'all') return issues.value;
  return issues.value.filter(i => i.level === levelFilter.value);
});
const levelCounts = computed(() => ({
  error: issues.value.filter(i => i.level === 'error').length,
  warn: issues.value.filter(i => i.level === 'warn').length,
  suggestion: issues.value.filter(i => i.level === 'suggestion').length,
  info: issues.value.filter(i => i.level === 'info').length,
}));

const suggestions = computed(() => issues.value.filter(i => i.level === 'suggestion'));
const deterministic = computed(() => issues.value.filter(i => i.level !== 'suggestion'));

function levelClass(l: string) {
  return l === 'error' ? 'err' : l === 'warn' ? 'warn' : l === 'suggestion' ? 'sug' : 'info';
}
function levelLabel(l: string) {
  return l === 'error' ? '红 · 错误' : l === 'warn' ? '黄 · 警告' : l === 'suggestion' ? '建议' : '信息';
}
function annotationsFor(target: string) {
  return annotations.value.filter(a => a.target?.ref === target || a.target?.ref?.startsWith(target + ':') || target.startsWith(a.target?.ref ?? '__'));
}
function toggleNote(target: string) {
  noteOpen.value = noteOpen.value === target ? null : target;
  if (!noteDraft[target]) noteDraft[target] = { body: '', tag: 'note' };
}
async function submitNote(target: string) {
  const d = noteDraft[target];
  if (!d?.body?.trim()) { message.warning('请填写备注内容'); return; }
  try {
    await apiPost('/api/annotations', {
      target: { type: 'lint', ref: target },
      body: d.body.trim(),
      author: 'me',
      tags: [d.tag],
    });
    message.success('备注已追加到 annotations（refresh 不会冲掉）');
    d.body = '';
    noteOpen.value = null;
    await loadAnnotations();
  } catch (e: any) {
    message.error(e?.message ?? '添加备注失败');
  }
}
async function loadAnnotations() {
  annotations.value = (await apiGet('/api/annotations').catch(() => ({ annotations: [] }))).annotations ?? [];
}

async function loadPreflight(entity: string) {
  if (!entity) return;
  preLoading.value = true;
  try {
    preflight.value = await apiGet(`/api/preflight/${encodeURIComponent(entity)}`);
  } catch {
    preflight.value = null;
  } finally {
    preLoading.value = false;
  }
}

async function load() {
  try {
    const data = await apiGet('/api/lint');
    issues.value = data.issues ?? [];
    annotations.value = data.annotations ?? [];
    entities.value = data.entities ?? [];
    const q = String(route.query.entity ?? '');
    if (!selected.value) {
      selected.value = (q && entities.value.includes(q)) ? q : (entities.value[0] ?? '');
    }
    if (selected.value) await loadPreflight(selected.value);
  } catch { /* ignore */ }
}

function selectEntity(v: string) {
  selected.value = v;
  loadPreflight(v);
  router.replace({ path: '/lint', query: { ...route.query, entity: v } });
}

function issueEntity(i: any): string {
  return i.entity || String(i.target).split('.')[0] || selected.value;
}
function suggestionDetail(i: any): string {
  const m = String(i.message).match(/detail\s+([\w-]+)/);
  if (m) return m[1];
  return resolveUiDetailName(issueEntity(i));
}
function fixStack(i: any): string {
  const m = String(i.target ?? '').match(/\.impl\.[^:]+:([\w-]+)/);
  return m?.[1] || 'python';
}
function targetRoute(i: any): string {
  const t = String(i.target ?? '').trim();
  const entity = i.entity || selected.value;
  if (!t) return entity ? `/entity/${encodeURIComponent(entity)}` : '/entities';
  if (t.startsWith('details/')) {
    return `/detail/${encodeURIComponent(t.slice('details/'.length))}`;
  }
  if (t.startsWith('specs/')) {
    const name = t.slice('specs/'.length).replace(/\.spec\.md$/i, '');
    return `/entity/${encodeURIComponent(name)}?tab=spec`;
  }
  if (t.startsWith('module:') || t.startsWith('architecture/')) return '/architecture';
  if (t.startsWith('adr/')) {
    return `/adr/${encodeURIComponent(t.slice(4).replace(/\.md$/i, ''))}`;
  }
  if (t.includes('.impl.')) {
    const e = t.split('.impl.')[0] || entity;
    return `/entity/${encodeURIComponent(e)}?tab=impl`;
  }
  if (t.includes('→') || t.includes('->')) {
    const first = t.split(/→|->/)[0];
    if (entity && t.includes(entity)) return `/entity/${encodeURIComponent(entity)}`;
    if (first && /^[A-Za-z_][\w]*$/.test(first)) return `/entity/${encodeURIComponent(first)}`;
    return '/entities';
  }
  if (entity && (t === entity || t.startsWith(entity + '.'))) {
    return `/entity/${encodeURIComponent(entity)}${t.includes('.impl') ? '?tab=impl' : ''}`;
  }
  const first = t.split('.')[0];
  return first ? `/entity/${encodeURIComponent(first)}` : '/entities';
}

watch(() => workspace.dirtyVersion, () => { load(); });
onMounted(() => { load(); loadDetailIndex(); });
</script>

<template>
  <div>
    <div class="page-head">
      <h1>规格检查</h1>
      <p>确定性规则（可复现）+ 离线启发式建议（不阻断）+ 三组重放预检</p>
      <div class="spacer"></div>
      <div class="seg">
        <button :class="{ on: levelFilter === 'all' }" @click="levelFilter = 'all'">全部 {{ issues.length }}</button>
        <button :class="{ on: levelFilter === 'error' }" @click="levelFilter = 'error'">红 {{ levelCounts.error }}</button>
        <button :class="{ on: levelFilter === 'warn' }" @click="levelFilter = 'warn'">黄 {{ levelCounts.warn }}</button>
        <button :class="{ on: levelFilter === 'suggestion' }" @click="levelFilter = 'suggestion'">建议 {{ levelCounts.suggestion }}</button>
        <button :class="{ on: levelFilter === 'info' }" @click="levelFilter = 'info'">信息 {{ levelCounts.info }}</button>
      </div>
    </div>

    <div class="lint-grid">
      <div class="card issues-card">
        <div class="card-title" style="padding: 12px 14px 0">
          <b>问题列表</b>
          <small>红/黄不回写；点右侧添加备注（JSONL 追加）</small>
        </div>
        <EmptyState v-if="!filtered.length" title="没有匹配的问题" description="切换筛选查看其它级别" />
        <div v-else class="issue-list">
          <div v-for="(i, idx) in filtered" :key="i.ruleId + ':' + i.target + ':' + idx" class="issue" :class="levelClass(i.level)">
            <div class="issue-head">
              <span class="rule-id mono">{{ i.ruleId }}</span>
              <span class="level-text">{{ levelLabel(i.level) }}</span>
              <span v-if="i.level === 'suggestion'" class="chip y">启发式建议</span>
              <span class="spacer"></span>
              <a class="target-link mono" :title="`跳转到 ${targetRoute(i)}`" @click="router.push(targetRoute(i))">{{ i.target }}</a>
            </div>
            <div class="issue-msg">{{ i.message }}</div>
            <div class="issue-actions">
              <button class="link-btn" @click="toggleNote(i.target)">添加备注</button>
              <template v-if="i.level === 'suggestion'">
                <IntentButton
                  intent="revise-detail"
                  :entity="issueEntity(i)"
                  :detail="suggestionDetail(i)"
                  label="让 AI 修订"
                  size="tiny"
                  type="info"
                />
                <span class="muted">语义建议不提供一键修复</span>
              </template>
              <template v-else-if="i.fixable && i.ruleId === 'R-SYNC-01'">
                <IntentButton
                  intent="replay-entity"
                  :entity="issueEntity(i)"
                  :stack="fixStack(i)"
                  :label="`重放并重新同步 ${issueEntity(i)}`"
                  size="tiny"
                  type="warning"
                  confirm-text="将通过重放该实体更新实现并重新写入 @specHash，是否继续？"
                />
              </template>
              <template v-else-if="i.fixable">
                <span class="muted">该规则暂不支持一键修复</span>
              </template>
            </div>
            <div v-if="noteOpen === i.target" class="note-form">
              <textarea v-model="noteDraft[i.target].body" rows="2" placeholder="写下人工备注 / 决定 / 阻塞原因…"></textarea>
              <div class="row">
                <select v-model="noteDraft[i.target].tag" class="tag-select">
                  <option value="note">note</option>
                  <option value="wip">wip</option>
                  <option value="blocked">blocked</option>
                  <option value="decision-pending">decision-pending</option>
                  <option value="known-issue">known-issue</option>
                </select>
                <button class="link-btn" @click="submitNote(i.target)">追加保存</button>
                <button class="link-btn muted-btn" @click="noteOpen = null">取消</button>
              </div>
            </div>
            <div v-for="a in annotationsFor(i.target)" :key="a.id" class="ann">
              <span class="chip" :class="a.tags?.includes('blocked') ? 'r' : (a.tags?.includes('wip') ? 'y' : 'b')">{{ a.tags?.[0] ?? 'note' }}</span>
              <span>{{ a.body }}</span>
              <span class="muted">— {{ a.author || '匿名' }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="right-col">
        <div class="card card-pad">
          <div class="card-title">
            <b>重放预检</b>
            <NSelect
              size="small"
              style="width: 150px"
              :value="selected"
              :options="entities.map(e => ({ label: e, value: e }))"
              @update:value="selectEntity"
            />
          </div>
          <div v-if="preLoading" class="empty-note">加载预检…</div>
          <template v-else-if="preflight">
            <div class="preflight-head">
              <span class="preflight-pass" :class="{ pass: preflight.pass }">{{ preflight.pass ? '预检通过' : '存在缺口' }}</span>
              <IntentButton
                intent="replay-entity"
                :entity="preflight.entity"
                stack="python"
                :label="`${preflight.entity} → Python 重放`"
                size="small"
                type="primary"
                :confirm-text="!preflight.pass ? '预检存在缺口，可能在缺口处靠猜（如缺事务边界 detail）。仍要重放？' : undefined"
              />
            </div>
            <div v-for="g in (['backend', 'frontend', 'arch'] as const)" :key="g" class="pf-group">
              <div class="pf-title">{{ g === 'backend' ? '后端' : g === 'frontend' ? '前端' : '架构' }}组</div>
              <div v-for="(it, k) in preflight.items.filter((x:any) => x.group === g)" :key="k" class="pf-item" :class="{ fail: !it.ok }">
                <span class="pf-dot">{{ it.ok ? '✓' : '✕' }}</span>
                <div>
                  <div>{{ it.label }}</div>
                  <div v-if="it.detail" class="muted">{{ it.detail }}</div>
                </div>
              </div>
            </div>
            <div v-if="preflight.tensions?.length" class="tension-box">
              <b>规格张力</b>
              <div v-for="t in preflight.tensions" :key="t.rule" class="muted">{{ t.rule }}：{{ t.note }}</div>
            </div>
          </template>
          <EmptyState v-else title="选择实体查看预检" />
        </div>

        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>人工备注（annotations.jsonl）</b><small>{{ annotations.length }} 条</small></div>
          <EmptyState v-if="!annotations.length" title="暂无备注" />
          <div v-for="a in annotations" :key="a.id" class="ann">
            <span class="chip" :class="a.tags?.includes('blocked') ? 'r' : (a.tags?.includes('wip') ? 'y' : 'b')">{{ a.tags?.[0] ?? 'note' }}</span>
            <div>
              <div>{{ a.body }}</div>
              <div class="muted">{{ a.target?.type }}:{{ a.target?.ref }} · {{ a.author || '匿名' }} · {{ a.createdAt?.slice(0, 10) }}</div>
            </div>
          </div>
        </div>

        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>启发式建议（S-*）</b><small>{{ suggestions.length }} 条</small></div>
          <div v-if="!suggestions.length" class="muted">暂无建议</div>
          <div v-for="(i, k) in suggestions" :key="k" class="sug-item">
            <div><span class="rule-id mono">{{ i.ruleId }}</span> <span class="chip y">启发式建议</span></div>
            <div style="margin-top: 3px">{{ i.message }}</div>
          </div>
          <div class="divider"></div>
          <div class="muted">确定性规则结果 {{ deterministic.length }} 条；以下建议来自离线启发式规则，不阻断流程，也不代表模型置信度。</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lint-grid { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 14px; align-items: start; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: #fff; }
.seg button { border: 0; background: transparent; padding: 5px 10px; font-size: 11.5px; color: var(--t2); cursor: pointer; }
.seg button + button { border-left: 1px solid var(--line); }
.seg button.on { background: #EAF2FF; color: var(--blue); font-weight: 600; }
.issues-card { overflow: hidden; }
.issue-list { padding: 0 4px 8px; }
.issue { padding: 11px 12px; border-bottom: 1px solid #F0F2F6; border-left: 3px solid transparent; }
.issue:last-child { border-bottom: 0; }
.issue.err { border-left-color: var(--red); background: #FFF9FA; }
.issue.warn { border-left-color: var(--orange); background: #FFFDF7; }
.issue.sug { border-left-color: var(--green); background: #FAFFFC; }
.issue-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.rule-id { font-size: 11px; font-weight: 700; color: var(--t1); }
.level-text { font-size: 10.5px; color: var(--t2); }
.target-link { font-size: 11px; cursor: pointer; }
.issue-msg { font-size: 12.5px; margin-top: 5px; line-height: 1.6; }
.issue-actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.link-btn { border: 0; background: transparent; color: var(--blue); cursor: pointer; font-size: 11.5px; padding: 0; }
.link-btn:hover { text-decoration: underline; }
.muted-btn { color: var(--t3); }
.note-form { margin-top: 8px; background: #fff; border: 1px solid var(--line); border-radius: 6px; padding: 8px; }
.note-form textarea { width: 100%; border: 1px solid var(--line); border-radius: 5px; padding: 6px; font: inherit; font-size: 12px; resize: vertical; }
.note-form .row { margin-top: 6px; gap: 8px; }
.tag-select { font-size: 11px; border: 1px solid var(--line); border-radius: 5px; padding: 3px 5px; background: #fff; }
.ann { display: flex; gap: 6px; align-items: flex-start; margin-top: 6px; font-size: 11.5px; line-height: 1.55; }
.right-col { min-width: 0; }
.preflight-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.preflight-pass { font-size: 11.5px; font-weight: 600; padding: 3px 8px; border-radius: 10px; background: #FDECEF; color: #B23850; }
.preflight-pass.pass { background: #E7F7EE; color: #148049; }
.pf-group { margin-top: 10px; }
.pf-title { font-size: 11px; color: var(--t2); font-weight: 600; margin-bottom: 4px; letter-spacing: .5px; }
.pf-item { display: flex; gap: 6px; font-size: 12px; padding: 4px 0; line-height: 1.5; }
.pf-dot { font-weight: 700; color: var(--green); flex: 0 0 auto; }
.pf-item.fail .pf-dot { color: var(--red); }
.pf-item.fail > div > div:first-child { color: #A52642; }
.tension-box { margin-top: 10px; background: #FFF4E3; border-radius: 6px; padding: 8px 10px; font-size: 12px; }
.sug-item { padding: 6px 0; border-bottom: 1px dashed #EEF0F5; font-size: 12px; line-height: 1.55; }
@media (max-width: 1180px) {
  .lint-grid { grid-template-columns: 1fr; }
}
</style>
