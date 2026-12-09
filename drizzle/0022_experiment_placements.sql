ALTER TABLE experiment_runs ADD COLUMN placement_meta TEXT;
--> statement-breakpoint
-- Revisit previously unsupported segments for already enabled companies.
INSERT OR IGNORE INTO experiment_seed(company,demand)
SELECT s.company,r.record_id FROM experiment_sources s JOIN workspace_records r
  ON s.company='default' AND r.collection='demands'
WHERE coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private'
  AND (coalesce(json_array_length(r.payload,'$.trackingPlacements'),json_array_length(r.payload,'$.placements'),0)>1 OR EXISTS(
    SELECT 1 FROM json_each(r.payload,'$.segmentHistory') h WHERE coalesce(json_array_length(h.value,'$.trackingPlacements'),json_array_length(h.value,'$.placements'),0)>1));
--> statement-breakpoint
INSERT OR IGNORE INTO experiment_seed(company,demand)
SELECT s.company,r.record_id FROM experiment_sources s JOIN company_records r
  ON s.company=r.company_id AND r.collection='demands'
WHERE coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private'
  AND (coalesce(json_array_length(r.payload,'$.trackingPlacements'),json_array_length(r.payload,'$.placements'),0)>1 OR EXISTS(
    SELECT 1 FROM json_each(r.payload,'$.segmentHistory') h WHERE coalesce(json_array_length(h.value,'$.trackingPlacements'),json_array_length(h.value,'$.placements'),0)>1));
