-- Each immutable memory revision owns at most one event, including across
-- concurrent workers and subsequent days. Its actor owns the disposition.
CREATE TABLE project_review_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_seq INTEGER NOT NULL UNIQUE REFERENCES project_memory(seq) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE,
  created TEXT NOT NULL,
  evidence TEXT NOT NULL CHECK(json_valid(evidence)),
  disposition TEXT NOT NULL DEFAULT 'open' CHECK(disposition IN ('open','snoozed','ignored')),
  until_day TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  handled_at TEXT
);
--> statement-breakpoint
CREATE TRIGGER detach_project_reviews AFTER UPDATE OF detached ON project_memory
WHEN NEW.detached=1
BEGIN
  DELETE FROM project_review_events WHERE memory_seq=NEW.seq;
END;
--> statement-breakpoint
CREATE INDEX project_review_candidates ON project_memory(seq)
WHERE detached=0 AND private_to='' AND state='open' AND kind IN ('action','hypothesis')
  AND json_extract(payload,'$.watchKey') IS NOT NULL;
--> statement-breakpoint
-- One small rotating checkpoint, separate from event evidence and workspaces.
CREATE TABLE project_review_cursor (
  id INTEGER PRIMARY KEY CHECK(id=1),
  after_seq INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO project_review_cursor VALUES(1,0);
