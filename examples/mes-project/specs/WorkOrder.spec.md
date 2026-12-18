---
name: WorkOrder
owner: "@alice"
context: production
ui: true
version: v1
initial: Draft
summary: 工单聚合，派工并约束完工数量不超过计划数量。
---

# WorkOrder 规格

工单（WorkOrder）从草稿进入执行与完工；完工数量受 INV-WO-02 约束。

## Attributes

| name | type | required | enum | default | ref |
|---|---|---|---|---|---|
| workOrderId | string | false |  |  |  |
| equipmentId | string | false |  |  | Equipment |
| plannedQty | number | false |  | 0 |  |
| completedQty | number | false |  | 0 |  |
| status | enum | false | [Draft, Running, Done, Cancelled] | Draft |  |
| isFinal | boolean | false |  | false |  |

## States

- Draft (initial)
- Running
- Done (final)
- Cancelled (final)

## Transitions

| action | from | to | guard | raises |
|---|---|---|---|---|
| Start | Draft | Running |  |  |
| Complete | Running | Done | completedQty <= plannedQty |  |
| Cancel | Draft | Cancelled |  |  |

## Invariants

- INV-WO-02: completedQty <= plannedQty

## Relations

| to | kind | field |
|---|---|---|
| Equipment | aggregate-ref | equipmentId |

## Side Effects

- WorkOrder->Equipment

## Notes

isFinal 允许调用方覆盖，用于外部系统回写完工标记（存在重放歧义）。
