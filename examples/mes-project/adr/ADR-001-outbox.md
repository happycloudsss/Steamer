---
id: ADR-001
title: 跨聚合一致性采用 Outbox 模式
status: accepted
date: 2026-01-10
---

# ADR-001: 跨聚合一致性采用 Outbox 模式

## 背景

Lot 修改 Equipment 状态、WorkOrder 向 Equipment 派工时，如果直接跨聚合写库，会让两个聚合同事务耦合，且外部 ERP 同步容易丢事件。

## 决策

所有跨聚合副作用写入本地 outbox 表，与聚合状态变更同事务提交；后台中继异步投递并支持崩溃恢复重试（幂等键 eventId）。

## 影响

- 跨聚合读模型最终一致（秒级）。
- 崩溃恢复不会丢失事件；重复投递由幂等键去重。
- 不要求分布式事务。
