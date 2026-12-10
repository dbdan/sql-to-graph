# sql-to-graph

Point this at a SQLite file and you get a Relate graph of its schema and its rows. I built it for the foreign keys a schema never declared. It infers those from column names and values.

**[Watch the 2-minute demo video](https://youtu.be/jizo17p_Dhs)** or [try the live demo in your browser](https://dbdan.github.io/sql-to-graph/).

Want more detail? [Longer walkthrough video (4 minutes)](https://youtu.be/UqAT2uB8NZg).

I tested it on a copy of Chinook with all the keys stripped out. It recovers 9 of 11 keys with 0 false positives, scored against [an answer key in this repo](#result-on-a-database-with-its-keys-removed). Each inferred key keeps the numbers behind it in the graph (a confidence score, the share of values that matched, the orphan count), so you or an agent can check why a link is there.

Because the keys live in the graph, an agent can ask it how to join two tables. Ask for Customer to Genre and Relate finds the path through the undeclared keys, and you get [SQL that runs on the old database](#ask-how-to-join-two-tables). The store is a single file in this repo, and you can open it from the command line, from an agent over MCP, or in a [browser tab](https://dbdan.github.io/sql-to-graph/).

## Use case

If you've inherited a database, you've probably seen this. The tables hold years of data, but the schema doesn't say how they connect. `cust_no` and `trk_id` are foreign keys in practice and nothing declares them. You need to know what connects to what before you migrate that database, and certainly before you let an agent write queries against it.

That's who this is for: developers and DBAs who've been handed a legacy database, and the coding agents they point at it.

`sql-to-graph` reads the SQLite file and builds a graph in two layers. The schema layer has tables, columns and keys, including the declared foreign keys and the ones it infers. The data layer has a node for each row and a relationship for each key value, and join tables turn into a single relationship. With the keys in the graph, "what depends on this customer?" is a short pattern instead of a chain of joins you have to work out first.

### Result on a database with its keys removed

`data/make_legacy.py` takes the [Chinook](https://github.com/lerocha/chinook-database) sample database, drops every declared foreign key, and renames five columns the way older systems tend to name them (`CustomerId` becomes `cust_no`, `TrackId` becomes `trk_id`). The original schema is the answer key.

| | |
| --- | --- |
| Known foreign keys | 11 |
| Recovered by inference | 9 |
| False positives | 0 |
| Left for a person to review | 3 candidates, including the 2 missed keys |

It misses `Customer.SupportRepId` and `Employee.ReportsTo`. Each holds only 3 distinct values, and neither name points at `Employee`. Small sets of integers fit almost any key, so I'd rather the tool not guess. It files them under `CANDIDATE_REFERENCES` with a low score and the reason. For `ReportsTo` its best guess happens to be right.

## How it uses Relate

- **Mode:** single file (`.rl`).
- **Why this mode:** an imported database becomes a file you can copy, attach to a ticket, commit, or hand to an agent read-only. The importer writes once and everything after that only reads, so Relate's one-writer rule never gets in the way. It also means you can inspect the store without running the importer.
- **What the graph models:**

```
(:SqlDatabase)-[:HAS_TABLE]->(:SqlTable)-[:HAS_COLUMN]->(:SqlColumn)
(:SqlColumn)-[:REFERENCES]->(:SqlColumn)             declared in the schema
(:SqlColumn)-[:INFERRED_REFERENCES]->(:SqlColumn)    inferred, confidence >= 0.8, with its scores
(:SqlColumn)-[:CANDIDATE_REFERENCES]->(:SqlColumn)   inferred, below the threshold, for review
(:SqlTable)-[:JOINS_TO]->(:SqlTable)                 one per usable key, with the columns to join on

(:Invoice)-[:CUSTOMER]->(:Customer)                  one node per row, labelled by table
(:Track)-[:ALBUM]->(:Album)-[:ARTIST]->(:Artist)     one relationship per key value
(:Playlist)-[:PLAYLIST_TRACK]->(:Track)              join tables collapse into a relationship
```

The parts of Relate it leans on:

- the embedded engine, through the `relate-db` Python package
- uniqueness and node key constraints, created before any data goes in
- `MERGE` on keys, so a second run changes nothing
- `allShortestPaths` over `JOINS_TO` for the join-path finder
- read-only opens, and a read-only MCP server (`.mcp.json`) for agents
- the WebAssembly build, which runs the same graph in the [browser demo](https://dbdan.github.io/sql-to-graph/)

The same `.rl` file is what you open in all three places:

![sql-to-graph turns the legacy SQLite file into one Relate file, stores/chinook-legacy.rl, which opens from the command line, from a coding agent over MCP, and in a browser tab through WebAssembly](docs/img/one-file-three-ways.svg)

## Setup and run

You need Python 3.9 or later. It runs on Windows, macOS and Linux, since `relate-db` ships wheels for all three.

```bash
git clone https://github.com/dbdan/sql-to-graph
cd sql-to-graph
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -e ".[test]"             # installs relate-db 1.5.0
```

### Run the demo

This rebuilds both stores and runs the six showcase queries. It takes about 5 seconds.

```bash
./demo.sh                            # Windows: powershell -ExecutionPolicy Bypass -File demo.ps1
```

### Run it on your own database

```bash
sql-to-graph path/to/your.sqlite --out your.rl --infer
python -m sql_to_graph.query your.rl queries/02-inferred-keys-with-evidence.cypher
```

| Flag | Meaning |
| --- | --- |
| `--infer` | Infer undeclared foreign keys |
| `--min-confidence 0.8` | Accept inferred keys at or above this score. Lower scores go to `CANDIDATE_REFERENCES` |
| `--schema-only` | Write the schema layer only |
| `--answer-key FILE` | Score the inference against known keys |
| `--report FILE` | Write a Markdown report of the inferred keys, with suggested constraints, for a migration ticket |

### Open the committed store with the Relate CLI

You don't need anything from this repo for this, just [Relate itself](https://relatedb.ai/docs/get-started/install):

```bash
relate --database stores/chinook-legacy.rl --read-only \
  "MATCH (a:SqlColumn)-[r:INFERRED_REFERENCES]->(b:SqlColumn) RETURN a.table, a.name, b.table, r.confidence, r.reason"
```

### Ask an agent

With the Relate CLI on your `PATH`, open the repo in Claude Code or another MCP client. `.mcp.json` starts `relate serve --mcp stdio --database stores/chinook-legacy.rl --read-only`, which gives the agent `read_cypher` and `get_schema` and refuses writes. Claude Code asks you to approve the project's server the first time, and `/mcp` shows whether it's connected. `AGENTS.md` tells the agent to query the graph instead of reading the report files.

### See it in your browser

The [visual demo](https://dbdan.github.io/sql-to-graph/) walks through the whole thing in seven steps. It starts with eleven unconnected tables, draws the inferred keys in one at a time (click one to see its scores), and ends with a Cypher box where you can ask your own questions.

It's Relate compiled to WebAssembly, running in your tab. The page loads an export of `stores/chinook-legacy.rl` into an in-memory store, and the numbers you see come from live Cypher queries, with no server behind it. To run it from a clone:

```bash
python -m http.server --directory docs 8000     # then open http://localhost:8000
```

If you rebuild the store or change a query, refresh the page's data with `python -m sql_to_graph.export_web stores/chinook-legacy.rl docs/demo/graph.json`. A test fails if they drift apart.

### Tests

`pytest` checks that inference on the legacy copy recovers at least 9 known keys with no false positives, that the join path gives the same rows as the original schema, and that the browser data matches the store.

## Where the data lives

| Path | What |
| --- | --- |
| `stores/chinook.rl` | Chinook with its declared keys: 6,892 row nodes and 24,529 row relationships, plus the schema layer |
| `stores/chinook-legacy.rl` | The legacy copy, with the inferred keys and their scores |
| `data/chinook.sqlite` | Source database ([Chinook](https://github.com/lerocha/chinook-database), MIT, see `data/CHINOOK-LICENSE.md`) |
| `data/chinook-legacy.sqlite` | Generated by `data/make_legacy.py` |
| `data/chinook-legacy.answer-key.json` | The 11 real foreign keys, under their legacy names |
| `docs/chinook-legacy-report.md` | The Markdown report from the legacy import |

Relate 1.5.0 wrote the stores. Store formats only migrate forward, so open them with 1.5.0 or later.

## Ask how to join two tables

If an agent is writing SQL against a legacy database, it has to know which columns to join on. In the legacy copy that isn't written down anywhere in the database, because `cust_no` and `trk_id` are keys only in practice. The `JOINS_TO` edges in the graph hold those columns, so you can ask:

```bash
sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite
```

```
Customer -> Invoice -> InvoiceLine -> Track -> Genre
4 joins, 4 on inferred keys, weakest link 0.80

SELECT *
FROM "Customer" AS t0
  -- Invoice.cust_no -> Customer.CustomerId: inferred, confidence 0.90
JOIN "Invoice" AS t1 ON t1."cust_no" = t0."CustomerId"
  -- InvoiceLine.inv_no -> Invoice.InvoiceId: inferred, confidence 0.90
JOIN "InvoiceLine" AS t2 ON t2."inv_no" = t1."InvoiceId"
  -- InvoiceLine.trk_id -> Track.TrackId: inferred, confidence 0.80
JOIN "Track" AS t3 ON t2."trk_id" = t3."TrackId"
  -- Track.GenreId -> Genre.GenreId: inferred, confidence 1.00
JOIN "Genre" AS t4 ON t3."GenreId" = t4."GenreId";

checked on data/chinook-legacy.sqlite: 2240 rows
```

Relate does the search with `allShortestPaths` over `(:SqlTable)-[:JOINS_TO]->(:SqlTable)`, where declared and inferred keys sit side by side. When there's more than one shortest path, it takes the one whose weakest link has the highest confidence. The tool then writes the SQL with the legacy column names, so it runs as written. `--check` runs it against the SQLite file, and a test makes sure it returns the same 2,240 rows as the original schema.

It won't join on a guess. On the legacy copy there's no path from `Customer` to `Employee`, because `SupportRepId` only made it to the review list. The command says that and points you at the candidate. Agents can call it with `--json`, or run `queries/06-join-path.cypher` over MCP.

## The showcase queries

| File | Question |
| --- | --- |
| `queries/01-schema-map.cypher` | How do the tables connect, and was each link declared or inferred? |
| `queries/02-inferred-keys-with-evidence.cypher` | Which keys were inferred, and why? |
| `queries/03-needs-review.cypher` | What should a person check before trusting the graph? |
| `queries/04-customer-genres.cypher` | Which genres does each country spend on? In SQL that's four joins across five tables. Here it's a path, and it gives the same answer on the legacy copy. |
| `queries/05-delete-impact.cypher` | Before deleting a customer, which rows depend on it, at each hop? |
| `queries/06-join-path.cypher` | How do I join Customer to Genre? |

Run any of them with `python -m sql_to_graph.query STORE FILE`.

## How inference works

A column is a candidate reference to another column when the types are compatible and the target is a primary key or unique column. Each candidate gets two scores.

The name score is 1.0 when the column names the target table (`AlbumId`, `album_ref`), 0.8 for a prefix abbreviation (`cust_no`), 0.7 when the column ends with the table name, and 0.6 when its letters spell out part of the table name (`trk_id`). Containment is the share of the column's distinct values that exist in the target key, which one SQL query measures. Rows whose value has no match count as orphans.

When the name points at the target, confidence is `containment × (0.5 + 0.5 × name score)`. Without a name signal it's capped at 0.6 and scaled down when only a few distinct values were checked. Ties go to the closest name, then to the smallest key that holds all the values. A table's own surrogate key never counts as a reference unless its name points at another table.

## Limitations

- SQLite only for now.
- Relate holds the whole graph in memory, which is fine up to a few million rows.
- BLOB columns are left out.
- Dates stay as the text SQLite stores.
- Re-running adds and updates, but doesn't remove rows deleted from the source. Import into a new store for a clean copy.

## Disclosures

**AI tools.** I built this with significant help from Claude Code (Anthropic), using Claude Fable 5.2 and Claude Opus 5.5. Claude wrote much of the Python, the browser demo, the tests and these docs under my direction, and the commits it worked on carry a `Co-Authored-By` line. I chose the problem and the approach, and I reviewed and tested what went in. The inference itself is plain Python and SQL. It doesn't call a model.

**No API keys needed.** Nothing in this repo calls an LLM or any paid service, so the install, the demo script, the tests and the browser demo all run without a key. The one optional step that involves a model is [Ask an agent](#ask-an-agent). That uses your own MCP client, such as Claude Code signed in to your own Anthropic account, and any model that client offers will do. There's nowhere in this project to enter a key.

**Prior work.** I started this project on December 7, 2026, inside the contest period, and it reuses no earlier code of mine. The third-party pieces are:

- [Relate](https://relatedb.ai/) 1.5.0: the `relate-db` Python package, the Relate CLI for the MCP server, and the `@relate/relate-wasm` build copied unchanged into `docs/demo/vendor/relate/` (Apache-2.0, license and notice in that folder)
- the [Chinook](https://github.com/lerocha/chinook-database) sample database by Luis Rocha (MIT, see `data/CHINOOK-LICENSE.md`)
- `pytest` for the tests, and Python's standard library for everything else

## License

Apache-2.0. The Chinook database is MIT licensed by Luis Rocha.
