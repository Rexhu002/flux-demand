-- The scheduler uses its failure counter as a pause flag for immediate failures.
ALTER TABLE experiment_runs ADD COLUMN failure_streak INTEGER DEFAULT 0;
--> statement-breakpoint
UPDATE experiment_runs SET failure_streak=CASE
  WHEN failures>=3 AND error IN ('ACCESS_DENIED','INVALID_QUERY') THEN NULL
  ELSE failures END;
