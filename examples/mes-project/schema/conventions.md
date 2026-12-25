---
kind: schema-conventions
naming: snake_case
primaryKey: uuid
physicalFkAcrossModules: forbid
enumStrategy: check
dialects:
  postgresql:
    version: "16"
    defaultSchema: public
    types:
      uuid: uuid
      string: varchar
      text: text
      integer: integer
      bigint: bigint
      decimal: numeric
      boolean: boolean
      timestamp_utc: timestamptz
      date: date
      json: jsonb
      bytes: bytea
---

# 数据模型约定

本目录是逻辑数据模型（Logical Data Model）的真相源，物理 DDL 与 ER 图均由这一层派生。

## 模型文件格式

- 每个表族一份 `schema/<Model>.model.md`，`model` 为模型名，`table` 为逻辑表名，`schema` 为数据库逻辑 schema（对应模块名，纯基础设施表可用 `infra`）。
- `mapsTo` 指向领域实体名（`specs/*.spec.md` 的 `name`）；纯基础设施表不写 `mapsTo` 并设置 `kind: infra`；关联中间表使用 `kind: join`。
- `## Columns` 使用逻辑类型词：`uuid`、`string(n)`、`text`、`integer`、`bigint`、`decimal(p,s)`、`boolean`、`timestamp_utc`、`date`、`json`、`bytes`、`enum(A, B)`。
- `key` 可取 `pk`、`fk` 或 `pk,fk`；`ref` 使用 `Model.column` 指向模型名（不是物理表名），并显式声明 `refKind`：
  - `physical`：同模块内的物理外键，可声明 `onDelete`（`no action` / `restrict` / `cascade` / `set null` / `set default`）；
  - `logical`：仅逻辑引用，不生成外键约束；跨模块引用必须使用 `logical`。
- `## Indexes` 声明普通/唯一/部分索引；`columns` 为列名列表，`where` 用于部分索引谓词（逻辑表达式）。
- 所有表必须声明主键列（`key=pk`），主键列不可空；每张表带 `lock_version` 与 UTC 审计时间列。

## 命名与通用列

- 表名、schema 名、列名、索引名统一 `snake_case`，模型名与实体名使用 PascalCase。
- 主键使用 `uuid`（应用生成）；乐观锁列 `lock_version bigint NOT NULL DEFAULT 0`。
- 时间统一 UTC，列名以 `_at_utc` 结尾；排序与范围查询索引需显式声明。
- 枚举默认落为 CHECK 约束（`enum(pg)` 由物理 DDL 阶段决定是否改为数据库 enum/字典表）。

## 方言

`dialects.postgresql` 给出逻辑类型到 PostgreSQL 物理类型的映射，版本用于 Agent 生成物理 DDL 时的上下文；其他方言可按需追加，不要求与 PostgreSQL 对等。
