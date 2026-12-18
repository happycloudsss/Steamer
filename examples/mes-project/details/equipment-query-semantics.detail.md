---
name: equipment-query-semantics
title: 设备列表查询语义
kind: behavior
status: final
bindsTo: [Equipment]
category: query-semantics
summary: 设备列表按 equipmentClass 过滤，分页默认 20。
discoveredDuring: 查询评审
---

# 设备列表查询语义

- 分页默认 20，最大 100；按 `equipmentClass`、`status` 过滤。
- 排序默认 `equipmentId asc`。
- 边界：无匹配时返回空列表。
