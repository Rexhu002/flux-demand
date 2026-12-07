CREATE TABLE IF NOT EXISTS hive_board_datasets (
  company_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY(company_id,id),
  UNIQUE(company_id,name)
);
