---
name: wo-concurrency-retry
title: 工单并发冲突重试
kind: behavior
status: final
bindsTo: [WorkOrder]
category: concurrency-retry
summary: 工单回写与外部系统并发时基于 version 的乐观锁重试。
discoveredDuring: 并发评审
---

# 工单并发冲突重试

工单与外部 ERP 回写并发时使用乐观锁 `version`。

- 最多重试 2 次；失败返回 `409`。
- 边界：外部回写覆盖 isFinal 时以服务端版本为准。
