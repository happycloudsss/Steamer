<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { NButton, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui';
import { apiGet, apiPut } from '@/api/client';
import { workspace } from '@/stores/workspace';
import { message } from '@/ui';

const loading = ref(true);
const saving = ref(false);
const savedTip = ref('');
const configPath = ref('.steamer/config.json');
const projectRoot = ref('');
const config = reactive<any>({
  stack: { backend: 'python', frontend: 'vue3', componentLib: 'naive-ui', scaffold: '' },
  theme: 'light',
  cli: {
    bin: 'zcode', mode: 'yolo', outputFormat: 'stream-json', packetAsFile: true, timeoutMs: 600000,
    argsTemplate: '--prompt {prompt} --cwd {cwd} --mode {mode} --output-format {outputFormat} --no-color [--resume {sessionId}]',
    resumeFlag: '--resume', sessionIdPath: 'sessionId', adapter: 'mock',
  },
});

async function load() {
  loading.value = true;
  try {
    const r = await apiGet('/api/settings');
    configPath.value = r.configPath;
    projectRoot.value = r.projectRoot;
    Object.assign(config, r.config);
  } catch (e: any) {
    message.error(e?.message ?? '加载设置失败');
  } finally {
    loading.value = false;
  }
}

async function save() {
  saving.value = true;
  try {
    const r = await apiPut('/api/settings', {
      stack: config.stack, theme: config.theme, cli: config.cli,
    });
    Object.assign(config, r.config);
    savedTip.value = `已保存 ${new Date().toLocaleTimeString()} · .steamer/config.json`;
    message.success('设置已保存到 .steamer/config.json（此文件进 git，不含凭证）');
  } catch (e: any) {
    message.error(e?.message ?? '保存失败');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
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

    <div class="settings-grid">
      <div>
        <div class="card card-pad">
          <div class="card-title"><b>技术栈与外观</b><small>驱动各工程上下文</small></div>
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
          <div class="form-row">
            <label>主题</label>
            <NSelect v-model:value="config.theme" :options="[{ label: '浅色', value: 'light' }, { label: '深色（预留）', value: 'dark' }]" />
          </div>
        </div>

        <div class="card card-pad" style="margin-top: 14px">
          <div class="card-title"><b>AI CLI 模板</b><small>参数按 ZCode 官方文档校准</small></div>
          <div class="form-row">
            <label>适配器</label>
            <NSelect v-model:value="config.cli.adapter" :options="[{ label: 'zcode（真实 CLI）', value: 'zcode' }, { label: 'mock（离线演示/测试）', value: 'mock' }]" />
          </div>
          <div class="form-row">
            <label>CLI 可执行文件</label>
            <NInput v-model:value="config.cli.bin" placeholder="zcode" />
          </div>
          <div class="form-row">
            <label>模式（--mode）</label>
            <NSelect v-model:value="config.cli.mode" :options="[{ label: 'plan', value: 'plan' }, { label: 'build', value: 'build' }, { label: 'edit', value: 'edit' }, { label: 'yolo', value: 'yolo' }, { label: 'guarded', value: 'guarded' }]" />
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
          <div class="form-row">
            <label>参数模板 argsTemplate</label>
            <NInput v-model:value="config.cli.argsTemplate" type="textarea" :rows="2" />
            <div class="muted" style="margin-top: 3px">占位符：{prompt} {cwd} {mode} {outputFormat} {sessionId}；任务默认新开会话，仅续聊显式加 --resume</div>
          </div>
          <div class="form-row">
            <label>续聊参数 / 会话 id 字段</label>
            <div class="row" style="gap: 8px">
              <NInput v-model:value="config.cli.resumeFlag" placeholder="--resume" />
              <NInput v-model:value="config.cli.sessionIdPath" placeholder="sessionId" />
            </div>
          </div>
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
          <div class="muted">本地 CLI 命令：</div>
          <pre class="cmd">steamer init
steamer manifest refresh
steamer lint
steamer intent replay-entity --entity Lot --stack python --adapter mock
steamer session list</pre>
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
.cmd { background: #F7F8FA; border: 1px solid var(--line); border-radius: 6px; padding: 9px 10px; font-size: 11.5px; line-height: 1.7; margin: 6px 0 0; overflow: auto; }
@media (max-width: 1180px) { .settings-grid { grid-template-columns: 1fr; } }
.saved-tip { color: var(--green); font-size: 11.5px; }
</style>
