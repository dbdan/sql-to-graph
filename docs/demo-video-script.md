# Demo video script (about 1 minute 46 seconds)

Record at 1920x1080, with a terminal font of 20pt or more and the browser zoomed to 125%. There are six shots, and the voice-over line is under each one. The script runs at about 2.5 words a second and leaves 14 seconds of margin under the 2-minute limit.

## Before you record

1. In the repo folder, run `git pull`, then `pip install -e .`.
2. **Terminal:** clear the screen. Keep the commands from shots 2 and 4 ready to paste. Shot 2 writes to `:memory:`, so it never touches the committed store, which Claude Code's MCP server holds open.
3. **Browser tab 1:** https://dbdan.github.io/sql-to-graph/ open on step 1.
4. **Browser tab 2:** https://github.com/dbdan/sql-to-graph, scrolled to the "One Relate file, three ways in" diagram.
5. **Claude Code:** open in the repo folder. Check that `/mcp` shows `chinook-legacy-graph` as connected, then clear the screen. Paste the prompt in shot 5 instead of typing it, and speed up the wait for the answer when you edit.

## Shots

| # | Time | On screen | Say |
| --- | --- | --- | --- |
| 1 | 0:00 to 0:12 | Browser, step 1 "The inherited database": eleven tables with nothing connecting them. | "This database has eleven tables and not one declared foreign key. One command rebuilt nine of its eleven relationships in a Relate graph, with zero wrong guesses." |
| 2 | 0:12 to 0:28 | Terminal: `sql-to-graph data/chinook-legacy.sqlite --out :memory: --infer --answer-key data/chinook-legacy.answer-key.json`. Let the accept and review lines scroll, and stop on the `score:` line. | "It reads the catalog, loads every row into an embedded Relate graph, and infers the keys nobody declared. Against the original schema: nine of eleven, no false positives." |
| 3 | 0:28 to 0:48 | Browser, step 3 "Infer the undeclared keys". Let the keys draw in, then click `trk_id` to open its evidence. Then go to step 4 "Check it against the answer key". | "This page is Relate compiled to WebAssembly, running live queries in the tab. Each inferred key carries its evidence: name match, share of values found, orphan rows. The two it missed have only three distinct values, so it flags them for review instead of guessing." |
| 4 | 0:48 to 1:06 | Terminal: `sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite`. Hold on the SQL with `cust_no` and `trk_id`, then the "2240 rows" line. | "Ask how to join Customer to Genre. Relate finds the shortest path through four inferred keys, and the tool writes SQL with the legacy column names. It runs: 2,240 rows, the same as the original schema." |
| 5 | 1:06 to 1:36 | Claude Code. Paste: **Using the chinook-legacy-graph MCP server, which tables depend on Track? Show the Cypher you ran.** Hold on "Called chinook-legacy-graph", the Cypher, and the table with `trk_id` at 0.80 and `PlaylistTrack.TrackId` at 1.00. | "And an agent gets the same graph. Claude Code queries it over Relate's read-only MCP server, with no database server to run. It finds both tables that depend on Track, and tells me neither key was ever declared. The confidence and the reason come straight from the graph." |
| 6 | 1:36 to 1:46 | Browser tab 2: the README diagram "One Relate file, three ways in". | "One graph, three ways in: command line, agent, browser. sql-to-graph: the relationships your database never declared." |

## If you run long

Shorten shot 5's line to its first two sentences.

## For reference: the Cypher from the MCP test on Dec 7

```cypher
MATCH (src:SqlColumn)-[r:INFERRED_REFERENCES]->(dst:SqlColumn {table: 'Track'})
RETURN src.table AS dependent_table, src.name AS column, dst.name AS references,
       r.confidence AS confidence, r.containment AS containment, r.orphans AS orphans,
       r.declared AS declared, r.reason AS reason
ORDER BY dependent_table
```
