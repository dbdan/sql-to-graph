# Demo video script (about 1 minute 55 seconds)

Record a screen share with a voice-over. Use a large font: 18pt or more. Before recording, run `./demo.sh` (or `demo.ps1`) once so the stores exist, then `git checkout -- stores docs data` to put the committed files back. Open Claude Code in the repo folder ahead of time and check `/mcp` shows `chinook-legacy-graph` as connected.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:12 | `sqlite3 data/chinook-legacy.sqlite ".schema Invoice"`, or any SQLite viewer. No FOREIGN KEY lines, and a column called `cust_no`. | "You inherit a database. Eleven tables, fifteen thousand rows, and nothing says how the tables connect." |
| 0:12 to 0:30 | `sql-to-graph data/chinook-legacy.sqlite --out stores/chinook-legacy.rl --infer --answer-key data/chinook-legacy.answer-key.json --report docs/chinook-legacy-report.md` and the accept and review lines it prints. | "One command. It reads the catalog, loads every row into an embedded Relate graph, and looks for the foreign keys nobody declared." |
| 0:30 to 0:50 | The `score:` line, then `python -m sql_to_graph.query stores/chinook-legacy.rl queries/02-inferred-keys-with-evidence.cypher`. | "Against the original schema it recovered 9 of 11 keys, with no false positives. Every inferred link is stored in the graph with its evidence: the name match, the share of values found, and the orphan rows." |
| 0:50 to 1:00 | `queries/03-needs-review.cypher`. | "The two it missed hold three distinct values each. Values alone can't settle that, so it hands them to a person instead of guessing." |
| 1:00 to 1:15 | `sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite`. Hold on the SQL with `cust_no` and `trk_id`, then the "2240 rows" line. | "Now the useful part. Ask how to join Customer to Genre. Relate finds the path through four keys nobody declared, and writes SQL with the legacy column names. It runs, and returns the same rows as the original schema." |
| 1:15 to 1:45 | Claude Code in the repo. Type: **Using the chinook-legacy-graph MCP server, which tables depend on Track? Show the Cypher you ran.** Hold on "Called chinook-legacy-graph 3 times", the Cypher, and the table with `trk_id` at 0.80 and `PlaylistTrack.TrackId` at 1.00. | "And an agent gets the same graph. Claude Code queries it over Relate's read-only MCP server, with no database server to run. It finds both tables that depend on Track, and tells me neither key was ever declared. The confidence and the reason come straight from the graph." |
| 1:45 to 1:55 | The GitHub repo page, then `stores/` in the file list. | "The graph is one Relate file, committed in the repo. Clone it, open it, query it." |

The Cypher Claude Code ran in the test on Dec 7, for reference:

```cypher
MATCH (src:SqlColumn)-[r:INFERRED_REFERENCES]->(dst:SqlColumn {table: 'Track'})
RETURN src.table AS dependent_table, src.name AS column, dst.name AS references,
       r.confidence AS confidence, r.containment AS containment, r.orphans AS orphans,
       r.declared AS declared, r.reason AS reason
ORDER BY dependent_table
```

Cut if over time: the 0:50 review shot. Fold its line into the 0:30 shot.
