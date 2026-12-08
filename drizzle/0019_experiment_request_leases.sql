-- Request capacity survives edits, source changes and deletion of the owning run.
CREATE TABLE experiment_request_leases(request TEXT PRIMARY KEY, expires INTEGER NOT NULL);
--> statement-breakpoint
INSERT INTO experiment_request_leases(request,expires)
SELECT request,lease FROM experiment_runs WHERE request IS NOT NULL AND lease>unixepoch()*1000;
--> statement-breakpoint
-- Under v1 a re-enabled source could have a paused run marked as immediately due.
UPDATE experiment_runs SET failures=0,error=NULL
WHERE due=0 AND failures>=3 AND EXISTS (
 SELECT 1 FROM experiment_sources s WHERE s.company=experiment_runs.company AND s.source=experiment_runs.source
);
