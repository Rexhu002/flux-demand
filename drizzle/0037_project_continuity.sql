-- Only explicit, company-scoped relations. An edge grants no read rights.
CREATE TABLE project_links (
  company TEXT NOT NULL,
  child TEXT NOT NULL,
  parent TEXT NOT NULL,
  edge TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  closed_at TEXT,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,edge),
  CHECK(parent<>child)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE UNIQUE INDEX linked_project_parents ON project_links(company,child,parent) WHERE closed_at IS NULL;
--> statement-breakpoint
CREATE INDEX linked_project_children ON project_links(company,parent,child) WHERE closed_at IS NULL;
--> statement-breakpoint
-- Relationship alone is not citation. Bind a particular version of a
-- human decision or review to a retained edition in a different project.
CREATE TABLE project_citations (
  company TEXT NOT NULL,
  edge TEXT NOT NULL,
  citation TEXT NOT NULL,
  source_seq INTEGER NOT NULL,
  document TEXT NOT NULL,
  edition INTEGER NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  closed_at TEXT,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,citation)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE UNIQUE INDEX citation_per_edition ON project_citations(company,edge,document,edition,source_seq) WHERE closed_at IS NULL;
--> statement-breakpoint
CREATE INDEX citing_memory ON project_citations(company,source_seq) WHERE closed_at IS NULL;
--> statement-breakpoint
-- Human corrections to explicitly cited evidence, distinct from ongoing
-- source submissions. One action per revision, never a business auto-write.
CREATE TABLE project_corrections (
  company TEXT NOT NULL,
  demand TEXT NOT NULL,
  memory_seq INTEGER NOT NULL,
  receipt_seq INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  source_version TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  actor TEXT NOT NULL,
  author TEXT NOT NULL,
  at TEXT NOT NULL,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,memory_seq,revision),
  UNIQUE(company,memory_seq,source_version)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX corrections_by_receipt ON project_corrections(company,receipt_seq);
--> statement-breakpoint
CREATE INDEX corrections_by_project ON project_corrections(company,demand,memory_seq);
--> statement-breakpoint
CREATE TABLE correction_decisions (
  company TEXT NOT NULL,
  memory_seq INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('maintain','withdraw','supersede')),
  reason TEXT,
  actor TEXT NOT NULL,
  author TEXT NOT NULL,
  at TEXT NOT NULL,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,memory_seq,revision)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE correction_dispositions (
  company TEXT NOT NULL,
  memory_seq INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  principal TEXT NOT NULL,
  until_at TEXT NOT NULL,
  nonce TEXT NOT NULL,
  PRIMARY KEY(company,memory_seq,revision,principal)
) WITHOUT ROWID;
--> statement-breakpoint
-- Explicit purge triggers also apply to restore jobs and previous clients.
CREATE TRIGGER forget_citations_with_link AFTER DELETE ON project_links
BEGIN
  DELETE FROM project_citations WHERE company=OLD.company AND edge=OLD.edge;
END;
--> statement-breakpoint
CREATE TRIGGER forget_citations_with_edition AFTER DELETE ON project_editions
BEGIN
  DELETE FROM project_citations WHERE company=OLD.company AND document=OLD.document AND edition=OLD.revision
    AND edge IN (SELECT edge FROM project_links WHERE company=OLD.company AND child=OLD.demand);
END;
--> statement-breakpoint
CREATE TRIGGER forget_review_with_correction AFTER DELETE ON project_corrections
BEGIN
  DELETE FROM correction_decisions WHERE company=OLD.company AND memory_seq=OLD.memory_seq AND revision=OLD.revision;
  DELETE FROM correction_dispositions WHERE company=OLD.company AND memory_seq=OLD.memory_seq AND revision=OLD.revision;
END;
--> statement-breakpoint
CREATE TRIGGER forget_material_with_receipt AFTER UPDATE OF payload ON project_analysis
WHEN NEW.payload IS NULL
BEGIN
  DELETE FROM project_corrections WHERE company=OLD.company AND receipt_seq=OLD.seq;
END;
--> statement-breakpoint
CREATE TRIGGER forget_deleted_receipt AFTER DELETE ON project_analysis
BEGIN
  DELETE FROM project_corrections WHERE company=OLD.company AND receipt_seq=OLD.seq;
END;
--> statement-breakpoint
CREATE TRIGGER revoke_source_corrections AFTER UPDATE ON agent_connectors
WHEN NEW.generation<>OLD.generation OR NEW.enabled=0
BEGIN
  DELETE FROM project_corrections WHERE company=OLD.company AND receipt_seq IN
    (SELECT seq FROM project_analysis WHERE company=OLD.company AND connector=OLD.connector);
END;
--> statement-breakpoint
CREATE TRIGGER forget_default_links AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_links WHERE company='default' AND (child=OLD.record_id OR parent=OLD.record_id);
  DELETE FROM project_corrections WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER forget_company_links AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  DELETE FROM project_links WHERE company=OLD.company_id AND (child=OLD.record_id OR parent=OLD.record_id);
  DELETE FROM project_corrections WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER forget_insert_links AFTER INSERT ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_links WHERE company=NEW.company_id AND (child=CAST(NEW.demand_id AS TEXT) OR parent=CAST(NEW.demand_id AS TEXT));
  DELETE FROM project_corrections WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
--> statement-breakpoint
CREATE TRIGGER forget_update_links AFTER UPDATE ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  DELETE FROM project_links WHERE company=NEW.company_id AND (child=CAST(NEW.demand_id AS TEXT) OR parent=CAST(NEW.demand_id AS TEXT));
  DELETE FROM project_corrections WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT);
END;
