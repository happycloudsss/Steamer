<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import StatusDot from '@/components/StatusDot.vue';
import EntityTag from '@/components/EntityTag.vue';
import LaneHeader, { type LaneGroup } from '@/components/LaneHeader.vue';
import EmptyState from '@/components/EmptyState.vue';

const props = defineProps<{ rows: any[]; filterStale?: boolean }>();
const router = useRouter();

const groups: LaneGroup[] = [
  {
    key: 'backend', label: '后端泳道', columns: [
      { key: 'spec', label: '规格' }, { key: 'pseudo', label: '伪代码' },
      { key: 'impl', label: '后端实现' }, { key: 'test', label: '契约测试' }, { key: 'sync', label: 'sync' },
    ],
  },
  {
    key: 'frontend', label: '前端泳道', columns: [
      { key: 'uiDetail', label: 'UI detail' }, { key: 'feImpl', label: '前端实现' }, { key: 'feTest', label: '交互测试' },
    ],
  },
  {
    key: 'arch', label: '架构泳道', columns: [
      { key: 'archDesign', label: '架构设计' }, { key: 'archImpl', label: '架构实现' }, { key: 'archCheck', label: '架构检查' },
    ],
  },
];

const visibleRows = computed(() => props.filterStale ? props.rows.filter(r => r.sync?.state === 'stale') : props.rows);

function backendImplState(r: any): string {
  const list = Object.values(r.impl ?? {}) as any[];
  const be = list.filter(i => i.side === 'backend');
  if (!be.length) return 'absent';
  const rank: Record<string, number> = { none: 0, unknown: 1, partial: 2, complete: 3 };
  const worst = be.reduce((a, b) => (rank[a] <= rank[b] ? a : b), 'complete');
  if (worst === 'complete') return 'complete';
  if (worst === 'partial') return 'partial';
  if (worst === 'unknown') return 'unknown';
  return 'none';
}

function implTooltip(r: any): string {
  const list = Object.values(r.impl ?? {}) as any[];
  if (!list.length) return '暂无实现';
  return list.map(i => `${i.path} · completeness=${i.completeness} · sync=${i.sync}${i.specHashAtGen ? ' · specHash=' + i.specHashAtGen : ' · 缺 @specHash'}`).join('\n');
}

function cellState(r: any, key: string): string {
  switch (key) {
    case 'spec': return r.spec?.state === 'done' ? 'complete' : (r.spec?.state ?? 'absent');
    case 'pseudo': return r.pseudo?.state ?? 'absent';
    case 'impl': return backendImplState(r);
    case 'test': return r.test?.state ?? 'absent';
    case 'sync': return r.sync?.state ?? 'absent';
    case 'uiDetail': return r.fe?.uiDetail?.state ?? 'absent';
    case 'feImpl': return r.fe?.impl?.state ?? 'absent';
    case 'feTest': return r.fe?.test?.state ?? 'absent';
    case 'archDesign': return r.arch?.design?.state === 'draft' ? 'draft' : (r.arch?.design?.state ?? 'absent');
    case 'archImpl': return r.arch?.impl?.state ?? 'absent';
    case 'archCheck': return r.arch?.check?.state ?? 'absent';
    default: return 'unknown';
  }
}

function completenessLabel(c: string): string {
  return ({ complete: 'complete', partial: 'partial', unknown: 'unknown', none: 'none' } as Record<string, string>)[c] ?? c;
}

function tabOf(key: string): string {
  if (['spec'].includes(key)) return 'spec';
  if (['pseudo'].includes(key)) return 'pseudo';
  if (['impl', 'test', 'sync'].includes(key)) return 'impl';
  if (['uiDetail', 'feImpl', 'feTest'].includes(key)) return 'ui';
  return 'spec';
}

function gotoEntity(name: string) {
  router.push(`/entity/${name}`);
}
function gotoCell(name: string, key: string) {
  router.push({ path: `/entity/${name}`, query: { tab: tabOf(key) } });
}
function cellTitle(r: any, key: string): string {
  if (key === 'impl') return implTooltip(r);
  if (key === 'sync') return `sync=${r.sync?.state}${r.staleReason ? ' · ' + r.staleReason : ''}`;
  if (key === 'test' && r.test?.total !== undefined) return `契约测试 ${r.test.passed}/${r.test.total}`;
  if (key === 'uiDetail') return `UI detail: ${r.fe?.uiDetail?.state}`;
  return `${key}: ${cellState(r, key)}`;
}
</script>

<template>
  <div class="card matrix-card">
    <div class="card-title" style="padding: 12px 14px 0">
      <b>三泳道进度矩阵</b>
      <small>每格一个状态点（颜色+形状+tooltip）· 点格钻取 · 数据来自 SQLite 索引</small>
    </div>
    <div v-if="!visibleRows.length" class="empty-note">
      <EmptyState :title="filterStale ? '没有 stale 实体' : '暂无实体规格'" :description="filterStale ? '去掉筛选可查看全部实体' : '在 specs/ 添加 *.spec.md 后运行 refresh'" />
    </div>
    <div v-else class="table-wrap">
      <table class="matrix">
        <LaneHeader :groups="groups" />
        <tbody>
          <tr v-for="r in visibleRows" :key="r.name" class="entity-row" @click="gotoEntity(r.name)">
            <td class="entity-cell">
              <div class="entity-name">
                <span class="name">{{ r.name }}</span>
                <span v-if="r.sync?.state === 'stale'" class="chip y">stale</span>
                <span v-if="r.completeness" class="chip">{{ completenessLabel(r.completeness) }}</span>
              </div>
              <div class="entity-meta">
                <EntityTag :owner="r.owner" :tags="r.tags" compact />
                <span class="ctx">{{ r.context ?? '未归属' }}</span>
              </div>
            </td>
            <td v-for="c in groups.flatMap(g => g.columns)" :key="c.key" class="cell" :class="'g-' + c.key" @click.stop="gotoCell(r.name, c.key)">
              <span :title="cellTitle(r, c.key)">
                <StatusDot :state="cellState(r, c.key)" :size="10" :show-label="c.key === 'sync' || (c.key === 'test' && r.test?.total !== undefined)" :label="c.key === 'test' && r.test?.total !== undefined ? `${r.test.passed}/${r.test.total}` : undefined" />
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="legend">
      <span><i style="background: var(--green)"></i>complete / synced</span>
      <span><i style="background: var(--orange)"></i>partial / stale / draft</span>
      <span><i style="background: var(--red)"></i>none / absent</span>
      <span><i style="background: var(--gray)"></i>unknown（灰色不表示未完成）</span>
      <span class="muted">无 sync 列直读 completeness 原始四态；无代码 → 红，不因缺测试而红</span>
    </div>
  </div>
</template>

<style scoped>
.matrix-card { overflow: hidden; }
.table-wrap { overflow-x: auto; padding: 0 0 2px; }
.matrix { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
.matrix td { border-bottom: 1px solid #F0F2F6; }
.entity-row { cursor: pointer; }
.entity-row:hover td { background: #F8FBFF; }
.entity-cell { padding: 9px 12px; min-width: 150px; }
.entity-name { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.entity-name .name { font-weight: 650; font-size: 12.5px; }
.entity-meta { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
.ctx { font-size: 10px; color: var(--t3); }
.cell { text-align: center; padding: 8px 4px; cursor: pointer; min-width: 42px; }
.cell:hover { background: #EEF5FF !important; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; padding: 9px 14px; font-size: 10.5px; color: var(--t2); border-top: 1px solid var(--line); background: #FAFBFD; }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.legend i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
</style>
