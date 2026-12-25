import { mkdirSync, writeFileSync } from 'node:fs';
import type { AgentCliAdapter } from './adapter.js';
import type { ContextPacket, CliResult, InvokeOpts } from './types.js';

function slug(s: string): string {
  return s.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'preview';
}

function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const t = setTimeout(() => { cleanup(); resolve(true); }, ms);
    const onAbort = () => { clearTimeout(t); cleanup(); resolve(false); };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 离线演示/测试适配器：不真调 CLI；仅 gen-preview 会在 .steamer/sandbox/<name>/ 生成草稿 */
export class MockAdapter implements AgentCliAdapter {
  readonly name = 'mock';
  constructor(private delayMs = 80) {}

  async invoke(p: ContextPacket, opts: InvokeOpts): Promise<CliResult> {
    const t0 = Date.now();
    const logs: string[] = [];
    const log = (s: string) => { logs.push(s); opts.onLog?.(s); opts.onChunk?.(s + '\n'); };
    const cancelled = (): CliResult => {
      log(`[mock] 已取消 ${p.intent}`);
      return {
        ok: false, exitCode: -1, sessionId: undefined,
        stdout: logs.join('\n'), stderr: '', changedFiles: [], durationMs: Date.now() - t0, error: '已取消',
      };
    };
    log(`[mock] 收到意图 ${p.intent} target=${JSON.stringify(p.target)}`);
    log(`[mock] 上下文包文件: ${p.budget.filesIncluded.join(', ') || '(空)'}，估算 ${p.budget.estimatedTokens} tokens`);
    if (p.context.preflight) {
      log(`[mock] 预检缺口 后端=${p.context.preflight.backendGaps.length} 前端=${p.context.preflight.frontendGaps.length} 架构=${p.context.preflight.archGaps?.length ?? 0}`);
    }
    if (p.context.schema) {
      log(`[mock] 逻辑数据模型 ${p.context.schema.models.length} 个，方言=${p.context.schema.dialect}，modelHash=${p.context.schema.modelHash}`);
    }
    if (p.context.ddlIssues?.length) {
      log(`[mock] 收到 ${p.context.ddlIssues.length} 条 DDL 校验问题，将按 R-DDL 规则修复（演示模式仅记录）`);
      for (const i of p.context.ddlIssues) log(`[mock]   - ${i.ruleId} ${i.target}: ${i.message}`);
    }
    if (!(await sleep(this.delayMs, opts.signal))) return cancelled();
    log(`[mock] 正在按约束执行（${p.constraints.slice(0, 60)}…）`);
    if (!(await sleep(this.delayMs, opts.signal))) return cancelled();

    const changedFiles: string[] = [];
    if (p.intent === 'gen-preview') {
      const name = slug(p.target.path ?? p.target.entity ?? p.target.effectWish ?? 'preview');
      const relDir = `.steamer/sandbox/${name}`;
      const dir = `${opts.cwd}/${relDir}`;
      mkdirSync(dir, { recursive: true });
      const html = draftHtml(p, name);
      writeFileSync(`${dir}/index.html`, html, 'utf8');
      const meta = {
        name,
        createdAt: new Date().toISOString(),
        intent: p.intent,
        effectWish: p.target.effectWish ?? '',
        entity: p.target.entity ?? '',
        nonSim: true,
        scratch: true,
      };
      writeFileSync(`${dir}/draft.json`, JSON.stringify(meta, null, 2) + '\n', 'utf8');
      changedFiles.push(`${relDir}/index.html`, `${relDir}/draft.json`);
      log(`[mock] 已生成草稿 ${relDir}/index.html（scratch 临时草稿，非仿真）`);
    } else if (p.outputExpected.length) {
      // 仅记录预期产物足迹，不声称已写入文件（E3）
      log(`[mock] 预期产物（演示模式仅记录，不写入磁盘）: ${p.outputExpected.join(', ')}`);
    }
    if (!(await sleep(this.delayMs, opts.signal))) return cancelled();
    log(`[mock] 完成 ${p.intent}（${Date.now() - t0}ms）`);
    return {
      ok: true,
      exitCode: 0,
      sessionId: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      stdout: logs.join('\n'),
      stderr: '',
      changedFiles,
      usage: {
        inputTokens: p.budget.estimatedTokens,
        outputTokens: Math.max(24, Math.round(logs.join('\n').length / 2.2)),
        cacheReadTokens: 0,
      },
      durationMs: Date.now() - t0,
    };
  }
}

function draftHtml(p: ContextPacket, name: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fields = (p.context.details ?? []).map(d => `<li>${esc(d.name)} · ${esc(d.kind)}</li>`).join('');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Steamer 草稿 · ${esc(name)}</title>
<style>
body{margin:0;padding:16px;font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif;background:#F7F8FA;color:#1F2329}
.badge{background:#FFF4E3;color:#B26A00;border-radius:5px;padding:7px 10px;font-weight:600;font-size:12px;margin-bottom:12px}
.card{background:#fff;border:1px solid #E5E8EF;border-radius:8px;padding:14px;margin-bottom:12px}
.scratch{display:inline-block;border:1px dashed #9CA3AF;border-radius:4px;padding:1px 6px;color:#6B7280;font-size:11px;margin-bottom:8px}
h3{margin:0 0 8px;font-size:14px}ul{margin:4px 0 0 18px;padding:0;color:#6B7280}
</style></head><body>
<div class="badge">视觉示意，非仿真</div>
<div class="card">
  <div class="scratch">scratch 临时草稿</div>
  <h3>${esc(name)} · 一次性预览草稿</h3>
  <div>目标实体：<b>${esc(p.target.entity ?? '（未指定）')}</b> · 意图：${esc(p.intent)}</div>
  <div style="margin-top:6px;color:#6B7280">想看什么效果：${esc(p.context.effectWish ?? '（未填写）')}</div>
  <div style="margin-top:10px">交互语义层输入：</div>
  <ul>${fields || '<li>（无 UI detail）</li>'}</ul>
</div>
<div class="card" id="specData">等待主应用 postMessage 传入规格数据…</div>
<script>
window.addEventListener('message', function(e){
  if(!e.data || e.data.type !== 'steamer:spec') return;
  var el = document.getElementById('specData');
  el.textContent = '已收到规格数据：' + JSON.stringify(e.data.payload).slice(0, 400);
});
window.parent.postMessage({ type: 'steamer:draft-ready', name: ${JSON.stringify(name)} }, '*');
</script>
</body></html>`;
}
