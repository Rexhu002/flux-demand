CREATE TABLE workspace_head (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  token TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE workspace_records (
  collection TEXT NOT NULL CHECK (collection IN ('demands','revenue','tools')),
  record_id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (collection, record_id)
);
