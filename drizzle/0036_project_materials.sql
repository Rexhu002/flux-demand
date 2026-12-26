-- External PRD receipts only. Never store a URL or whole document here.
CREATE TABLE project_materials (
  company TEXT NOT NULL,
  demand TEXT NOT NULL,
  connector TEXT NOT NULL,
  generation TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  revision INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('summary','version','unavailable')),
  source_version TEXT,
  observed_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  expires_at TEXT,
  outline TEXT,
  PRIMARY KEY(company,demand,connector,generation,revision),
  UNIQUE(company,demand,connector,generation,event_key)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX project_material_expiration ON project_materials(expires_at) WHERE outline IS NOT NULL;
--> statement-breakpoint
-- Keep only the latest permitted excerpt. A notice about a newer version
-- must not resurrect the previous excerpt, even when versions are renamed.
CREATE TRIGGER replace_project_outline AFTER INSERT ON project_materials
BEGIN
  UPDATE project_materials SET outline=NULL
  WHERE company=NEW.company AND demand=NEW.demand AND connector=NEW.connector
    AND generation=NEW.generation AND revision<NEW.revision AND outline IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER revoke_project_outline AFTER UPDATE ON agent_connectors
WHEN NEW.generation<>OLD.generation OR NEW.enabled=0
BEGIN
  DELETE FROM project_materials WHERE company=OLD.company AND connector=OLD.connector;
END;
--> statement-breakpoint
CREATE TRIGGER forget_default_project_outline AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_materials WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER forget_company_project_outline AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_materials WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER rebind_default_project_outline AFTER UPDATE OF payload ON workspace_records
WHEN OLD.collection='demands' AND (NEW.payload->>'$.prdUrl' IS NOT OLD.payload->>'$.prdUrl' OR NEW.payload->>'$.visibility'='private')
BEGIN
  DELETE FROM project_materials WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER rebind_company_project_outline AFTER UPDATE OF payload ON company_records
WHEN OLD.collection='demands' AND (NEW.payload->>'$.prdUrl' IS NOT OLD.payload->>'$.prdUrl' OR NEW.payload->>'$.visibility'='private')
BEGIN
  DELETE FROM project_materials WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER hide_insert_project_outline AFTER INSERT ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_materials WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
--> statement-breakpoint
CREATE TRIGGER hide_update_project_outline AFTER UPDATE ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_materials WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
