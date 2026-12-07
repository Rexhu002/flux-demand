CREATE TABLE ingest_status (
  company_id TEXT NOT NULL,
  feed TEXT NOT NULL,
  last_attempt TEXT NOT NULL,
  last_partition TEXT,
  last_error TEXT NOT NULL,
  failed_batches INTEGER NOT NULL,
  PRIMARY KEY(company_id,feed)
);
