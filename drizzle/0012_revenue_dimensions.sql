UPDATE workspace_records
SET record_id=json_array(json_extract(payload,'$.date'),json_extract(payload,'$.scene'),
  coalesce(json_extract(payload,'$.adType1'),''),coalesce(json_extract(payload,'$.workstreamId'),''))
WHERE collection='revenue' AND (coalesce(json_extract(payload,'$.adType1'),'')<>'' OR coalesce(json_extract(payload,'$.workstreamId'),'')<>'');
--> statement-breakpoint
CREATE INDEX workspace_records_revenue_partition ON workspace_records
  (json_extract(payload,'$.date'),json_extract(payload,'$.scene')) WHERE collection='revenue';
--> statement-breakpoint
CREATE TRIGGER workspace_records_revenue_grain BEFORE INSERT ON workspace_records
WHEN NEW.collection='revenue' AND EXISTS (
  SELECT 1 FROM workspace_records old WHERE old.collection='revenue' AND old.record_id<>NEW.record_id
    AND json_extract(old.payload,'$.date')=json_extract(NEW.payload,'$.date')
    AND json_extract(old.payload,'$.scene')=json_extract(NEW.payload,'$.scene')
    AND (coalesce(json_extract(old.payload,'$.adType1'),'')='' OR coalesce(json_extract(NEW.payload,'$.adType1'),'')=''
         OR json_extract(old.payload,'$.adType1')=json_extract(NEW.payload,'$.adType1'))
    AND (coalesce(json_extract(old.payload,'$.workstreamId'),'')='' OR coalesce(json_extract(NEW.payload,'$.workstreamId'),'')=''
         OR json_extract(old.payload,'$.workstreamId')=json_extract(NEW.payload,'$.workstreamId'))
)
BEGIN
  SELECT RAISE(ABORT,'revenue scope overlap');
END;
--> statement-breakpoint
UPDATE company_records
SET record_id=json_array(json_extract(payload,'$.date'),json_extract(payload,'$.scene'),
  coalesce(json_extract(payload,'$.adType1'),''),coalesce(json_extract(payload,'$.workstreamId'),''))
WHERE collection='revenue' AND (coalesce(json_extract(payload,'$.adType1'),'')<>'' OR coalesce(json_extract(payload,'$.workstreamId'),'')<>'');
--> statement-breakpoint
CREATE INDEX company_records_revenue_partition ON company_records
  (company_id,json_extract(payload,'$.date'),json_extract(payload,'$.scene')) WHERE collection='revenue';
--> statement-breakpoint
CREATE TRIGGER company_records_revenue_grain BEFORE INSERT ON company_records
WHEN NEW.collection='revenue' AND EXISTS (
  SELECT 1 FROM company_records old WHERE old.collection='revenue' AND old.company_id=NEW.company_id AND old.record_id<>NEW.record_id
    AND json_extract(old.payload,'$.date')=json_extract(NEW.payload,'$.date')
    AND json_extract(old.payload,'$.scene')=json_extract(NEW.payload,'$.scene')
    AND (coalesce(json_extract(old.payload,'$.adType1'),'')='' OR coalesce(json_extract(NEW.payload,'$.adType1'),'')=''
         OR json_extract(old.payload,'$.adType1')=json_extract(NEW.payload,'$.adType1'))
    AND (coalesce(json_extract(old.payload,'$.workstreamId'),'')='' OR coalesce(json_extract(NEW.payload,'$.workstreamId'),'')=''
         OR json_extract(old.payload,'$.workstreamId')=json_extract(NEW.payload,'$.workstreamId'))
)
BEGIN
  SELECT RAISE(ABORT,'revenue scope overlap');
END;
