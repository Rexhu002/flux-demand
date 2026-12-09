-- Revisit previously unsupported segments for already enabled companies.
INSERT OR IGNORE INTO experiment_seed(company,demand)
SELECT s.company,r.record_id FROM experiment_sources s JOIN workspace_records r
  ON s.company='default' AND r.collection='demands'
WHERE coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private'
  AND (json_array_length(r.payload,'$.experimentArms')>2 OR EXISTS(
    SELECT 1 FROM json_each(r.payload,'$.segmentHistory') h WHERE json_array_length(h.value,'$.experimentArms')>2));
--> statement-breakpoint
INSERT OR IGNORE INTO experiment_seed(company,demand)
SELECT s.company,r.record_id FROM experiment_sources s JOIN company_records r
  ON s.company=r.company_id AND r.collection='demands'
WHERE coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private'
  AND (json_array_length(r.payload,'$.experimentArms')>2 OR EXISTS(
    SELECT 1 FROM json_each(r.payload,'$.segmentHistory') h WHERE json_array_length(h.value,'$.experimentArms')>2));
