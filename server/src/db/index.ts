import Database from 'better-sqlite3';

const DB_PATH = process.env.DB_PATH ?? 'onboarding.db';

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/**
 * Schema. Raw SQL only – no ORM.
 * agent_steps and audit_log are append-only (enforced with triggers) for auditability.
 * workflow_runs.recommendation (AI suggestion) is deliberately separate from
 * decisions (the executable action, taken by a human or by the autonomy policy).
 */
db.exec(`
CREATE TABLE IF NOT EXISTS cases (
  id            TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_type TEXT NOT NULL CHECK (customer_type IN ('INDIVIDUAL','BUSINESS')),
  payload       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'NEW'
                CHECK (status IN ('NEW','IN_REVIEW','AWAITING_HUMAN','APPROVED','REJECTED')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id                 TEXT PRIMARY KEY,
  case_id            TEXT NOT NULL REFERENCES cases(id),
  autonomy_mode      TEXT NOT NULL CHECK (autonomy_mode IN ('HUMAN_APPROVAL','EXCEPTION_ONLY')),
  state              TEXT NOT NULL
                     CHECK (state IN ('PENDING','RUNNING','AWAITING_HUMAN','COMPLETED','FAILED')),
  recommendation     TEXT CHECK (recommendation IN ('APPROVE','REJECT','REFER')),
  confidence         REAL,
  routing_reasons    TEXT NOT NULL DEFAULT '[]',
  termination_reason TEXT,
  started_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_case ON workflow_runs(case_id);

CREATE TABLE IF NOT EXISTS agent_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id      TEXT NOT NULL REFERENCES workflow_runs(id),
  agent_name  TEXT NOT NULL,
  attempt     INTEGER NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('SUCCESS','ERROR','INVALID_OUTPUT','TIMEOUT','SKIPPED')),
  input_json  TEXT,
  output_json TEXT,
  error       TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_steps_run ON agent_steps(run_id);

CREATE TABLE IF NOT EXISTS decisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     TEXT NOT NULL UNIQUE REFERENCES workflow_runs(id),
  decision   TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  decided_by TEXT NOT NULL,
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     TEXT,
  case_id    TEXT,
  actor      TEXT NOT NULL,
  event      TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_run ON audit_log(run_id);

CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS agent_steps_no_update BEFORE UPDATE ON agent_steps
BEGIN SELECT RAISE(ABORT, 'agent_steps is append-only'); END;
`);
