---
model: WorkOrder
table: work_order
schema: production
context: production
mapsTo: WorkOrder
kind: entity
---

# WorkOrder 数据模型

映射实体 `WorkOrder`。工单通过 `equipment_id` 引用设备能力上下文，跨模块只保留逻辑外键。

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | 工单主键 |
| equipment_id | uuid | true | fk | | Equipment.id | logical | | | 派工设备（跨模块逻辑引用） |
| planned_qty | decimal(18,4) | false | | 0 | | | | >= 0 | 计划数量 |
| completed_qty | decimal(18,4) | false | | 0 | | | | completed_qty <= planned_qty | 完工数量 |
| status | enum(Draft, Running, Done, Cancelled) | false | | Draft | | | | | 工单状态 |
| is_final | boolean | false | | false | | | | | 外部回写完工标记 |
| lock_version | bigint | false | | 0 | | | | >= 0 | 乐观锁 |
| created_at_utc | timestamp_utc | false | | | | | | | 创建时间 |
| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_work_order_equipment | equipment_id | false | |
| ix_work_order_status | status | false | |
