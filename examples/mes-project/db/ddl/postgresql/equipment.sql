-- @dialect postgresql
-- @modelHash 687544054b66075b
-- 逻辑模型: schema/Equipment.model.md（PostgreSQL 物理 DDL）

CREATE SCHEMA IF NOT EXISTS equipment;

CREATE TABLE equipment.equipment (
  id uuid NOT NULL,
  equipment_class text NOT NULL DEFAULT 'CNC',
  status text NOT NULL DEFAULT 'Offline',
  spindle_speed numeric(18,4) NOT NULL DEFAULT 0,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_equipment PRIMARY KEY (id),
  CONSTRAINT chk_equipment_class CHECK (equipment_class IN ('CNC', 'ROBOT', 'OVEN')),
  CONSTRAINT chk_equipment_status CHECK (status IN ('Offline', 'Idle', 'Running', 'Maintenance')),
  CONSTRAINT chk_equipment_spindle_speed CHECK (spindle_speed >= 0),
  CONSTRAINT chk_equipment_lock_version CHECK (lock_version >= 0)
);

CREATE INDEX ix_equipment_status ON equipment.equipment (status);
