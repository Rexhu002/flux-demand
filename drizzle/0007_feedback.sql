CREATE TABLE workspace_records_next (
  collection TEXT NOT NULL CHECK (collection IN ('demands','revenue','tools','reportHistory','boardViews','assistantItems','feedback')),
  record_id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (collection, record_id)
);
--> statement-breakpoint
INSERT INTO workspace_records_next SELECT collection,record_id,payload FROM workspace_records;
--> statement-breakpoint
DROP TABLE workspace_records;
--> statement-breakpoint
ALTER TABLE workspace_records_next RENAME TO workspace_records;
