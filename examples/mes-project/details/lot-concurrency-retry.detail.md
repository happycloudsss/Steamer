---
name: lot-concurrency-retry
title: 批次并发冲突与重试策略
kind: behavior
status: final
bindsTo: [Lot]
category: concurrency-retry
summary: 乐观锁 version 冲突时重试 3 次，仍失败返回 409。
discoveredDuring: 并发评审
---

# 批次并发冲突与重试策略

批次写入使用乐观锁 `version` 字段。

- 谁重试：命令入口统一重试，最多 3 次，指数退避 20/40/80ms。
- 快照失败：重新加载聚合后重放命令。
- 最终失败返回 `409 Conflict`，不产生部分写入。
- 边界：重试仅针对 version 冲突，不重试业务校验失败（如 `qty > plannedQty`）。
