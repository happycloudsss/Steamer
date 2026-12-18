---
name: equipment-transaction-boundary
title: 设备状态变更事务边界
kind: behavior
status: final
bindsTo: [Equipment]
category: transaction-boundary
summary: 设备状态变更与事件投影同事务，失败由 outbox 重试。
discoveredDuring: 架构评审
---

# 设备状态变更事务边界

- 状态变更、领域事件写入 outbox 表、读模型投影在同一本地事务提交。
- 崩溃恢复：后台中继按 outbox 未发送记录重试，幂等键为 `eventId`。
- 边界：跨服务调用失败不回滚已提交的本地事务，由 outbox 重试兜底。
