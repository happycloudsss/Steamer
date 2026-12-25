---
model: QualityCheck
table: quality_check
schema: quality
context: quality
mapsTo: QualityCheck
kind: entity
---

# QualityCheck 数据模型

映射纯后端实体 `QualityCheck`。质检记录通过 `lot_id` 引用生产上下文批次，跨模块只保留逻辑外键。

## Columns

| name | type | nullable | key | default | ref | refKind | onDelete | check | comment |
|---|---|---|---|---|---|---|---|---|---|
| id | uuid | false | pk | | | | | | 质检记录主键 |
| lot_id | uuid | false | fk | | Lot.id | logical | | | 检验批次（跨模块逻辑引用） |
| result | enum(Pending, Pass, Fail) | false | | Pending | | | | | 质检结果 |
| lock_version | bigint | false | | 0 | | | | >= 0 | 乐观锁 |
| created_at_utc | timestamp_utc | false | | | | | | | 创建时间 |
| updated_at_utc | timestamp_utc | false | | | | | | | 更新时间 |

## Indexes

| name | columns | unique | where |
|---|---|---|---|
| ix_quality_check_lot | lot_id | false | |
| ix_quality_check_result | result | false | |
