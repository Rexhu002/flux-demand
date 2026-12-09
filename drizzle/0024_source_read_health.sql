CREATE TABLE source_read_health (
  company TEXT NOT NULL,
  source TEXT NOT NULL,
  success_at TEXT NOT NULL,
  through_day TEXT,
  PRIMARY KEY(company,source)
);
--> statement-breakpoint
INSERT INTO source_read_health (company,source,success_at,through_day)
SELECT company_id,feed,last_attempt,last_partition FROM ingest_status
WHERE last_error='' AND last_partition IS NOT NULL;
