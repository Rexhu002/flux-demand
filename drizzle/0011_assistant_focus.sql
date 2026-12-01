CREATE TABLE assistant_focus (
  company_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  principal TEXT NOT NULL,
  focus_date TEXT NOT NULL,
  PRIMARY KEY (company_id,item_id,principal)
);
