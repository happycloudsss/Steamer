---
name: lot-query-semantics
title: 批次查询语义
kind: behavior
status: final
bindsTo: [Lot]
category: query-semantics
summary: 批次列表按创建时间倒序分页，默认每页 20，可按状态过滤。
discoveredDuring: 查询评审
---

# 批次查询语义

- 分页：默认 page=1, size=20，最大 size=100。
- 排序：默认 `createdAt desc`，支持 `plannedQty` 排序。
- 过滤：按 `status` 与 `equipmentId` 精确匹配。
- 边界：过滤条件为空时不附加 where；超过最大页返回空数组而非错误。
