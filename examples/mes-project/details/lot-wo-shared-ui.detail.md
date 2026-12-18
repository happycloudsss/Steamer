---
name: lot-wo-shared-ui
title: 批次与工单共用状态徽标规范
kind: ui
status: draft
bindsTo: [Lot, WorkOrder]
summary: 批次与工单共用同一套状态徽标与语义色映射。
discoveredDuring: UI 一致性评审
---

# 批次与工单共用状态徽标规范

批次（Lot）与工单（WorkOrder）的状态徽标共用一套语义色，避免同状态下两页颜色不一致。

## 交互语义层

```yaml
fields:
  - name: status
    label: 状态
    control: tag
states:
  Created: { label: 已创建, color: gray }
  Draft: { label: 草稿, color: gray }
  InProduction: { label: 生产中, color: green }
  Running: { label: 执行中, color: green }
  Paused: { label: 已暂停, color: orange }
  Completed: { label: 已完成, color: blue }
  Done: { label: 已完工, color: blue }
  Cancelled: { label: 已取消, color: red }
list:
  columns: [status]
commands:
  - command: Complete
    visibleIn: [InProduction, Running]
    confirm: true
```

## 呈现层

共用 `n-tag` 小尺寸标签；颜色 token 与应用其余部分一致。
