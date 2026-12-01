CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT NOT NULL,
  demand_id INTEGER,
  action TEXT NOT NULL,
  at TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  delegated_by TEXT,
  request_id TEXT NOT NULL,
  legacy_count INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL CHECK(json_valid(detail))
);
--> statement-breakpoint
CREATE INDEX audit_demand_timeline ON audit_events(company_id,demand_id,id);
--> statement-breakpoint
CREATE TABLE workspace_write_receipts (
  company_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY(company_id,actor_id,request_id)
);
