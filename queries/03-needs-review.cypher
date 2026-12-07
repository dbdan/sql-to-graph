// What a person should look at before trusting the graph:
// low-confidence candidates, and any link whose values point at missing rows.
MATCH (a:SqlColumn)-[r:CANDIDATE_REFERENCES|INFERRED_REFERENCES|REFERENCES]->(b:SqlColumn)
WHERE type(r) = 'CANDIDATE_REFERENCES' OR r.orphans > 0
RETURN a.table + '.' + a.name AS column, b.table + '.' + b.name AS best_guess,
       type(r) AS status, r.confidence AS confidence, r.orphans AS orphan_rows, r.reason AS reason
ORDER BY confidence DESC;
