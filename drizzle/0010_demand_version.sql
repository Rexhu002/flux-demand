ALTER TABLE workspace_records ADD COLUMN record_version TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE company_records ADD COLUMN record_version TEXT NOT NULL DEFAULT 'legacy';
