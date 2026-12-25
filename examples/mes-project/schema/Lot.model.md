---
model: Lot
table: lot
schema: production
context: production
mapsTo: Lot
kind: entity
---

# Lot 数据模型

映射实体 `Lot`。`work_order_id` 与工单同处生产模块，使用物理外键；设备引用保持逻辑外键。

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | 批次主键 |
| work_order_id | uuid | false | fk | | WorkOrder.id | physical | restrict | | 所属工单 |
| equipment_id | uuid | true | fk | | Equipment.id | logical | | | 当前占用设备（跨模块逻辑引用） |
| planned_qty | decimal(18,4) | false | | 0 | | | | >= 0 | 计划数量 |
| qty | decimal(18,4) | false | | 0 | | | | qty >= 0 AND qty <= planned_qty | 当前数量 |
| status | enum(Created, InProduction, Paused, Completed, Cancelled) | false | | Created | | | | | 批次状态 |
| route_step | integer | false | | 0 | | | | >= 0 | 当前工艺步骤 |
| lock_version | bigint | false | | 0 | | | | >= 0 | 乐观锁 |
| created_at_utc | timestamp_utc | false | | | | | | | 创建时间 |
| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_lot_work_order | work_order_id | false | |
| ix_lot_equipment | equipment_id | false | |
| ix_lot_status | status | false | |
