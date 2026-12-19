# Steamer（蒸笼）· 规格驱动开发工作台

本地优先的规格驱动开发工具：以 `specs/`、`details/`、`architecture/`、`adr/` 与源码标记为唯一真相源，通过 `refresh` 构建 SQLite 索引与只读分片，Web 工作台提供进度矩阵、实体/详情浏览、关系图与模块依赖图（AntV X6）、检查与 AI 任务能力。

## 环境要求

- **Node.js ≥ 22.13**（使用内置 `node:sqlite`，不再需要实验性开关）
- npm（随 Node 安装）
- 可选：`git`（用于状态展示与工作区状态检测）
- 可选：ZCode CLI（真实 AI 意图；未配置时默认 Mock 模式可体验完整流程）

安装依赖（国内可使用 npmmirror）：

```powershell
npm config set registry https://registry.npmmirror.com
npm install
```

## 快速开始

```powershell
# 1. 启动后端（默认使用 examples/mes-project，端口 4317）
npm run dev:server

# 2. 另开终端启动前端（Vite，端口 5173，代理 /api 到后端）
npm run dev:web
```

访问：

- Web 工作台：<http://localhost:5173>（若 5173 被占用，以 Vite 输出端口为准）
- 默认工作区：仓库内 `examples/mes-project`

指定工作区：

```powershell
npm run dev:server -- --project D:\path\to\project
# 或
$env:STEAMER_PROJECT = "D:\path\to\project"; npm run dev:server
```

项目目录必须至少包含 `specs/` 或 `.steamer/`，否则会明确报错而不是静默创建空工作区。端口可通过 `PORT` 环境变量覆盖；端口占用时会给出明确提示。

生产构建与启动：

```powershell
npm run build      # 构建前端到 packages/web/dist
npm run start      # 由后端同时托管 dist 与 API
```

## 常用脚本

| 命令 | 说明 |
|---|---|
| `npm run dev:server` | 启动 Hono 后端（tsx） |
| `npm run dev:web` | 启动 Vite 前端 |
| `npm run build` | 构建 Web 前端 |
| `npm run start` | 启动服务（含静态资源托管） |
| `npm run refresh` | 刷新当前工作区索引（CLI） |
| `npm run lint` | 运行确定性 lint（存在 error 时退出码为 1） |
| `npm test` | 运行 vitest 全量测试 |
| `npm run typecheck` | TypeScript 类型检查 |

## CLI（`apps/cli`）

推荐使用仓库脚本（等价于 `tsx apps/cli/src/index.ts`）：

```powershell
npm run steamer -- --help
npm run steamer -- --version
npm run steamer -- --project <dir> init
npm run steamer -- --project <dir> manifest refresh
npm run steamer -- --project <dir> lint
npm run steamer -- --project <dir> intent gen-impl --entity Lot --stack python
npm run steamer -- --project <dir> session list
```

根 `package.json` 也声明了 `bin.steamer`（`bin/steamer.mjs`），在全局安装或 `npm link` 后可直接运行 `steamer ...`；`init` 会创建 `specs/`、写入默认 mock + plan 配置，并把 `.steamer/layout/` 等运行时目录加入 `.gitignore`。

支持 `--key value` 与 `--key=value` 两种参数写法；未知命令、缺失参数或非法意图返回退出码 2，lint 发现 error 返回退出码 1。

## 目录与约定

```
specs/                  实体规格（*.spec.md，驱动状态机 / 属性 / 转移 / 约束 / 关系）
details/                绑定实体的 UI 交互语义层与呈现说明
architecture/           模块依赖、上下文映射、跨聚合约束
adr/                    架构决策记录
assets/pdl/             伪代码/PDL 资产
src/                    实现代码（文件头可声明 @entity、@specHash、@stack、@coverage、@test）
tests/                  测试（Node/Vitest）
.steamer/               运行时索引、会话、沙箱、布局与本地配置（大部分不进 git）
```

- 关系（实体关系图）由 `specs` 的 Relations 与 `details` 的 bindsTo 派生，只读展示；同一实体对的多条关系在图上聚合为一条连接与一张关系卡片。
- 关系图/模块依赖图的**布局**独立存放在 `.steamer/layout/relations.json`，与关系真相源解耦；刷新后若节点集合不匹配，会回退自动布局并提示，可在图上拖拽后点「保存布局」。
- `.steamer/config.json` 保存 CLI 适配器配置（新项目与示例项目默认均为 `adapter: mock`、`mode: plan`、`timeoutMs: 600000`）；Mock 模式会在界面明确标识，不会伪造写入结果。Windows 下调用真实 CLI 不需要 shell，`.cmd`/`.bat` 垫片会自动解析为 Node 入口；取消/超时会终止整棵进程树。

## 更多文档

- 设计规格与原型：`doc/Steamer-全套文档与原型/`
- 用户视角评审与改进建议：`doc/Steamer-项目评审/`
- 评审修改方案与完成情况：`doc/Steamer-项目评审/修改方案与完成情况.md`
- 交付任务清单：`TASKS.md`
