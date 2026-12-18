---
name: Equipment
owner: "@bob"
context: equipment
ui: true
version: v1
initial: Offline
summary: 设备/机台聚合，维护设备状态与参数配置。
---

# Equipment 规格

设备（Equipment）是机台能力的边界：状态决定能否被批次占用，参数决定工艺可配置项。

## Attributes

| name | type | required | enum | default | ref |
|---|---|---|---|---|---|
| equipmentId | string | false |  |  |  |
| equipmentClass | enum | false | [CNC, ROBOT, OVEN] | CNC |  |
| status | enum | false | [Offline, Idle, Running, Maintenance] | Offline |  |
| spindleSpeed | number | false |  | 0 |  |

## States

- Offline (initial)
- Idle
- Running
- Maintenance

## Transitions

| action | from | to | guard | raises |
|---|---|---|---|---|
| PowerOn | Offline | Idle |  |  |
| StartJob | Idle | Running |  |  |
| FinishJob | Running | Idle |  |  |
| PowerOff | Idle | Offline |  |  |
| Maintain | Idle | Maintenance |  | EquipmentMaintenance |
| ResolveMaintain | Maintenance | Idle |  |  |

## Invariants

- INV-EQ-01: spindleSpeed >= 0

## Relations

| to | kind | field |
|---|---|---|
| Lot | aggregate-ref |  |

## Notes

设备被 Lot 聚合引用，跨聚合副作用通过 outbox 事件解耦。
