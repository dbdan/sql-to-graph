# sql-to-graph

Turn a SQLite database into a Relate graph, and recover the relationships its schema never declared.

**What makes it different**

- **It finds the relationships a database never declared**, and stores the evidence for each one in the graph, so people and agents can judge every link. See [How inference works](#how-inference-works).
- **The result is measured.** On a copy of Chinook with every key removed, it recovers 9 of 11 keys with 0 false positives, against an answer key in this repo. See the [result](#result-on-a-database-with-its-keys-removed).
- **The graph tells agents how to join tables.** Ask how to join Customer to Genre, and Relate finds the path through keys nobody declared and writes SQL that runs. See [Ask how to join two tables](#ask-how-to-join-two-tables).
- **One committed file opens three ways:** from the command line, by an agent over MCP, and in a browser tab. See [One file, three ways in](#one-file-three-ways-in).

## Use case

Many teams inherit a database nobody documented. The tables hold years of data, but the schema never says how they connect. Columns like `cust_no` and `trk_id` are foreign keys in practice, yet nothing declares them. Before you migrate that database, report on it, or let an agent query it, you need to know what connects to what.

`sql-to-graph` reads a SQLite file and builds one Relate graph with two layers:

- **The schema layer** holds tables, columns and keys. It includes every foreign key the schema declares, plus the ones it **infers** from column names and values. Each inferred key carries its evidence: a confidence score, how well the name matches, the share of values found in the target key, and the number of orphan rows.
- **The data layer** holds one node per row and one relationship per foreign key value. Join tables become a single relationship.

The relationships that matter are the foreign keys, declared or not, and the row-to-row links they imply. Once those are in the graph, a SQL question that joins five tables becomes one path, and "what depends on this row" becomes one pattern.

**Who it is for:** developers and DBAs who inherit a legacy database, and the coding agents they point at it.

### Result on a database with its keys removed

`data/make_legacy.py` takes the [Chinook](https://github.com/lerocha/chinook-database) sample database, removes every declared foreign key, and renames five columns the way older systems name them (`CustomerId` becomes `cust_no`, `TrackId` becomes `trk_id`, and so on). The original schema is the answer key.

| | |
| --- | --- |
| Known foreign keys | 11 |
| Recovered by inference | **9** |
| False positives | **0** |
| Left for a person to review | 3 candidates, including the 2 missed keys |

The two misses are `Customer.SupportRepId` and `Employee.ReportsTo`. Each holds only 3 distinct values and has no name that points at `Employee`. Small sets of integers fit almost any key, so the tool doesn't guess. It files them under `CANDIDATE_REFERENCES` with low confidence and says why. For `ReportsTo`, its best guess is the right one.

## One file, three ways in

![sql-to-graph turns the legacy SQLite file into one Relate file, stores/chinook-legacy.rl, which opens from the command line, from a coding agent over MCP, and in a browser tab through WebAssembly](docs/img/one-file-three-ways.svg)

| Way in | Command | Details |
| --- | --- | --- |
| Command line | `relate --database stores/chinook-legacy.rl --read-only "MATCH ..."` | [Setup and run](#setup-and-run) |
| Agent over MCP | `relate serve --mcp stdio --database stores/chinook-legacy.rl --read-only`, from `.mcp.json` | [Ask an agent](#setup-and-run), `AGENTS.md` |
| Browser tab | Relate compiled to WebAssembly, nothing to install | [See it in your browser](#see-it-in-your-browser) |

## See it in your browser

**[Open the visual demo](https://dbdan.github.io/sql-to-graph/)**. There is nothing to install.

The page walks through the pipeline in seven steps. Eleven unconnected tables appear first. The inferred keys then draw in one at a time, and you can click any of them to see its evidence. The last step is a Cypher box where you can ask the graph your own questions.

The page runs Relate itself, compiled to WebAssembly. It loads an export of `stores/chinook-legacy.rl` into an in-memory store in your browser tab, and every number on screen comes from a live Cypher query. There is no server and no API key.

To run the page from a clone:

```bash
python -m http.server --directory docs 8000     # then open http://localhost:8000
```

If you rebuild the store or change a query, refresh the page's data with `python -m sql_to_graph.export_web stores/chinook-legacy.rl docs/demo/graph.json`. A test fails if the two drift apart.

## How it uses Relate

- **Mode:** single file (`.rl`).
- **Why this mode:** each imported database becomes one file you can copy, attach to a ticket, commit, or open read-only from an agent. The importer writes once and readers come after, so Relate's one-writer rule never gets in the way. Judges can inspect the store without running the importer.
- **What the graph models:**

```
(:SqlDatabase)-[:HAS_TABLE]->(:SqlTable)-[:HAS_COLUMN]->(:SqlColumn)
(:SqlColumn)-[:REFERENCES]->(:SqlColumn)             declared in the schema
(:SqlColumn)-[:INFERRED_REFERENCES]->(:SqlColumn)    inferred, confidence >= 0.8, with evidence
(:SqlColumn)-[:CANDIDATE_REFERENCES]->(:SqlColumn)   inferred, below the threshold, for review
(:SqlTable)-[:JOINS_TO]->(:SqlTable)                 one per usable key, with the columns to join on

(:Invoice)-[:CUSTOMER]->(:Customer)                  one node per row, labelled by table
(:Track)-[:ALBUM]->(:Album)-[:ARTIST]->(:Artist)     one relationship per key value
(:Playlist)-[:PLAYLIST_TRACK]->(:Track)              join tables collapse into one relationship
```

- **Relate features used:** the embedded engine through the `relate-db` Python package; uniqueness and node key constraints, created before any data is loaded; `MERGE` on keys, so a second run changes nothing; batched `UNWIND` writes; read-only opens for querying; and a read-only MCP server (`.mcp.json`) so a coding agent can query the store; and the WebAssembly build, which runs the same graph in the [browser demo](https://dbdan.github.io/sql-to-graph/).

## Setup and run

Prerequisites: Python 3.9 or later. It runs on Windows, macOS and Linux, because `relate-db` ships wheels for all three.

```bash
git clone https://github.com/dbdan/sql-to-graph
cd sql-to-graph
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -e ".[test]"             # installs relate-db 1.5.0
```

**First result, about 5 seconds:** rebuild both stores and run the six showcase queries.

```bash
./demo.sh                            # Windows: powershell -ExecutionPolicy Bypass -File demo.ps1
```

**On your own database:**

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
| `--report FILE` | Write a Markdown report of inferred keys, with suggested constraints, ready for a migration ticket |

**Inspect the committed store with the Relate CLI**, without running anything from this repo ([install Relate](https://relatedb.ai/docs/get-started/install)):

```bash
relate --database stores/chinook-legacy.rl --read-only \
  "MATCH (a:SqlColumn)-[r:INFERRED_REFERENCES]->(b:SqlColumn) RETURN a.table, a.name, b.table, r.confidence, r.reason"
```

**Ask an agent:** with the Relate CLI on your `PATH`, open the repo in Claude Code or another MCP client. `.mcp.json` starts `relate serve --mcp stdio --database stores/chinook-legacy.rl --read-only`, which exposes `read_cypher` and `get_schema` and refuses writes. Claude Code asks you to approve the project's MCP server the first time you open the folder. Check it with `/mcp`. `AGENTS.md` tells the agent to answer from the graph, not from the files.

**Tests:** `pytest` checks that inference on the legacy copy recovers at least 9 known keys with no false positives.

## The showcase queries

| File | Question |
| --- | --- |
| `queries/01-schema-map.cypher` | How do the tables connect, and was each link declared or inferred? |
| `queries/02-inferred-keys-with-evidence.cypher` | Which keys were inferred, and what is the evidence for each? |
| `queries/03-needs-review.cypher` | What should a person check before trusting the graph? |
| `queries/04-customer-genres.cypher` | Which genres does each country spend on? This takes four joins across five tables in SQL and one path here. It gives the same answer on the legacy copy, where no key was ever declared. |
| `queries/05-delete-impact.cypher` | Before deleting a customer, which rows depend on it, at each hop? |
| `queries/06-join-path.cypher` | How do I join Customer to Genre? The shortest path over declared and inferred keys. |

Run any of them with `python -m sql_to_graph.query STORE FILE`.

## Ask how to join two tables

An agent writing SQL against a legacy database has to know which columns to join on. In the legacy copy that knowledge exists nowhere in the database: `cust_no` and `trk_id` are keys only in practice. The graph knows, so it can answer:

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

- **The graph does the search.** Relate runs `allShortestPaths` over `(:SqlTable)-[:JOINS_TO]->(:SqlTable)`, which holds declared and inferred keys alike. Among the shortest paths it picks the one whose weakest link has the highest confidence.
- **The SQL uses the legacy names**, so it runs as written. `--check` runs it against the SQLite file. A test asserts it returns the same 2,240 rows as the original schema.
- **It won't invent a link.** On the legacy copy, `Customer` to `Employee` has no path, because `SupportRepId` was only a review candidate. The command says so and points at the candidate.
- **Agents** can call it with `--json`, or run `queries/06-join-path.cypher` over MCP.

## How inference works

A column is a candidate reference to a target column when the types are compatible and the target is a primary key or a unique column. Each candidate gets:

- **A name score.** It is 1.0 when the column names the target table (`AlbumId`, `album_ref`). It is 0.8 for a prefix abbreviation (`cust_no`), 0.7 when the column ends with the table name, and 0.6 when the column's letters spell part of the table name (`trk_id`).
- **Containment.** This is the share of the column's distinct values found in the target key, measured with one SQL query. Rows whose value has no match are counted as orphans.

Confidence is `containment × (0.5 + 0.5 × name score)` when the name points at the target. Without a name signal, confidence is capped at 0.6 and scaled by how many distinct values were checked. Ties go to the closest name, then to the smallest key that holds every value. A table's own surrogate key is never treated as a reference unless its name points at another table.

## Where the data lives

| Path | What |
| --- | --- |
| `stores/chinook.rl` | Chinook with its declared keys: 6,892 row nodes and 24,529 row relationships, plus the schema layer |
| `stores/chinook-legacy.rl` | The legacy copy, with keys inferred and the evidence stored on each one |
| `data/chinook.sqlite` | Source database ([Chinook](https://github.com/lerocha/chinook-database), MIT, see `data/CHINOOK-LICENSE.md`) |
| `data/chinook-legacy.sqlite` | Generated by `data/make_legacy.py` |
| `data/chinook-legacy.answer-key.json` | The 11 real foreign keys, under their legacy names |
| `docs/chinook-legacy-report.md` | The Markdown report from the legacy import |

The stores were written by Relate 1.5.0. Store formats only migrate forward, so open them with 1.5.0 or later.

## Limitations

- SQLite only for now.
- The whole graph is held in memory, which is fine for databases up to a few million rows.
- BLOB columns are left out of the graph.
- Dates stay as the text SQLite stores.
- Re-running adds and updates, but it does not remove rows deleted from the source. Import into a new store for a clean copy.

## License

Apache-2.0. The Chinook database is MIT licensed by Luis Rocha.
