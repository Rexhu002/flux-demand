-- Independent, immutable receipts. A submission never edits a demand or triggers a data fetch.
CREATE TABLE project_analysis (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  connector TEXT NOT NULL,
  generation TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  event_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  demand TEXT NOT NULL,
  segment INTEGER NOT NULL,
  receipt TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload TEXT CHECK(payload IS NULL OR json_valid(payload)),
  superseded INTEGER NOT NULL DEFAULT 0,
  UNIQUE(company,connector,event_key)
);
--> statement-breakpoint
CREATE INDEX project_analysis_recent ON project_analysis(company,demand,superseded,generated_at DESC,seq DESC);
--> statement-breakpoint
CREATE INDEX project_analysis_source ON project_analysis(company,connector,received_at DESC);
--> statement-breakpoint
CREATE TRIGGER revoke_project_analysis AFTER UPDATE ON agent_connectors
WHEN NEW.generation<>OLD.generation OR NEW.enabled=0
BEGIN
  UPDATE project_analysis SET superseded=1
  WHERE company=OLD.company AND connector=OLD.connector AND superseded=0;
END;
--> statement-breakpoint
CREATE TRIGGER hide_insert_project_analysis AFTER INSERT ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  UPDATE project_analysis SET superseded=1,payload=NULL
  WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT) AND payload IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER hide_update_project_analysis AFTER UPDATE ON demand_visibility
WHEN NEW.is_private=1
BEGIN
  UPDATE project_analysis SET superseded=1,payload=NULL
  WHERE company=NEW.company_id AND demand=CAST(NEW.demand_id AS TEXT) AND payload IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER detach_default_project_analysis AFTER DELETE ON workspace_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_analysis SET superseded=1,payload=NULL WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
-- Even A -> B -> A cannot revive an old run. Unrelated notes and title edits keep it visible.
CREATE TRIGGER supersede_default_project_analysis AFTER UPDATE OF payload ON workspace_records
WHEN OLD.collection='demands'
  AND EXISTS(SELECT 1 FROM project_analysis WHERE company='default' AND demand=OLD.record_id AND superseded=0)
  AND (coalesce(json_extract(NEW.payload,'$.visibility'),'')='private'
    OR coalesce(json_extract(NEW.payload,'$.archived'),0)
    OR json_extract(NEW.payload,'$.state') IS NOT json_extract(OLD.payload,'$.state')
    OR coalesce(json_array_length(OLD.payload,'$.segmentHistory'),0)<>coalesce(json_array_length(NEW.payload,'$.segmentHistory'),0)
    OR json_extract(OLD.payload,'$.experimentId','$.analysisMetric','$.primaryMetric','$.unit','$.sidStart','$.launchDate','$.expStart','$.expEnd','$.expStartMode','$.priorSwitchDays','$.experimentArms','$.placements','$.trackingPlacements','$.mergeTrackingPlacements','$.didWindows')
       IS NOT json_extract(NEW.payload,'$.experimentId','$.analysisMetric','$.primaryMetric','$.unit','$.sidStart','$.launchDate','$.expStart','$.expEnd','$.expStartMode','$.priorSwitchDays','$.experimentArms','$.placements','$.trackingPlacements','$.mergeTrackingPlacements','$.didWindows'))
BEGIN
  UPDATE project_analysis SET superseded=1 WHERE company='default' AND demand=OLD.record_id AND superseded=0;
END;
--> statement-breakpoint
CREATE TRIGGER detach_company_project_analysis AFTER DELETE ON company_records
WHEN OLD.collection='demands'
BEGIN
  UPDATE project_analysis SET superseded=1,payload=NULL WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
--> statement-breakpoint
-- Even A -> B -> A cannot revive an old run. Unrelated notes and title edits keep it visible.
CREATE TRIGGER supersede_company_project_analysis AFTER UPDATE OF payload ON company_records
WHEN OLD.collection='demands'
  AND EXISTS(SELECT 1 FROM project_analysis WHERE company=OLD.company_id AND demand=OLD.record_id AND superseded=0)
  AND (coalesce(json_extract(NEW.payload,'$.visibility'),'')='private'
    OR coalesce(json_extract(NEW.payload,'$.archived'),0)
    OR json_extract(NEW.payload,'$.state') IS NOT json_extract(OLD.payload,'$.state')
    OR coalesce(json_array_length(OLD.payload,'$.segmentHistory'),0)<>coalesce(json_array_length(NEW.payload,'$.segmentHistory'),0)
    OR json_extract(OLD.payload,'$.experimentId','$.analysisMetric','$.primaryMetric','$.unit','$.sidStart','$.launchDate','$.expStart','$.expEnd','$.expStartMode','$.priorSwitchDays','$.experimentArms','$.placements','$.trackingPlacements','$.mergeTrackingPlacements','$.didWindows')
       IS NOT json_extract(NEW.payload,'$.experimentId','$.analysisMetric','$.primaryMetric','$.unit','$.sidStart','$.launchDate','$.expStart','$.expEnd','$.expStartMode','$.priorSwitchDays','$.experimentArms','$.placements','$.trackingPlacements','$.mergeTrackingPlacements','$.didWindows'))
BEGIN
  UPDATE project_analysis SET superseded=1 WHERE company=OLD.company_id AND demand=OLD.record_id AND superseded=0;
END;
