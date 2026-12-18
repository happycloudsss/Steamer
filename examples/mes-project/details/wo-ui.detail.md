---
name: wo-ui
title: 工单页面交互设计
kind: ui
status: draft
bindsTo: [WorkOrder]
summary: 工单列表与详情页交互语义。
discoveredDuring: UI 评审
---

# 工单页面交互设计

## 交互语义层

```yaml
fields:
  - name: workOrderId
    label: 工单号
    control: input
    readonly: true
  - name: plannedQty
    label: 计划数量
    control: number
    required: true
  - name: completedQty
    label: 完工数量
    control: number
  - name: status
    label: 状态
    control: tag
list:
  columns: [workOrderId, status, plannedQty, completedQty]
  sortable: [workOrderId]
  filter: [status]
  defaultSort: workOrderId asc
states:
  Draft: { label: 草稿, color: gray }
  Running: { label: 执行中, color: green }
  Done: { label: 已完工, color: blue }
  Cancelled: { label: 已取消, color: red }
commands:
  - command: Start
    visibleIn: [Draft]
    confirm: false
  - command: Complete
    visibleIn: [Running]
    confirm: true
  - command: Cancel
    visibleIn: [Draft]
    confirm: true
```

## 呈现层

沿用批次页面的表格 + 状态徽标布局。
