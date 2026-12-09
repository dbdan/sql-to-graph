# Devpost description (draft)

**Tagline:** Turn a SQLite database into a Relate graph, including the foreign keys it never declared.

**Demo video:** https://youtu.be/UqAT2uB8NZg

**Live demo:** https://dbdan.github.io/sql-to-graph/

**Code:** https://github.com/dbdan/sql-to-graph

## Inspiration

Plenty of inherited databases come with no documentation and no declared foreign keys. Columns like `cust_no` and `trk_id` are keys in practice, but you only find that out by reading the data. Until you've worked out what connects to what, you can't safely migrate the database or point an agent at it. Relate's own SQLite migration guide walks you through doing this by hand, and I wanted it to be one command.

## What it does

`sql-to-graph` reads a SQLite file and builds a Relate graph in two layers.

The schema layer has the tables, columns and keys, including foreign keys it infers from column names and from how many of a column's values show up in another table's key. An inferred key is stored as a relationship with its scores on it (confidence, name score, the share of values matched, and orphan rows), so you can see why it's there. Weaker matches go on a separate review list instead.

The data layer has a node per row and a relationship per key value, and join tables turn into a single relationship. So you get `(:Invoice)-[:CUSTOMER]->(:Customer)`, `(:InvoiceLine)-[:TRACK]->(:Track)-[:ALBUM]->(:Album)-[:ARTIST]->(:Artist)`, and `(:Playlist)-[:PLAYLIST_TRACK]->(:Track)`.

Once the keys are in the graph, an agent can ask how to join two tables. Relate finds the shortest path over the declared and inferred keys, and the tool writes SQL using the legacy column names, so it runs against the original database even though those keys were never declared.

To test it, I took the Chinook sample database, removed all of its declared foreign keys, and renamed five columns the way older systems tend to. It recovered 9 of the 11 keys with no false positives. The two it missed are on the review list along with the reason.

## How I built it

The importer uses Python's standard library to read the SQLite catalog, and Relate's embedded engine through the `relate-db` package, so it runs on Windows, macOS and Linux. It creates constraints before loading anything and writes with `MERGE` on keys, which means you can run it twice and nothing changes.

The store is a single `.rl` file committed to the repo, so you can open it with the Relate CLI without running the importer. There's also a read-only MCP server config (`relate serve --mcp stdio --read-only`) for coding agents, and a browser demo that runs the same graph in Relate's WebAssembly build.

## Challenges

Small integer columns fit almost any key. A column holding 1, 2 and 6 is "contained" in nine different tables' keys. I capped the confidence of matches that rely on values alone, scaled it by how many distinct values were checked, and broke ties toward the smallest key that holds all the values. That's why the two misses ended up as low-confidence review items instead of wrong guesses.

## What's next

Postgres as a second source, views as nodes linked to the tables they read, and a Relate extension wrapper so macOS and Linux users can run `relate run sql-to-graph`.

## Built with

relate, cypher, python, sqlite
