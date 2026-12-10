INSERT OR IGNORE INTO experiment_seed(company,demand)
SELECT DISTINCT e.company,e.demand FROM experiment_runs e
JOIN workspace_records r ON e.company='default' AND r.collection='demands' AND r.record_id=e.demand
WHERE json_extract(r.payload,'$.archived')=1 OR json_extract(r.payload,'$.state')='已结束'
UNION
SELECT DISTINCT e.company,e.demand FROM experiment_runs e
JOIN company_records r ON r.company_id=e.company AND r.collection='demands' AND r.record_id=e.demand
WHERE json_extract(r.payload,'$.archived')=1 OR json_extract(r.payload,'$.state')='已结束';
