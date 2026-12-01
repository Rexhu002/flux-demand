CREATE TABLE backup_restore_jobs (
  scope TEXT NOT NULL,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  parts INTEGER NOT NULL CHECK (parts > 0),
  state TEXT NOT NULL CHECK (state IN ('open','applying','complete')),
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (scope,id)
);
--> statement-breakpoint
CREATE INDEX backup_restore_jobs_expiry ON backup_restore_jobs(expires_at);
--> statement-breakpoint
CREATE TABLE backup_restore_parts (
  scope TEXT NOT NULL,
  id TEXT NOT NULL,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (scope,id,part),
  FOREIGN KEY (scope,id) REFERENCES backup_restore_jobs(scope,id) ON DELETE CASCADE
);
