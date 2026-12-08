// How do I join Customer to Genre in the legacy database?
// The shortest path over table-level keys, declared or inferred. Each hop names the
// columns to join on, under their legacy names, so an agent can write SQL that runs.
// `python -m sql_to_graph.joinpath STORE Customer Genre` turns this into SQL.
MATCH (a:SqlTable {name: 'Customer'}), (b:SqlTable {name: 'Genre'})
MATCH p = shortestPath((a)-[:JOINS_TO*..8]-(b))
UNWIND relationships(p) AS r
RETURN startNode(r).name + '.' + r.from_column AS from_column,
       endNode(r).name + '.' + r.to_column AS to_column,
       CASE WHEN r.declared THEN 'declared' ELSE 'inferred' END AS key,
       r.confidence AS confidence;
