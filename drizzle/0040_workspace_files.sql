-- Private uploads and drafts belong to a verified account in one company.
-- Versions are immutable. A reference always addresses both id and version.
CREATE TABLE workspace_file_versions (
  company TEXT NOT NULL,
  principal TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('upload','draft')),
  size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 5242880),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  receipt TEXT NOT NULL UNIQUE,
  PRIMARY KEY (company,principal,id,version)
);
--> statement-breakpoint
-- Keep each row small for D1. Payload is canonical base64 of original bytes.
CREATE TABLE workspace_file_chunks (
  receipt TEXT NOT NULL REFERENCES workspace_file_versions(receipt) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (receipt,part)
);
--> statement-breakpoint
-- Local SQLite can be opened without foreign key enforcement.
CREATE TRIGGER workspace_file_purge AFTER DELETE ON workspace_file_versions
BEGIN
  DELETE FROM workspace_file_chunks WHERE receipt=OLD.receipt;
END;
