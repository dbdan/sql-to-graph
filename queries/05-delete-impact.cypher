// Before deleting customer 5: which rows depend on it, at each hop?
// In SQL this is one query per foreign key chain; here it is one pattern,
// and it follows inferred keys the database never enforced.
MATCH (c:Customer {CustomerId: 5})
MATCH p = (c)<-[*1..3]-(dep)
WITH labels(dep)[0] AS table, length(p) AS hops, [r IN relationships(p) | type(r)] AS via, count(DISTINCT dep) AS rows
RETURN table, hops, via, rows
ORDER BY hops, table;
