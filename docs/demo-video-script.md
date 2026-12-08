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
| 1 | 0:00 to 0:12 | Browser, step 1 "The inherited database": eleven tables with nothing connecting them. | "This database has eleven tables and no declared foreign keys. I ran one command, and it rebuilt nine of the eleven relationships in a Relate graph without a wrong guess." |
| 2 | 0:12 to 0:28 | Terminal: `sql-to-graph data/chinook-legacy.sqlite --out :memory: --infer --answer-key data/chinook-legacy.answer-key.json`. Let the accept and review lines scroll, and stop on the `score:` line. | "It reads the catalog and loads the rows into an embedded Relate graph. Then it works out the keys from the column names and the values. Checked against the original schema, it got nine of eleven right and none wrong." |
| 3 | 0:28 to 0:48 | Browser, step 3 "Infer the undeclared keys". Let the keys draw in, then click `trk_id` to open its evidence. Then go to step 4 "Check it against the answer key". | "This page is Relate compiled to WebAssembly, so these are live queries in the browser. Click a key and you can see why it was inferred. The two it missed only have three distinct values each, so it puts them on a review list rather than guessing." |
| 4 | 0:48 to 1:06 | Terminal: `sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite`. Hold on the SQL with `cust_no` and `trk_id`, then the "2240 rows" line. | "Here I'm asking how to join Customer to Genre. Relate finds the shortest path through four inferred keys, and the tool writes the SQL with the old column names. It runs, and it returns the same 2,240 rows as the original schema." |
| 5 | 1:06 to 1:36 | Claude Code. Paste: **Using the chinook-legacy-graph MCP server, which tables depend on Track? Show the Cypher you ran.** Hold on "Called chinook-legacy-graph", the Cypher, and the table with `trk_id` at 0.80 and `PlaylistTrack.TrackId` at 1.00. | "An agent can use the same graph. Claude Code talks to it through Relate's read-only MCP server, and there's no database server to set up. It finds the two tables that depend on Track, and it tells me neither key was declared. The confidence and the reason it shows are stored in the graph." |
| 6 | 1:36 to 1:46 | Browser tab 2: the README diagram "One Relate file, three ways in". | "So it's one graph file, and you can open it from the command line, an agent or the browser. That's sql-to-graph." |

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
