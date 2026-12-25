-- @dialect postgresql
-- @modelHash 687544054b66075b
-- 逻辑模型: schema/WorkOrder.model.md、schema/Lot.model.md（PostgreSQL 物理 DDL）

CREATE SCHEMA IF NOT EXISTS production;

CREATE TABLE production.work_order (
  id uuid NOT NULL,
  equipment_id uuid,
  planned_qty numeric(18,4) NOT NULL DEFAULT 0,
  completed_qty numeric(18,4) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Draft',
  is_final boolean NOT NULL DEFAULT false,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_work_order PRIMARY KEY (id),
  CONSTRAINT chk_work_order_status CHECK (status IN ('Draft', 'Running', 'Done', 'Cancelled')),
  CONSTRAINT chk_work_order_planned_qty CHECK (planned_qty >= 0),
  CONSTRAINT chk_work_order_completed_qty CHECK (completed_qty <= planned_qty),
  CONSTRAINT chk_work_order_lock_version CHECK (lock_version >= 0)
);

CREATE INDEX ix_work_order_equipment ON production.work_order (equipment_id);
CREATE INDEX ix_work_order_status ON production.work_order (status);

CREATE TABLE production.lot (
  id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  equipment_id uuid,
  planned_qty numeric(18,4) NOT NULL DEFAULT 0,
  qty numeric(18,4) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Created',
  route_step integer NOT NULL DEFAULT 0,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_lot PRIMARY KEY (id),
  CONSTRAINT fk_lot_work_order FOREIGN KEY (work_order_id) REFERENCES production.work_order (id) ON DELETE RESTRICT,
  CONSTRAINT chk_lot_status CHECK (status IN ('Created', 'InProduction', 'Paused', 'Completed', 'Cancelled')),
  CONSTRAINT chk_lot_planned_qty CHECK (planned_qty >= 0),
  CONSTRAINT chk_lot_qty CHECK (qty >= 0 AND qty <= planned_qty),
  CONSTRAINT chk_lot_route_step CHECK (route_step >= 0),
  CONSTRAINT chk_lot_lock_version CHECK (lock_version >= 0)
);

CREATE INDEX ix_lot_work_order ON production.lot (work_order_id);
CREATE INDEX ix_lot_equipment ON production.lot (equipment_id);
CREATE INDEX ix_lot_status ON production.lot (status);
