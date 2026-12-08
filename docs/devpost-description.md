# Devpost description (draft)

**Tagline:** Turn any SQLite database into a Relate graph, including the foreign keys it never declared.

## Inspiration

Every database team inherits a schema nobody documented. Columns like `cust_no` and `trk_id` are foreign keys in practice, but nothing declares them. You can't migrate, report on, or hand that database to an agent until you know what connects to what. Relate's own SQLite migration guide is a careful manual recipe. We wanted one command.

## What it does

`sql-to-graph` reads a SQLite file and builds a single Relate graph with two connected layers:

- **Schema:** tables, columns and keys, including the foreign keys it *infers* from column names and value containment. Each inferred key is a relationship carrying its evidence: confidence, name score, the share of values found in the target key, and orphan rows. Weak candidates are kept separately for a person to review.
- **Data:** one node per row and one relationship per key value. Join tables collapse into a single relationship.

What connects to what: `Invoice -[:CUSTOMER]-> Customer`, `InvoiceLine -[:INVOICE]-> Invoice`, `InvoiceLine -[:TRACK]-> Track -[:ALBUM]-> Album -[:ARTIST]-> Artist`, and `Playlist -[:PLAYLIST_TRACK]-> Track`. In the schema layer, `SqlColumn -[:INFERRED_REFERENCES]-> SqlColumn` links each column to the key it points at.

Agents can ask the graph how to join two tables. Relate finds the shortest path over declared and inferred keys and returns SQL with the legacy column names, so it runs on a database that never declared those keys.

We measured it. We took the Chinook database, removed every declared foreign key, and renamed five columns the way legacy systems do. It recovered **9 of 11** keys with **0 false positives**. The two misses are listed for review, with the reason.

## How we built it

- Python standard library to read the SQLite catalog, plus Relate's embedded engine through the `relate-db` package. It runs on Windows, macOS and Linux.
- Constraints are created before loading, and every write is a `MERGE` on keys, so re-runs are idempotent.
- The store is a single `.rl` file, committed in the repo, so judges can open it without running anything.
- A read-only MCP server (`relate serve --mcp stdio --read-only`) lets coding agents query the graph safely.

## Challenges

Small integer columns fit almost any key. A column with the values 1, 2 and 6 is "contained" in nine different tables. We cap the confidence of value-only matches, scale it by the number of distinct values checked, and break ties toward the smallest key that holds every value.

## What's next

Postgres as a second source, views as nodes linked to the tables they read, and a Relate extension wrapper so macOS and Linux users can run `relate run sql-to-graph`.

## Built with

relate, cypher, python, sqlite
