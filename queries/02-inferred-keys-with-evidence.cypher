// Every inferred key, with the evidence behind it.
MATCH (a:SqlColumn)-[r:INFERRED_REFERENCES]->(b:SqlColumn)
RETURN a.table + '.' + a.name AS column, b.table + '.' + b.name AS references,
       r.confidence AS confidence, r.name_score AS name_score, r.containment AS containment,
       r.distinct_checked AS distinct_values, r.orphans AS orphan_rows, r.reason AS reason
ORDER BY confidence DESC, column;
