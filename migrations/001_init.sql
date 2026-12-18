-- QUORUM storage schema (PostgreSQL 13+). PgKV creates this table automatically on first use;
-- the file documents it and can be applied by hand. Safe to re-run.
-- Every record (users, sessions, rooms with their command logs, ratings, queues, designs, indexes)
-- is one JSON document under a key, with a version used for compare-and-set writes.
CREATE TABLE IF NOT EXISTS kv (
  key     TEXT PRIMARY KEY,
  value   JSONB NOT NULL,
  version BIGINT NOT NULL
);
