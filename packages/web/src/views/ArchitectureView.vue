<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NButton } from 'naive-ui';
import { apiGet } from '@/api/client';
import { workspace } from '@/stores/workspace';
import EmptyState from '@/components/EmptyState.vue';
import ModuleDependencyGraph from '@/components/ModuleDependencyGraph.vue';

const router = useRouter();
const arch = ref<any | null>(null);
const selectedModule = ref('');
const adrSection = ref<HTMLElement | null>(null);

const modules = computed<any[]>(() => arch.value?.modules ?? []);
const crossAggregate = computed<any[]>(() => arch.value?.crossAggregate ?? []);
const adrList = computed<any[]>(() => arch.value?.adr ?? []);
const cyclePass = computed(() => !!arch.value?.cyclePass);

async function load() {
  try {
    arch.value = await apiGet('/api/architecture');
  } catch { /* ignore */ }
}

function onModuleClick(name: string) {
  if (!name) return;
  selectedModule.value = name;
  nextTick(() => adrSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

watch(() => workspace.dirtyVersion, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <h1>架构设计</h1>
      <p>模块依赖图 + 跨聚合事务边界 + ADR；模块依赖若成环 R-ARCH-01 报红（方块变红、箭头变红、预检失败）</p>
      <div class="spacer"></div>
      <NButton size="small" secondary @click="router.push('/entities?view=graph')">查看实体关系 →</NButton>
    </div>

    <EmptyState v-if="!arch?.architecture" title="尚无架构设计" description="在 architecture/modules.md 声明 modules / crossAggregate / entityContext" />

    <template v-else>
      <div class="card graph-card">
        <div class="graph-head">
          <div class="row wrap" style="gap: 8px">
            <b>模块依赖图</b>
            <span class="chip" :class="cyclePass ? 'g' : 'r'">
              {{ cyclePass ? 'R-ARCH-01 通过 · 无环' : 'R-ARCH-01 失败 · 存在模块依赖环' }}
            </span>
            <span v-if="!cyclePass" class="muted">{{ (arch.cycles ?? []).map((c: string[]) => c.join(' → ')).join('；') }}</span>
            <span class="chip b">悬停高亮依赖 · 点击方块定位 ADR</span>
          </div>
          <span class="muted">只读 · 自动布局</span>
        </div>
        <div class="graph-canvas">
          <ModuleDependencyGraph
            :modules="modules"
            :cycles="arch.cycles ?? []"
            :selected="selectedModule"
            @module-click="onModuleClick"
          />
        </div>
        <div class="legend">
          <span><svg width="30" height="8"><line x1="0" y1="4" x2="30" y2="4" stroke="#7D8AA5" stroke-width="1.6" /></svg> 模块依赖 dependsOn</span>
          <span><svg width="30" height="8"><line x1="0" y1="4" x2="30" y2="4" stroke="#D03050" stroke-width="2.4" stroke-dasharray="6 4" /></svg> 依赖环（R-ARCH-01 红）</span>
          <span class="muted">依赖方向：调用方 → 被依赖方；悬停节点可聚焦其直接依赖</span>
        </div>
      </div>

      <div class="grid-2" style="margin-top: 14px; align-items: start">
        <div class="card card-pad">
          <div class="card-title"><b>模块与归属</b><small>{{ modules.length }} 个模块</small></div>
          <table class="data-table">
            <thead><tr><th>模块</th><th>owns</th><th>dependsOn</th><th>说明</th></tr></thead>
            <tbody>
              <tr v-for="m in modules" :key="m.name" :class="{ hl: selectedModule === m.name }">
                <td><b>{{ m.name }}</b></td>
                <td>
                  <a v-for="e in m.owns" :key="e" class="chip b" style="margin: 1px; cursor: pointer" @click="router.push(`/entity/${e}`)">{{ e }}</a>
                  <span v-if="!m.owns.length" class="muted">—</span>
                </td>
                <td class="mono">{{ m.dependsOn?.join(', ') || '—' }}</td>
                <td class="muted">{{ m.description || '—' }}</td>
              </tr>
            </tbody>
          </table>
          <div class="divider"></div>
          <div class="card-title"><b>部署与集成</b></div>
          <div class="row wrap" style="gap: 6px">
            <span class="chip">deployment: {{ arch.architecture.deployment?.topology || '未声明' }}</span>
            <span v-for="it in arch.architecture.integration ?? []" :key="it.name" class="chip v">integration: {{ it.name }} ({{ it.kind }})</span>
          </div>
        </div>

        <div class="card card-pad">
          <div class="card-title"><b>跨聚合交互与事务边界</b><small>R-ARCH-03 / R-ARCH-04</small></div>
          <EmptyState v-if="!crossAggregate.length" title="未声明跨聚合交互" />
          <div v-for="c in crossAggregate" :key="c.from + c.to" class="cross-card">
            <div class="row wrap" style="gap: 6px">
              <b>{{ c.from }} → {{ c.to }}</b>
              <span v-if="c.txBoundary" class="chip g">txBoundary: {{ c.txBoundary }}</span>
              <span v-else class="chip r">缺事务边界声明</span>
              <span v-if="c.async" class="chip b">async</span>
              <a v-if="c.adr" class="chip v" style="cursor: pointer" @click="router.push(`/adr/${c.adr}`)">{{ c.adr }} →</a>
            </div>
            <div class="muted" style="margin-top: 4px">{{ c.description || '—' }}</div>
          </div>
          <div class="muted" style="margin-top: 8px">跨聚合交互必须有明确事务边界声明（outbox / 分布式事务 / 一致性 / 崩溃恢复），否则重放会在缺口处猜错。</div>
        </div>
      </div>

      <div ref="adrSection" class="card card-pad" style="margin-top: 14px">
        <div class="card-title">
          <b>架构决策记录（ADR）</b>
          <small>{{ adrList.length }} 份</small>
        </div>
        <EmptyState v-if="!adrList.length" title="暂无 ADR" description="adr/*.md" />
        <div v-else class="adr-list">
          <div v-for="a in adrList" :key="a.id" class="adr-card" @click="router.push(`/adr/${a.id}`)">
            <div class="row wrap" style="gap: 7px">
              <span class="mono chip">{{ a.id }}</span>
              <b>{{ a.title }}</b>
              <span class="chip" :class="a.status === 'accepted' ? 'g' : (a.status === 'deprecated' ? 'r' : 'y')">{{ a.status === 'accepted' ? '已接受' : a.status === 'deprecated' ? '已废弃' : '提议中' }}</span>
            </div>
            <div class="muted" style="margin-top: 4px">{{ a.path }}</div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.graph-card { overflow: hidden; }
.graph-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 14px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.graph-canvas { position: relative; height: 340px; }
.legend { display: flex; gap: 16px; flex-wrap: wrap; padding: 8px 14px; border-top: 1px solid var(--line); background: #FAFBFD; font-size: 11px; color: var(--t2); align-items: center; }
.hl td { background: #F4F9FF; }
.cross-card { padding: 9px 0; border-bottom: 1px solid #F0F2F6; }
.cross-card:last-of-type { border-bottom: 0; }
.adr-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 10px; }
.adr-card { border: 1px solid var(--line); border-radius: 7px; padding: 10px 12px; cursor: pointer; background: #FCFDFF; }
.adr-card:hover { border-color: #C7D6F5; background: #fff; }
</style>
