CREATE TABLE experiment_sources(company TEXT PRIMARY KEY, source TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE experiment_seed(company TEXT NOT NULL,demand TEXT NOT NULL,PRIMARY KEY(company,demand));
--> statement-breakpoint
CREATE TABLE experiment_runs(
 company TEXT NOT NULL,demand TEXT NOT NULL,segment INTEGER NOT NULL,
 source TEXT NOT NULL,config TEXT NOT NULL,version TEXT NOT NULL UNIQUE,closed TEXT NOT NULL,
 due INTEGER NOT NULL DEFAULT 0, request TEXT,lease INTEGER NOT NULL DEFAULT 0,
 cursor TEXT, last_attempt INTEGER, success INTEGER, error TEXT, failures INTEGER NOT NULL DEFAULT 0,
 aggregation TEXT,watermark TEXT,PRIMARY KEY(company,demand,segment)
);
--> statement-breakpoint
CREATE INDEX experiment_due ON experiment_runs(due,lease);
--> statement-breakpoint
CREATE TABLE experiment_days(version TEXT NOT NULL,day TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(version,day));
--> statement-breakpoint
CREATE TRIGGER experiment_replace AFTER UPDATE OF version ON experiment_runs WHEN NEW.version<>OLD.version BEGIN
 DELETE FROM experiment_days WHERE version=OLD.version;
END;
--> statement-breakpoint
CREATE TRIGGER experiment_remove AFTER DELETE ON experiment_runs BEGIN
 DELETE FROM experiment_days WHERE version=OLD.version;
END;
--> statement-breakpoint
CREATE TRIGGER experiment_seed_workspace_records AFTER INSERT ON workspace_records
WHEN NEW.collection='demands' AND EXISTS(SELECT 1 FROM experiment_sources WHERE company='default')
BEGIN
 INSERT OR IGNORE INTO experiment_seed VALUES('default',NEW.record_id);
END;
--> statement-breakpoint
CREATE TRIGGER experiment_seed_company_records AFTER INSERT ON company_records
WHEN NEW.collection='demands' AND EXISTS(SELECT 1 FROM experiment_sources WHERE company=NEW.company_id)
BEGIN
 INSERT OR IGNORE INTO experiment_seed VALUES(NEW.company_id,NEW.record_id);
END;
--> statement-breakpoint
CREATE TRIGGER experiment_recheck_workspace_records AFTER UPDATE OF payload ON workspace_records
WHEN NEW.collection='demands' AND EXISTS(SELECT 1 FROM experiment_sources WHERE company='default')
BEGIN
 INSERT OR IGNORE INTO experiment_seed VALUES('default',NEW.record_id);
END;
--> statement-breakpoint
CREATE TRIGGER experiment_delete_workspace_records AFTER DELETE ON workspace_records WHEN OLD.collection='demands'
BEGIN
 DELETE FROM experiment_runs WHERE company='default' AND demand=OLD.record_id;
 DELETE FROM experiment_seed WHERE company='default' AND demand=OLD.record_id;
END;
--> statement-breakpoint
CREATE TRIGGER experiment_recheck_company_records AFTER UPDATE OF payload ON company_records
WHEN NEW.collection='demands' AND EXISTS(SELECT 1 FROM experiment_sources WHERE company=NEW.company_id)
BEGIN
 INSERT OR IGNORE INTO experiment_seed VALUES(NEW.company_id,NEW.record_id);
END;
--> statement-breakpoint
CREATE TRIGGER experiment_delete_company_records AFTER DELETE ON company_records WHEN OLD.collection='demands'
BEGIN
 DELETE FROM experiment_runs WHERE company=OLD.company_id AND demand=OLD.record_id;
 DELETE FROM experiment_seed WHERE company=OLD.company_id AND demand=OLD.record_id;
END;
