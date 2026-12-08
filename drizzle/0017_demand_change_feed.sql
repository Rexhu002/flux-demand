ALTER TABLE backup_restore_jobs ADD COLUMN access_revision INTEGER;
--> statement-breakpoint
CREATE TABLE demand_change_feed (
  company_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  operation TEXT NOT NULL,
  items TEXT NOT NULL CHECK(json_valid(items)),
  PRIMARY KEY(company_id, revision)
);
