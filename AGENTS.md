# Agent instructions

This repo holds Relate graph stores built from SQLite databases. Answer questions about tables, columns, keys and rows by **querying the graph**, not by reading files.

- Use the `chinook-legacy-graph` MCP server from `.mcp.json`. Call `get_schema` first, then `read_cypher`. The server is read-only.
- Without MCP, use the CLI: `relate --database stores/chinook-legacy.rl --read-only --mode envelope "<cypher>"`.
- Don't answer from `docs/chinook-legacy-report.md` or the `.sqlite` files. The graph is the source of truth.

## Graph model

- Schema layer: `(:SqlTable)-[:HAS_COLUMN]->(:SqlColumn)`. Column links are `REFERENCES` (declared), `INFERRED_REFERENCES` (inferred, with `confidence`, `reason` and `orphans`) and `CANDIDATE_REFERENCES` (weak, for review).
- Data layer: one node per row, labelled by table (`:Track`, `:Invoice`). Relationship types come from the key, for example `(:InvoiceLine)-[:TRACK]->(:Track)` and `(:Playlist)-[:PLAYLIST_TRACK]->(:Track)`.

## Example: which tables depend on Track?

```cypher
MATCH (src:SqlColumn)-[r:REFERENCES|INFERRED_REFERENCES]->(dst:SqlColumn {table: 'Track'})
RETURN src.table, src.name, type(r), r.confidence, r.reason
```
