---
model: Equipment
table: equipment
schema: equipment
context: equipment
mapsTo: Equipment
kind: entity
---

# Equipment 数据模型

映射实体 `Equipment`。主键 `id` 对应实体属性 `equipmentId`（领域标识在持久化层统一为主键列 `id`）。

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | 设备主键 |
| equipment_class | enum(CNC, ROBOT, OVEN) | false | | CNC | | | | | 设备类别 |
| status | enum(Offline, Idle, Running, Maintenance) | false | | Offline | | | | | 设备状态 |
| spindle_speed | decimal(18,4) | false | | 0 | | | | >= 0 | 主轴转速 |
| lock_version | bigint | false | | 0 | | | | >= 0 | 乐观锁 |
| created_at_utc | timestamp_utc | false | | | | | | | 创建时间 |
| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_equipment_status | status | false | |
