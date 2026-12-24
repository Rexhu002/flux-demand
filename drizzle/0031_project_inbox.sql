-- Explicit, short message excerpts need a human decision. A pending input
-- never participates in project_memory, workspace versions or experiments.
CREATE TABLE project_inbox (
  company TEXT NOT NULL,
  id TEXT NOT NULL,
  connector TEXT NOT NULL,
  generation TEXT NOT NULL,
  label TEXT NOT NULL,
  event_key TEXT NOT NULL,
  source_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('message','system','agent')),
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  demand_id TEXT NOT NULL,
  demand_version TEXT NOT NULL,
  segment INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('progress','decision','blocker','hypothesis')),
  excerpt TEXT NOT NULL CHECK(length(excerpt)<=500),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','ignored','revoked','expired','detached')),
  decided_at TEXT, decided_by TEXT, decision_hash TEXT, thread TEXT,
  PRIMARY KEY (company,id),
  UNIQUE (company,connector,event_key),
  UNIQUE (company,connector,source_key)
);
--> statement-breakpoint
CREATE INDEX project_inbox_pending ON project_inbox(company,state,demand_id,received_at DESC);
--> statement-breakpoint
CREATE INDEX project_inbox_expiry ON project_inbox(expires_at) WHERE state='pending';
--> statement-breakpoint
CREATE TRIGGER revoke_project_inbox AFTER UPDATE ON agent_connectors
WHEN NEW.generation<>OLD.generation OR NEW.enabled=0
BEGIN
  UPDATE project_inbox SET state='revoked',excerpt='' WHERE company=OLD.company AND connector=OLD.connector AND state='pending';
END;
--> statement-breakpoint
CREATE TRIGGER hide_private_project_inbox AFTER INSERT ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  UPDATE project_inbox SET state='revoked',excerpt='' WHERE company=NEW.company_id AND demand_id=CAST(NEW.demand_id AS TEXT) AND state='pending';
END;
--> statement-breakpoint
CREATE TRIGGER hide_changed_project_inbox AFTER UPDATE ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  UPDATE project_inbox SET state='revoked',excerpt='' WHERE company=NEW.company_id AND demand_id=CAST(NEW.demand_id AS TEXT) AND state='pending';
END;
--> statement-breakpoint
CREATE TRIGGER detach_default_project_inbox AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_inbox SET state='detached',excerpt='' WHERE company='default' AND demand_id=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER detach_company_project_inbox AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_inbox SET state='detached',excerpt='' WHERE company=OLD.company_id AND demand_id=OLD.record_id;
END;
