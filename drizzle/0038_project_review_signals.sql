-- A coalescing hint, never evidence or authority. The consumer compares both
-- tokens so a late commit cannot be erased by a previous maintenance pass.
CREATE TABLE project_review_signals (
  signal INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_seq INTEGER NOT NULL UNIQUE REFERENCES project_memory(seq) ON DELETE CASCADE,
  generation INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE VIEW project_review_interests AS
  SELECT m.seq memory_seq,m.company,m.demand,m.kind,m.payload->>'$.segment' segment,
    m.payload->>'$.watchSource' source,m.payload->>'$.watchCheck' verification
  FROM project_memory m
  WHERE m.detached=0 AND m.private_to='' AND m.state='open'
    AND ((m.kind IN ('action','hypothesis') AND m.payload->>'$.watchKey' IS NOT NULL)
      OR (m.kind='decision' AND m.payload->>'$.analysisReceipt' IS NOT NULL AND coalesce(m.payload->>'$.watchChanges',1)=1))
    AND coalesce(m.payload->>'$.origin.kind','') NOT IN ('document','agent')
    AND NOT EXISTS(SELECT 1 FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand
      AND n.thread=m.thread AND n.revision>m.revision)
    AND NOT EXISTS(SELECT 1 FROM project_review_events e WHERE e.memory_seq=m.seq);
--> statement-breakpoint
CREATE TRIGGER review_signal_workspace_records AFTER UPDATE OF payload ON workspace_records
WHEN NEW.collection='demands'
  AND EXISTS(SELECT 1 FROM project_memory WHERE company='default' AND demand=CAST(NEW.record_id AS INTEGER) AND detached=0)
  AND NEW.payload->>'$.state'='实验中' AND coalesce(NEW.payload->>'$.visibility','')<>'private'
  AND coalesce(NEW.payload->>'$.archived',0)=0
  AND json_extract(OLD.payload,'$.sidDaily','$.dailyMeasurements','$.metricGroups')
      IS NOT json_extract(NEW.payload,'$.sidDaily','$.dailyMeasurements','$.metricGroups')
BEGIN
  INSERT INTO project_review_signals(memory_seq)
    SELECT memory_seq FROM project_review_interests WHERE company='default' AND demand=CAST(NEW.record_id AS INTEGER)
      AND kind<>'decision' AND (source IS NULL OR source='workspace')
      AND segment=1+coalesce(json_array_length(NEW.payload,'$.segmentHistory'),0)
    ON CONFLICT(memory_seq) DO UPDATE SET generation=generation+1;
END;
--> statement-breakpoint
CREATE TRIGGER review_signal_company_records AFTER UPDATE OF payload ON company_records
WHEN NEW.collection='demands'
  AND EXISTS(SELECT 1 FROM project_memory WHERE company=NEW.company_id AND demand=CAST(NEW.record_id AS INTEGER) AND detached=0)
  AND NEW.payload->>'$.state'='实验中' AND coalesce(NEW.payload->>'$.visibility','')<>'private'
  AND coalesce(NEW.payload->>'$.archived',0)=0
  AND json_extract(OLD.payload,'$.sidDaily','$.dailyMeasurements','$.metricGroups')
      IS NOT json_extract(NEW.payload,'$.sidDaily','$.dailyMeasurements','$.metricGroups')
BEGIN
  INSERT INTO project_review_signals(memory_seq)
    SELECT memory_seq FROM project_review_interests WHERE company=NEW.company_id AND demand=CAST(NEW.record_id AS INTEGER)
      AND kind<>'decision' AND (source IS NULL OR source='workspace')
      AND segment=1+coalesce(json_array_length(NEW.payload,'$.segmentHistory'),0)
    ON CONFLICT(memory_seq) DO UPDATE SET generation=generation+1;
END;
--> statement-breakpoint
CREATE TRIGGER review_signal_experiment_runs AFTER UPDATE OF success ON experiment_runs
WHEN OLD.request IS NOT NULL AND NEW.request IS NULL AND NEW.success IS NOT NULL AND NEW.version=OLD.version
BEGIN
  INSERT INTO project_review_signals(memory_seq)
    SELECT memory_seq FROM project_review_interests WHERE company=NEW.company AND demand=CAST(NEW.demand AS INTEGER)
      AND segment=NEW.segment AND kind<>'decision' AND (source IS NULL OR source<>'workspace')
    ON CONFLICT(memory_seq) DO UPDATE SET generation=generation+1;
END;
--> statement-breakpoint
CREATE TRIGGER review_signal_project_analysis AFTER INSERT ON project_analysis
WHEN NEW.superseded=0 AND NEW.payload IS NOT NULL
BEGIN
  INSERT INTO project_review_signals(memory_seq)
    SELECT memory_seq FROM project_review_interests WHERE company=NEW.company AND demand=CAST(NEW.demand AS INTEGER)
      AND segment=NEW.segment AND (kind='decision' OR verification IS NOT NULL)
    ON CONFLICT(memory_seq) DO UPDATE SET generation=generation+1;
END;
--> statement-breakpoint
CREATE TRIGGER review_signal_retire AFTER UPDATE OF detached ON project_memory
WHEN NEW.detached=1
BEGIN
  DELETE FROM project_review_signals WHERE memory_seq=NEW.seq;
END;
