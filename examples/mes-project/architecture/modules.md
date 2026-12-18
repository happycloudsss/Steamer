---
modules:
  - name: production
    description: 生产执行上下文（批次/工单）
    owns: [Lot, WorkOrder]
    dependsOn: [equipment, quality]
  - name: equipment
    description: 设备能力上下文
    owns: [Equipment]
    dependsOn: []
  - name: quality
    description: 质量检验上下文
    owns: [QualityCheck]
    dependsOn: []
crossAggregate:
  - from: Lot
    to: Equipment
    txBoundary: outbox
    async: true
    adr: ADR-001
    description: 批次占用/释放设备通过 outbox 异步通知，本地事务只写 outbox。
  - from: WorkOrder
    to: Equipment
    txBoundary: outbox
    async: true
    adr: ADR-001
    description: 工单派工通过 outbox 写设备占用事件。
integration:
  - name: erp-sync
    kind: http
deployment:
  topology: 单机 SQLite(WAL) + Hono 薄服务 + 静态前端
---

# 架构说明

模块依赖方向：production → equipment / quality；不允许反向依赖（R-ARCH-01 无环）。
跨聚合交互统一走 outbox，事务边界与崩溃恢复见 ADR-001。
