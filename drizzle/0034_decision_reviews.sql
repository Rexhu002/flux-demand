-- An acknowledgement closes just this recipient's reminder. Keep the
-- reviewed receipt separate from the immutable trigger and the shared note.
ALTER TABLE project_review_events ADD COLUMN reviewed_receipt TEXT;
--> statement-breakpoint
-- Keep the maintenance pass proportional to linked decisions, not the
-- entire append-only journal.
CREATE INDEX decision_review_candidates ON project_memory(seq)
WHERE detached=0 AND private_to='' AND state='open' AND kind='decision'
  AND json_extract(payload,'$.analysisReceipt') IS NOT NULL;
--> statement-breakpoint
-- Recover the exact starting point even when the source reports hourly.
CREATE INDEX project_analysis_receipt ON project_analysis(company,demand,receipt);
