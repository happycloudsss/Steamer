---
name: lot-pricing-and-flow
title: 批次数量与流转语义
kind: behavior
status: final
bindsTo: [Lot]
category: algorithm
summary: 批次数量核算与 route-walker 推进步骤。
discoveredDuring: Lot 规格评审
---

# 批次数量与流转语义

批次数量只允许在 `Start`/`Complete` 边界变化，禁止在 `Paused` 期间修改计划数量。

## 算法步骤

1. 读取当前 `routeStep` 与工艺路线步骤表。
2. 若当前步骤完成数量累计达到阈值，则 `routeStep + 1`。
3. 到最后一步时触发 `Complete` 前置检查 `qty <= plannedQty`。
4. 任一步失败回滚到上一已提交步骤。

边界：最后一步完成后不得继续推进；数量为 0 的批次不允许 `Start`。
