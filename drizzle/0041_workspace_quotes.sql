-- Only explicitly inserted, server-computed comparison blocks. Never store
-- personal turn text, credentials, raw observations or external source details.
CREATE TABLE workspace_prd_quotes (
  company TEXT NOT NULL,
  demand TEXT NOT NULL,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL,
  data_version TEXT NOT NULL,
  proof TEXT NOT NULL,
  selection TEXT NOT NULL CHECK(json_valid(selection)),
  PRIMARY KEY(company,demand,document,revision),
  FOREIGN KEY(company,demand,document,revision)
    REFERENCES project_editions(company,demand,document,revision) ON DELETE CASCADE
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX workspace_quote_versions ON workspace_prd_quotes(company,demand,document,data_version,revision);
--> statement-breakpoint
-- Local deployments may leave foreign key enforcement off.
CREATE TRIGGER forget_workspace_prd_quote AFTER DELETE ON project_editions
BEGIN
  DELETE FROM workspace_prd_quotes WHERE company=OLD.company AND demand=OLD.demand
    AND document=OLD.document AND revision=OLD.revision;
END;
