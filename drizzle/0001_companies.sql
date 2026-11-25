CREATE TABLE company_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  markdown TEXT NOT NULL,
  version INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  token TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE company_records (
  company_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY(company_id, collection, record_id)
);
