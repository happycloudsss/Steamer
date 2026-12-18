---
name: equipment-concurrency-retry
title: 设备占用并发重试
kind: behavior
status: final
bindsTo: [Equipment]
category: concurrency-retry
summary: 设备被多批次占用时基于 version 的乐观锁重试 3 次。
discoveredDuring: 并发评审
---

# 设备占用并发重试

多个批次同时尝试占用同一设备时，使用 `version` 乐观锁；冲突最多重试 3 次，仍失败返回 409。边界：设备停机维护期间不允许重试占用。
