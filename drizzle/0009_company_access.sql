CREATE TABLE company_access_configs (
  company_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, token TEXT NOT NULL,
  config TEXT NOT NULL CHECK(json_valid(config))
);
--> statement-breakpoint
CREATE TABLE company_access_changes (
  company_id TEXT NOT NULL, revision INTEGER NOT NULL, changed_at TEXT NOT NULL,
  actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL CHECK(json_valid(detail)),
  PRIMARY KEY(company_id,revision)
);
