---
name: QualityCheck
owner: "@carol"
context: quality
ui: false
version: v1
initial: Open
summary: 质检记录（纯后端实体，无界面需求）。
---

# QualityCheck 规格

质量检查（QualityCheck）为纯后端实体，不声明 UI detail（通过 ui:false 豁免 R-COV-02）。

## Attributes

| name | type | required | enum | default | ref |
|---|---|---|---|---|---|
| checkId | string | false |  |  |  |
| result | enum | false | [Pending, Pass, Fail] | Pending |  |

## States

- Open (initial)
- Closed (final)

## Transitions

| action | from | to | guard | raises |
|---|---|---|---|---|
| Close | Open | Closed |  |  |

## Invariants

- INV-QC-01: result == result

## Relations

| to | kind | field |
|---|---|---|
| Lot | logical-fk | lotId |
