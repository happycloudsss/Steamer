---
model: OutboxEvent
table: outbox_event
schema: infra
context: infra
kind: infra
---

# OutboxEvent 数据模型

纯基础设施表，不映射任何领域实体。用于承载跨聚合异步事件（见 ADR-001）；`aggregate_id` 是多态引用，不声明外键。

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | 事件主键 |
| aggregate_type | text | false | | | | | | | 聚合类型快照 |
| aggregate_id | uuid | false | | | | | | | 聚合实例 ID（多态，无物理 FK） |
| event_type | text | false | | | | | | | 事件类型 |
| payload | json | false | | | | | | | 事件载荷 |
| status | enum(Pending, Published, Failed) | false | | Pending | | | | | 投递状态 |
| retry_count | integer | false | | 0 | | | | >= 0 | 重试次数 |
| published_at_utc | timestamp_utc | true | | | | | | | 投递成功时间 |
| lock_version | bigint | false | | 0 | | | | >= 0 | 乐观锁 |
| created_at_utc | timestamp_utc | false | | | | | | | 创建时间 |
| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_outbox_event_status_created | status, created_at_utc | false | |
| ix_outbox_event_pending | created_at_utc | false | status = 'Pending' |
