-- @dialect postgresql
-- @modelHash 687544054b66075b
-- 逻辑模型: schema/QualityCheck.model.md（PostgreSQL 物理 DDL）

CREATE SCHEMA IF NOT EXISTS quality;

CREATE TABLE quality.quality_check (
  id uuid NOT NULL,
  lot_id uuid NOT NULL,
  result text NOT NULL DEFAULT 'Pending',
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_quality_check PRIMARY KEY (id),
  CONSTRAINT chk_quality_check_result CHECK (result IN ('Pending', 'Pass', 'Fail')),
  CONSTRAINT chk_quality_check_lock_version CHECK (lock_version >= 0)
);

CREATE INDEX ix_quality_check_lot ON quality.quality_check (lot_id);
CREATE INDEX ix_quality_check_result ON quality.quality_check (result);
