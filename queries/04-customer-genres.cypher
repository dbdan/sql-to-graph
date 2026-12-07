// Which genres does each country's spending go to?
// Four joins across five tables in SQL:
//   SELECT c.Country, g.Name, sum(il.UnitPrice * il.Quantity)
//   FROM Customer c JOIN Invoice i ON i.CustomerId = c.CustomerId
//   JOIN InvoiceLine il ON il.InvoiceId = i.InvoiceId JOIN Track t ON t.TrackId = il.TrackId
//   JOIN Genre g ON g.GenreId = t.GenreId GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10;
// One path here, and it works the same on the legacy copy where the keys were never declared.
MATCH (c:Customer)<-[:CUSTOMER]-(:Invoice)<-[:INVOICE]-(il:InvoiceLine)-[:TRACK]->(:Track)-[:GENRE]->(g:Genre)
RETURN c.Country AS country, g.Name AS genre, round(sum(il.UnitPrice * il.Quantity), 2) AS spent
ORDER BY spent DESC
LIMIT 10;
