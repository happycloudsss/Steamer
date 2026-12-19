<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { NButton, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui';
import { apiGet, apiPut } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { appSettings, loadAppSettings, loadCliHealth, setAppAdapter } from '@/stores/settings';
import { message } from '@/ui';

const loading = ref(true);
const saving = ref(false);
const healthTesting = ref(false);
const savedTip = ref('');
const saveError = ref('');
const configPath = ref('.steamer/config.json');
const projectRoot = ref('');
const config = reactive<any>({
  stack: { backend: 'python', frontend: 'vue3', componentLib: 'naive-ui', scaffold: '' },
  cli: {
    bin: 'zcode', mode: 'plan', outputFormat: 'stream-json', packetAsFile: true, timeoutMs: 600000,
    adapter: 'mock',
  },
});

const validationErrors = computed<string[]>(() => {
  const out: string[] = [];
  const cli = config.cli ?? {};
  if (!['zcode', 'mock'].includes(cli.adapter)) out.push('适配器只能是 zcode 或 mock');
  if (!String(cli.bin ?? '').trim()) out.push('CLI 可执行文件不能为空');
  if (!['plan', 'build', 'edit', 'yolo', 'guarded'].includes(cli.mode)) out.push('模式取值无效');
  if (!['stream-json', 'json', 'text'].includes(cli.outputFormat)) out.push('输出格式取值无效');
  const timeout = Number(cli.timeoutMs);
  if (!Number.isFinite(timeout) || timeout < 1000) out.push('超时（ms）必须为不小于 1000 的数字');
  return out;
});

async function load() {
  loading.value = true;
  saveError.value = '';
  try {
    const r = await apiGet('/api/settings');
    configPath.value = r.configPath;
    projectRoot.value = r.projectRoot;
    const loadedCli = { ...(r.config?.cli ?? {}) };
    if (!loadedCli.mode) loadedCli.mode = 'plan';
    Object.assign(config, r.config ?? {}, { cli: { ...config.cli, ...loadedCli } });
    if (r.config?.cli?.adapter) setAppAdapter(r.config.cli.adapter);
  } catch (e: any) {
    message.error(e?.message ?? '加载设置失败');
  } finally {
    loading.value = false;
  }
}

async function save() {
  saveError.value = '';
  if (validationErrors.value.length) {
    saveError.value = `请修正以下问题：${validationErrors.value.join('；')}`;
    message.warning('设置校验未通过，请查看错误提示');
    return;
  }
  saving.value = true;
  try {
    const cli = {
      adapter: config.cli.adapter,
      bin: String(config.cli.bin ?? '').trim(),
      mode: config.cli.mode,
      outputFormat: config.cli.outputFormat,
      packetAsFile: !!config.cli.packetAsFile,
      timeoutMs: Number(config.cli.timeoutMs),
    };
    const r = await apiPut('/api/settings', { stack: config.stack, cli });
    const merged = { ...config.cli, ...(r.config?.cli ?? cli) };
    Object.assign(config, r.config ?? {}, { cli: merged });
    setAppAdapter(cli.adapter);
    await loadCliHealth();
    savedTip.value = `已保存 ${new Date().toLocaleTimeString()} · .steamer/config.json`;
    message.success('设置已保存到 .steamer/config.json（此文件进 git，不含凭证）');
  } catch (e: any) {
    saveError.value = e?.message ?? '保存失败';
    message.error(saveError.value);
  } finally {
    saving.value = false;
  }
}

async function testConnection() {
  if (healthTesting.value) return;
  healthTesting.value = true;
  try {
    const h = await loadCliHealth();
    if (h.available) message.success('CLI 连接正常');
    else message.warning(`CLI 连接失败：${h.message || '不可用'}`);
  } finally {
    healthTesting.value = false;
  }
}

const connectionDetail = computed(() => {
  const h = appSettings.health;
  if (!h.loaded) return '';
  const parts: string[] = [];
  if (h.adapter) parts.push(`适配器 ${h.adapter}`);
  if (h.bin) parts.push(`bin ${h.bin}`);
  if (h.resolved) parts.push(`解析 ${h.resolved}`);
  if (h.message) parts.push(h.message);
  return parts.join(' · ');
});

onMounted(async () => {
  await load();
  await loadAppSettings();
  await loadCliHealth();
});
</script>

<template>
  <div>
    <div class="page-head">
      <h1>设置</h1>
      <p>项目级配置存 .steamer/config.json（进 git），凭证由 CLI 自有登录管理</p>
      <div class="spacer"></div>
      <span v-if="savedTip" class="saved-tip">{{ savedTip }}</span>
      <NButton type="primary" size="small" :loading="saving" :disabled="loading" @click="save">保存设置</NButton>
    </div>
    <div v-if="saveError || validationErrors.length" class="save-error">
      {{ saveError || `请修正以下问题：${validationErrors.join('；')}` }}
    </div>

    <div class="settings-grid">
      <div>
        <div class="card card-pad">
          <div class="card-title"><b>技术栈</b><small>驱动各工程上下文</small></div>
          <div class="form-row">
            <label>后端技术栈</label>
            <NSelect v-model:value="config.stack.backend" :options="[{ label: 'Python', value: 'python' }, { label: 'TypeScript', value: 'ts' }, { label: 'Go', value: 'go' }, { label: 'Java', value: 'java' }]" />
          </div>
          <div class="form-row">
            <label>前端技术栈</label>
            <NSelect v-model:value="config.stack.frontend" :options="[{ label: 'Vue 3', value: 'vue3' }, { label: 'React', value: 'react' }]" />
          </div>
          <div class="form-row">
            <label>组件库</label>
            <NInput v-model:value="config.stack.componentLib" placeholder="naive-ui" />
          </div>
          <div class="form-row">
            <label>脚手架</label>
            <NInput v-model:value="config.stack.scaffold" placeholder="none / 自定义命令" />
          </div>
        </div>

        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>AI CLI 配置</b><small>保存后用于发起 AI 任务</small></div>
          <div class="form-row">
            <label>适配器</label>
            <NSelect v-model:value="config.cli.adapter" :options="[{ label: 'zcode（真实 CLI）', value: 'zcode' }, { label: 'mock（离线演示/测试）', value: 'mock' }]" />
          </div>
          <div class="form-row">
            <label>连接状态</label>
            <div class="row" style="gap: 8px; flex-wrap: wrap">
              <NButton size="tiny" secondary :loading="healthTesting" @click="testConnection">测试连接</NButton>
              <span v-if="appSettings.health.loaded" class="chip" :class="appSettings.health.available ? 'g' : 'r'">
                {{ appSettings.health.available ? '✓ 可用' : '✗ 不可用' }}
              </span>
              <span v-else class="muted">尚未测试</span>
              <span class="muted" style="word-break: break-all">{{ connectionDetail }}</span>
            </div>
            <div class="muted" style="margin-top: 4px">测试读取已保存的配置；修改适配器或可执行文件后请先保存设置。</div>
          </div>
          <div class="form-row">
            <label>CLI 可执行文件</label>
            <NInput v-model:value="config.cli.bin" placeholder="zcode" />
          </div>
          <div class="form-row">
            <label>模式（--mode）</label>
            <NSelect v-model:value="config.cli.mode" :options="[{ label: 'plan', value: 'plan' }, { label: 'build', value: 'build' }, { label: 'edit', value: 'edit' }, { label: 'yolo', value: 'yolo' }, { label: 'guarded', value: 'guarded' }]" />
            <div v-if="config.cli.mode === 'yolo'" class="notice danger" style="margin-top: 8px">
              <b>⚠ yolo 模式风险</b>：AI 会直接修改代码文件而不再逐项确认，可能覆盖或误改实现。请仅在受控环境中使用；推荐 plan / guarded。
            </div>
          </div>
          <div class="form-row">
            <label>输出格式（--output-format）</label>
            <NSelect v-model:value="config.cli.outputFormat" :options="[{ label: 'stream-json', value: 'stream-json' }, { label: 'json', value: 'json' }, { label: 'text', value: 'text' }]" />
          </div>
          <div class="form-row">
            <label>上下文包以文件传入</label>
            <NSwitch v-model:value="config.cli.packetAsFile" />
          </div>
          <div class="form-row">
            <label>超时（ms）</label>
            <NInputNumber v-model:value="config.cli.timeoutMs" :min="1000" style="width: 100%" />
          </div>
          <div class="muted">参数模板（argsTemplate）、续聊参数（resumeFlag / sessionIdPath）等高级字段不在界面提供编辑，但会从 .steamer/config.json 读取并直接生效；如需修改请直接编辑配置文件。</div>
        </div>
      </div>

      <div>
        <div class="card card-pad">
          <div class="card-title"><b>配置文件</b></div>
          <div class="kv"><span class="muted">路径</span><span class="mono">{{ configPath }}</span></div>
          <div class="kv"><span class="muted">当前工作区</span><span class="mono" style="word-break: break-all">{{ projectRoot || workspace.info.root }}</span></div>
          <div class="divider"></div>
          <div class="notice">
            <b>此文件进 git</b>：技术栈、组件库、CLI 模板与开关可版本化共享；凭证由 <span class="mono">zcode login</span> 写入 <span class="mono">~/.zcode</span>，<b>不进</b>本文件、不进仓库。
          </div>
        </div>
        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>终端使用</b></div>
          <div class="notice blue">
            网站是本地 Hono 服务（默认 127.0.0.1:4317）+ 静态前端，数据全在本机；没有账号、没有云端数据库、不向任何服务器上报内容。你随时可以在项目文件夹直接开终端用 <span class="mono">zcode</span> 工作——任务本质上仍是 CLI，网站只做编排与展示。
          </div>
          <div class="divider"></div>
          <div class="muted">本地 CLI 命令（在仓库根目录运行；默认操作当前目录，可加 --project &lt;工作区目录&gt;）：</div>
          <pre class="cmd">npm run steamer -- init
npm run refresh
npm run lint
npm run steamer -- intent replay-entity --entity &lt;Entity&gt; --stack python --adapter mock
npm run steamer -- session list</pre>
        </div>
        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>数据与隐私</b></div>
          <div class="kv"><span class="muted">索引库</span><span class="mono">.steamer/index.db</span></div>
          <div class="kv"><span class="muted">会话/调用日志</span><span class="mono">.steamer/sessions.db</span></div>
          <div class="kv"><span class="muted">构建分片</span><span class="mono">.steamer/manifest/</span></div>
          <div class="kv"><span class="muted">沙箱草稿</span><span class="mono">.steamer/sandbox/</span></div>
          <div class="muted" style="margin-top: 6px">以上均为本地派生/运行时文件，已加入 .gitignore；真相源只有 specs / details / architecture / adr / src / assets/pdl。</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-grid { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 14px; align-items: start; }
.form-row { margin-bottom: 11px; }
.form-row > label { display: block; font-size: 11.5px; color: var(--t2); margin-bottom: 4px; }
.kv { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; font-size: 12px; }
.notice { background: #FFF4E3; color: #8A5200; border-radius: 6px; padding: 9px 11px; font-size: 11.5px; line-height: 1.65; }
.notice.blue { background: #F2F7FF; color: #2457A8; }
.notice.danger { background: #FDECEF; color: #B23850; border: 1px solid #F5C2C7; }
.cmd { background: #F7F8FA; border: 1px solid var(--line); border-radius: 6px; padding: 9px 10px; font-size: 11.5px; line-height: 1.7; margin: 6px 0 0; overflow: auto; }
@media (max-width: 1180px) { .settings-grid { grid-template-columns: 1fr; } }
.saved-tip { color: var(--green); font-size: 11.5px; }
.save-error { background: #FDECEF; color: #B23850; border: 1px solid #F5C2C7; border-radius: 6px; padding: 7px 11px; font-size: 11.5px; margin-bottom: 12px; line-height: 1.6; }
</style>
