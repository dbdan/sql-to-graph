// How the tables connect: one row per table-to-table link, declared or inferred.
MATCH (a:SqlTable)-[:HAS_COLUMN]->(ca:SqlColumn)-[r:REFERENCES|INFERRED_REFERENCES]->(cb:SqlColumn)<-[:HAS_COLUMN]-(b:SqlTable)
RETURN a.name AS from_table, ca.name AS via_column, b.name AS to_table,
       r.graph_rel_type AS graph_relationship,
       CASE type(r) WHEN 'REFERENCES' THEN 'declared' ELSE 'inferred' END AS source,
       a.row_count AS from_rows
ORDER BY from_table, via_column;
