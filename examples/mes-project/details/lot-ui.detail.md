---
name: lot-ui
title: 批次页面交互设计
kind: ui
status: final
bindsTo: [Lot]
summary: 批次列表与详情页的交互语义：字段控件、状态色、命令按钮可见性与二次确认。
discoveredDuring: UI 评审
---

# 批次页面交互设计

批次页面分为列表页与详情页：列表页突出状态与数量，详情页承载状态机命令。

## 交互语义层

```yaml
fields:
  - name: lotId
    label: 批次号
    control: input
    readonly: true
  - name: workOrderId
    label: 工单
    control: select
    source: WorkOrder
  - name: equipmentId
    label: 设备
    control: select
    source: Equipment
  - name: plannedQty
    label: 计划数量
    control: number
    required: true
  - name: qty
    label: 实际数量
    control: number
    readonly: true
  - name: status
    label: 状态
    control: tag
list:
  columns: [lotId, status, plannedQty, qty, equipmentId]
  sortable: [lotId, plannedQty]
  filter: [status, equipmentId]
  defaultSort: createdAt desc
states:
  Created:
    label: 已创建
    color: gray
  InProduction:
    label: 生产中
    color: green
  Paused:
    label: 已暂停
    color: orange
  Completed:
    label: 已完成
    color: blue
  Cancelled:
    label: 已取消
    color: red
commands:
  - command: Start
    label: 开始
    visibleIn: [Created]
    confirm: false
  - command: Pause
    label: 暂停
    visibleIn: [InProduction]
    confirm: false
  - command: Resume
    label: 继续
    visibleIn: [Paused]
    confirm: false
  - command: Complete
    label: 完工
    visibleIn: [InProduction]
    confirm: true
    confirmText: 确认完工？完工后不可修改数量
  - command: CancelCreated
    label: 取消
    visibleIn: [Created]
    confirm: true
  - command: CancelInProduction
    label: 取消
    visibleIn: [InProduction]
    confirm: true
```

## 呈现层

列表页采用 Naive UI `n-data-table`，状态列用 `n-tag`；详情页顶部为概览卡，下方为状态机与命令按钮区。具体组件与像素布局属框架相关呈现层，重放时允许被目标栈重新诠释。
