-- Private conversations have their own revisions. They never advance a business
-- workspace head, enter exports, or activate ingest/experiment triggers.
CREATE TABLE workspace_threads (
  company TEXT NOT NULL, principal TEXT NOT NULL, id TEXT NOT NULL,
  title TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  work TEXT NOT NULL CHECK(json_valid(work)),
  links TEXT NOT NULL CHECK(json_valid(links)),
  detached INTEGER NOT NULL DEFAULT 0,
  lease TEXT, lease_until INTEGER,
  PRIMARY KEY(company,principal,id)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX workspace_recent ON workspace_threads(company,principal,archived,pinned DESC,updated_at DESC,id);
--> statement-breakpoint
CREATE TABLE workspace_turns (
  company TEXT NOT NULL, principal TEXT NOT NULL, thread TEXT NOT NULL,
  revision INTEGER NOT NULL, event_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL, question TEXT NOT NULL, answer TEXT, model TEXT,
  evidence TEXT NOT NULL CHECK(json_valid(evidence)),
  PRIMARY KEY(company,principal,thread,revision),
  UNIQUE(company,principal,thread,event_id),
  FOREIGN KEY(company,principal,thread) REFERENCES workspace_threads(company,principal,id) ON DELETE CASCADE
) WITHOUT ROWID;
--> statement-breakpoint
-- SQLite deployments don't necessarily enable foreign_keys.
CREATE TRIGGER remove_workspace_turns AFTER DELETE ON workspace_threads BEGIN
  DELETE FROM workspace_turns WHERE company=OLD.company AND principal=OLD.principal AND thread=OLD.id;
END;
--> statement-breakpoint
-- Never re-attach a private thread to a newly created project with a reused ID.
CREATE TRIGGER detach_default_thread AFTER DELETE ON workspace_records WHEN OLD.collection='demands' BEGIN
  UPDATE workspace_threads SET detached=1 WHERE company='default' AND detached=0 AND EXISTS
    (SELECT 1 FROM json_each(links) l WHERE CAST(l.value->>'$.id' AS TEXT)=OLD.record_id);
END;
--> statement-breakpoint
CREATE TRIGGER detach_company_thread AFTER DELETE ON company_records WHEN OLD.collection='demands' BEGIN
  UPDATE workspace_threads SET detached=1 WHERE company=OLD.company_id AND detached=0 AND EXISTS
    (SELECT 1 FROM json_each(links) l WHERE CAST(l.value->>'$.id' AS TEXT)=OLD.record_id);
END;
--> statement-breakpoint
-- Retain only an opaque deletion handle if a shared source is withdrawn.
CREATE TRIGGER restrict_default_thread AFTER UPDATE OF payload ON workspace_records
WHEN NEW.collection='demands' AND (NEW.payload->>'$.visibility'='private'
  OR OLD.payload->'$.projectDocs' IS NOT NEW.payload->'$.projectDocs') BEGIN
  UPDATE workspace_threads SET detached=1 WHERE company='default' AND detached=0 AND EXISTS
    (SELECT 1 FROM json_each(links) l WHERE CAST(l.value->>'$.id' AS TEXT)=NEW.record_id
      AND (NEW.payload->>'$.visibility'='private' OR EXISTS (
        SELECT 1 FROM json_each(l.value,'$.docs') ref WHERE NOT EXISTS
          (SELECT 1 FROM json_each(NEW.payload,'$.projectDocs') d WHERE d.value->>'$.id'=ref.value))));
END;
--> statement-breakpoint
CREATE TRIGGER restrict_company_thread AFTER UPDATE OF payload ON company_records
WHEN NEW.collection='demands' AND (NEW.payload->>'$.visibility'='private'
  OR OLD.payload->'$.projectDocs' IS NOT NEW.payload->'$.projectDocs') BEGIN
  UPDATE workspace_threads SET detached=1 WHERE company=NEW.company_id AND detached=0 AND EXISTS
    (SELECT 1 FROM json_each(links) l WHERE CAST(l.value->>'$.id' AS TEXT)=NEW.record_id
      AND (NEW.payload->>'$.visibility'='private' OR EXISTS (
        SELECT 1 FROM json_each(l.value,'$.docs') ref WHERE NOT EXISTS
          (SELECT 1 FROM json_each(NEW.payload,'$.projectDocs') d WHERE d.value->>'$.id'=ref.value))));
END;
