DROP TRIGGER experiment_seed_workspace_records;
--> statement-breakpoint
CREATE TRIGGER experiment_seed_workspace_records AFTER INSERT ON workspace_records
WHEN NEW.collection='demands'
 AND EXISTS(SELECT 1 FROM experiment_sources WHERE company='default')
 AND NOT EXISTS(SELECT 1 FROM experiment_seed WHERE company='default' AND demand=NEW.record_id)
BEGIN
 INSERT INTO experiment_seed(company,demand) VALUES('default',NEW.record_id);
END;
--> statement-breakpoint
DROP TRIGGER experiment_recheck_workspace_records;
--> statement-breakpoint
CREATE TRIGGER experiment_recheck_workspace_records AFTER UPDATE OF payload ON workspace_records
WHEN NEW.collection='demands'
 AND EXISTS(SELECT 1 FROM experiment_sources WHERE company='default')
 AND NOT EXISTS(SELECT 1 FROM experiment_seed WHERE company='default' AND demand=NEW.record_id)
BEGIN
 INSERT INTO experiment_seed(company,demand) VALUES('default',NEW.record_id);
END;
--> statement-breakpoint
DROP TRIGGER experiment_seed_company_records;
--> statement-breakpoint
CREATE TRIGGER experiment_seed_company_records AFTER INSERT ON company_records
WHEN NEW.collection='demands'
 AND EXISTS(SELECT 1 FROM experiment_sources WHERE company=NEW.company_id)
 AND NOT EXISTS(SELECT 1 FROM experiment_seed WHERE company=NEW.company_id AND demand=NEW.record_id)
BEGIN
 INSERT INTO experiment_seed(company,demand) VALUES(NEW.company_id,NEW.record_id);
END;
--> statement-breakpoint
DROP TRIGGER experiment_recheck_company_records;
--> statement-breakpoint
CREATE TRIGGER experiment_recheck_company_records AFTER UPDATE OF payload ON company_records
WHEN NEW.collection='demands'
 AND EXISTS(SELECT 1 FROM experiment_sources WHERE company=NEW.company_id)
 AND NOT EXISTS(SELECT 1 FROM experiment_seed WHERE company=NEW.company_id AND demand=NEW.record_id)
BEGIN
 INSERT INTO experiment_seed(company,demand) VALUES(NEW.company_id,NEW.record_id);
END;
