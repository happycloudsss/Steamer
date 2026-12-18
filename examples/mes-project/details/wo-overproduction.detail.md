---
name: wo-overproduction
title: 工单超产容差与完工口径
kind: behavior
status: draft
bindsTo: [WorkOrder]
category: algorithm
tension: 放宽 1.1 倍与 INV-WO-02「不超产」疑似矛盾，待业务拍板。
summary: 讨论允许 10% 超产容差的方案（与 INV-WO-02 存在未决张力）。
discoveredDuring: 工单评审
---

# 工单超产容差与完工口径

生产现场存在少量超产需求，方案提议允许完工数量达到计划数量的 1.1 倍。

> 未决张力：放宽 1.1 倍与 INV-WO-02（completedQty <= plannedQty）疑似矛盾，需要业务方确认是否修改不变式。

- 边界：若不修改不变式，则 `Complete` 的 guard 必须维持 `completedQty <= plannedQty`。
