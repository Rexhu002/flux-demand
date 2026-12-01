CREATE TABLE demand_visibility (
  company_id TEXT NOT NULL,
  demand_id INTEGER NOT NULL,
  principal TEXT NOT NULL,
  is_private INTEGER NOT NULL CHECK (is_private IN (0,1)),
  titles TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(titles)),
  PRIMARY KEY (company_id,demand_id)
);
--> statement-breakpoint
INSERT OR IGNORE INTO demand_visibility(company_id,demand_id,principal,is_private)
SELECT company_id,demand_id,actor_id,0 FROM audit_events
WHERE action='demand.create' AND actor_kind='user' AND actor_id<>'' AND demand_id IS NOT NULL ORDER BY id;
--> statement-breakpoint
ALTER TABLE backup_restore_jobs ADD COLUMN principal TEXT NOT NULL DEFAULT '';
