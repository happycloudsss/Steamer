---
name: Lot
owner: "@alice"
context: production
ui: true
version: v1
initial: Created
summary: 生产批次聚合，负责批次生命周期与数量约束。
tags: [wip]
---

# Lot 规格

生产批次（Lot）是生产执行的核心聚合：记录计划数量与实际数量，通过状态机驱动生产流转。

## Attributes

| name | type | required | enum | default | ref |
|---|---|---|---|---|---|
| lotId | string | false |  |  |  |
| workOrderId | string | false |  |  | WorkOrder |
| equipmentId | string | false |  |  | Equipment |
| plannedQty | number | false |  | 0 |  |
| qty | number | false |  | 0 |  |
| status | enum | false | [Created, InProduction, Paused, Completed, Cancelled] | Created |  |
| routeStep | number | false |  | 0 |  |

## States

- Created (initial)
- InProduction
- Paused
- Completed (final)
- Cancelled (final)

## Transitions

| action | from | to | guard | raises |
|---|---|---|---|---|
| Start | Created | InProduction | equipmentReady |  |
| Pause | InProduction | Paused |  |  |
| Resume | Paused | InProduction | equipmentReady |  |
| Complete | InProduction | Completed | qty <= plannedQty |  |
| CancelCreated | Created | Cancelled |  |  |
| CancelInProduction | InProduction | Cancelled |  | LotCancelled |

## Invariants

- INV-LOT-01: qty <= plannedQty
- INV-LOT-02: qty >= 0

## Relations

| to | kind | field |
|---|---|---|
| Equipment | aggregate-ref | equipmentId |
| WorkOrder | logical-fk | workOrderId |

## Side Effects

- Lot->Equipment

## Notes

route-walker 负责按工艺路线推进；批次的乐观锁并发与查询语义见绑定 detail。
