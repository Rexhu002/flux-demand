-- Private notes stay private across subsequent changes to the demand's visibility.
-- Standalone append-only journal. No change to record_version, workspace revision or experiment triggers.
CREATE TABLE project_memory (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  demand INTEGER NOT NULL,
  thread TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  event_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  private_to TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  at TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  command_hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  detached INTEGER NOT NULL DEFAULT 0,
  UNIQUE(company,demand,thread,revision),
  UNIQUE(company,demand,event_id)
);
--> statement-breakpoint
CREATE INDEX memory_by_project ON project_memory(company,demand,detached,seq DESC);
--> statement-breakpoint
CREATE TRIGGER detach_default_project_memory AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_memory SET detached=1 WHERE company='default' AND demand=CAST(OLD.record_id AS INTEGER);
END;
--> statement-breakpoint
CREATE TRIGGER detach_company_project_memory AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_memory SET detached=1 WHERE company=OLD.company_id AND demand=CAST(OLD.record_id AS INTEGER);
END;
