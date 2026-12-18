---
name: equipment-ui
title: 设备页面交互设计
kind: ui
status: final
bindsTo: [Equipment]
summary: 设备能力预览表单与状态色映射。
discoveredDuring: UI 评审
---

# 设备页面交互设计

## 交互语义层

```yaml
fields:
  - name: equipmentId
    label: 设备编号
    control: input
    readonly: true
  - name: equipmentClass
    label: 设备类型
    control: select
    options: [CNC, ROBOT, OVEN]
  - name: spindleSpeed
    label: 主轴转速
    control: number
  - name: status
    label: 状态
    control: tag
list:
  columns: [equipmentId, equipmentClass, status]
  sortable: [equipmentId]
  filter: [equipmentClass, status]
  defaultSort: equipmentId asc
states:
  Offline: { label: 离线, color: gray }
  Idle: { label: 空闲, color: blue }
  Running: { label: 运行中, color: green }
  Maintenance: { label: 维护中, color: orange }
commands:
  - command: PowerOn
    visibleIn: [Offline]
    confirm: false
  - command: StartJob
    visibleIn: [Idle]
    confirm: false
  - command: Maintain
    visibleIn: [Idle]
    confirm: true
```

## 呈现层

能力预览器采用 Naive UI 表单控件；具体组件为框架相关呈现层。
