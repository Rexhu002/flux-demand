-- Append-only schema upgrade. Existing inline arrays remain readable until a
-- successful write moves them. These pages never contain adapter results.
CREATE TABLE workspace_sid_pages (
  company_id TEXT NOT NULL, demand_id TEXT NOT NULL,
  segment INTEGER NOT NULL CHECK(segment>0), page INTEGER NOT NULL CHECK(page>=0),
  hash TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_type(payload)='array'),
  PRIMARY KEY(company_id,demand_id,segment,page)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE workspace_sid_restore (
  scope TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL,
  demand_id TEXT NOT NULL, segment INTEGER NOT NULL CHECK(segment>0),
  page INTEGER NOT NULL CHECK(page>=0), hash TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_type(payload)='array'),
  PRIMARY KEY(scope,id,part,demand_id,segment,page)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TRIGGER workspace_sid_delete AFTER DELETE ON workspace_records
WHEN OLD.collection='demands' BEGIN
 DELETE FROM workspace_sid_pages WHERE company_id='default' AND demand_id=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER company_sid_delete AFTER DELETE ON company_records
WHEN OLD.collection='demands' BEGIN
 DELETE FROM workspace_sid_pages WHERE company_id=OLD.company_id AND demand_id=OLD.record_id;
END;
