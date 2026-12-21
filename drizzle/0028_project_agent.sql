-- Activation is bound to one company, credential and scope. No secrets or chat text.
CREATE TABLE agent_connectors (
  company TEXT NOT NULL, connector TEXT NOT NULL, fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL, generation TEXT NOT NULL, changed_at TEXT NOT NULL, changed_by TEXT NOT NULL,
  PRIMARY KEY (company, connector)
);
--> statement-breakpoint
CREATE TABLE agent_suggestions (
  company TEXT NOT NULL, id TEXT NOT NULL, connector TEXT NOT NULL,
  generation TEXT NOT NULL, label TEXT NOT NULL, event_key TEXT NOT NULL, input_hash TEXT NOT NULL,
  source TEXT NOT NULL, demand_id TEXT NOT NULL, demand_version TEXT NOT NULL,
  original TEXT NOT NULL, proposed TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
  history TEXT NOT NULL DEFAULT '[]', decided_by TEXT, decided_at TEXT, result_version TEXT,
  PRIMARY KEY (company, id), UNIQUE (company, connector, event_key)
);
--> statement-breakpoint
CREATE INDEX agent_inbox ON agent_suggestions (company, state, created_at DESC);
--> statement-breakpoint
CREATE INDEX agent_target ON agent_suggestions (company, demand_id, created_at DESC);
