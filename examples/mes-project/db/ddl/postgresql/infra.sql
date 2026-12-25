-- @dialect postgresql
-- @modelHash 687544054b66075b
-- 逻辑模型: schema/OutboxEvent.model.md（PostgreSQL 物理 DDL）

CREATE SCHEMA IF NOT EXISTS infra;

CREATE TABLE infra.outbox_event (
  id uuid NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'Pending',
  retry_count integer NOT NULL DEFAULT 0,
  published_at_utc timestamptz,
  lock_version bigint NOT NULL DEFAULT 0,
  created_at_utc timestamptz NOT NULL,
  updated_at_utc timestamptz NOT NULL,
  CONSTRAINT pk_outbox_event PRIMARY KEY (id),
  CONSTRAINT chk_outbox_event_status CHECK (status IN ('Pending', 'Published', 'Failed')),
  CONSTRAINT chk_outbox_event_retry_count CHECK (retry_count >= 0),
  CONSTRAINT chk_outbox_event_lock_version CHECK (lock_version >= 0)
);

CREATE INDEX ix_outbox_event_status_created ON infra.outbox_event (status, created_at_utc);
CREATE INDEX ix_outbox_event_pending ON infra.outbox_event (created_at_utc) WHERE status = 'Pending';
