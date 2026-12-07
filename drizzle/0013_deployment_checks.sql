CREATE TABLE IF NOT EXISTS deployment_checks (
  company_id TEXT NOT NULL,
  baseline TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  source TEXT NOT NULL,
  report TEXT NOT NULL,
  PRIMARY KEY (company_id, baseline)
);
