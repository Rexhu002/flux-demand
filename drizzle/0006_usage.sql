CREATE TABLE usage_events (
  company_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  action TEXT NOT NULL,
  object_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (company_id, actor_id, event_id)
);
--> statement-breakpoint
CREATE INDEX usage_company_day ON usage_events(company_id, day);
--> statement-breakpoint
CREATE INDEX usage_expiry ON usage_events(day, company_id);
--> statement-breakpoint
CREATE TABLE usage_monthly (
  company_id TEXT NOT NULL,
  month TEXT NOT NULL,
  action TEXT NOT NULL,
  users INTEGER NOT NULL,
  events INTEGER NOT NULL,
  PRIMARY KEY (company_id, month, action)
);
