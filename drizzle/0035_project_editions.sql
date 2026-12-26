-- Only saved editions explicitly retained by a user or referenced by a
-- document, note or follow-up. Drafts never enter this store.
CREATE TABLE project_editions (
  company TEXT NOT NULL,
  demand TEXT NOT NULL,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  reason TEXT NOT NULL CHECK(reason IN ('reference','pinned')),
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,demand,document,revision)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TRIGGER forget_default_editions AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_editions WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
-- A title or unrelated project update must not invalidate an edition.
CREATE TRIGGER protect_default_editions AFTER UPDATE OF payload ON workspace_records
WHEN OLD.collection='demands' AND EXISTS(SELECT 1 FROM project_editions WHERE company='default' AND demand=OLD.record_id)
  AND (NEW.payload->>'$.visibility'='private' OR OLD.payload->'$.projectDocs' IS NOT NEW.payload->'$.projectDocs')
BEGIN
  DELETE FROM project_editions WHERE company='default' AND demand=OLD.record_id AND (NEW.payload->>'$.visibility'='private'
    OR NOT EXISTS(SELECT 1 FROM json_each(NEW.payload,'$.projectDocs') d WHERE d.value->>'$.id'=document));
  SELECT RAISE(ABORT,'pinned edition conflict') WHERE EXISTS(
    SELECT 1 FROM project_editions e JOIN json_each(NEW.payload,'$.projectDocs') d
      ON d.value->>'$.id'=e.document
    WHERE e.company='default' AND e.demand=OLD.record_id AND
      (e.revision>d.value->>'$.version' OR
       (e.revision=d.value->>'$.version' AND json_extract(d.value,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis')
           IS NOT json_extract(e.payload,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis')) OR
       (e.revision=d.value->>'$.previous.version' AND json_extract(d.value->'$.previous','$.title','$.kind','$.body','$.updated','$.assistant','$.basis')
           IS NOT json_extract(e.payload,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis'))));
END;
--> statement-breakpoint
CREATE TRIGGER forget_company_editions AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_editions WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
--> statement-breakpoint
-- A title or unrelated project update must not invalidate an edition.
CREATE TRIGGER protect_company_editions AFTER UPDATE OF payload ON company_records
WHEN OLD.collection='demands' AND EXISTS(SELECT 1 FROM project_editions WHERE company=OLD.company_id AND demand=OLD.record_id)
  AND (NEW.payload->>'$.visibility'='private' OR OLD.payload->'$.projectDocs' IS NOT NEW.payload->'$.projectDocs')
BEGIN
  DELETE FROM project_editions WHERE company=OLD.company_id AND demand=OLD.record_id AND (NEW.payload->>'$.visibility'='private'
    OR NOT EXISTS(SELECT 1 FROM json_each(NEW.payload,'$.projectDocs') d WHERE d.value->>'$.id'=document));
  SELECT RAISE(ABORT,'pinned edition conflict') WHERE EXISTS(
    SELECT 1 FROM project_editions e JOIN json_each(NEW.payload,'$.projectDocs') d
      ON d.value->>'$.id'=e.document
    WHERE e.company=OLD.company_id AND e.demand=OLD.record_id AND
      (e.revision>d.value->>'$.version' OR
       (e.revision=d.value->>'$.version' AND json_extract(d.value,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis')
           IS NOT json_extract(e.payload,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis')) OR
       (e.revision=d.value->>'$.previous.version' AND json_extract(d.value->'$.previous','$.title','$.kind','$.body','$.updated','$.assistant','$.basis')
           IS NOT json_extract(e.payload,'$.title','$.kind','$.body','$.updated','$.assistant','$.basis'))));
END;
--> statement-breakpoint
CREATE TRIGGER hide_insert_editions AFTER INSERT ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_editions WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
--> statement-breakpoint
CREATE TRIGGER hide_update_editions AFTER UPDATE ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_editions WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
