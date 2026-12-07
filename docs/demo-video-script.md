# Demo video script (about 1 minute 50 seconds)

Record a terminal screen share with a voice-over. Use a large font: 18pt or more. Run `./demo.sh` (or `demo.ps1`) once before recording, so the stores exist and the first run's output isn't on screen.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:15 | `data/chinook-legacy.sqlite` open in any SQLite viewer, or `sqlite3 data/chinook-legacy.sqlite .schema Invoice`. No FOREIGN KEY lines, and a column called `cust_no`. | "You inherit a database. Eleven tables, fifteen thousand rows, and nothing says how the tables connect." |
| 0:15 to 0:35 | `sql-to-graph data/chinook-legacy.sqlite --out stores/chinook-legacy.rl --infer --answer-key data/chinook-legacy.answer-key.json --report docs/chinook-legacy-report.md` and the accept and review lines it prints. | "One command. It reads the catalog, loads every row into an embedded Relate graph, and looks for the foreign keys nobody declared." |
| 0:35 to 1:00 | The `score:` line, then `python -m sql_to_graph.query stores/chinook-legacy.rl queries/02-inferred-keys-with-evidence.cypher`. | "Against the original schema it recovered 9 of 11 keys, with no false positives. Every inferred link is stored in the graph with its evidence: the name match, the share of values found, and the orphan rows." |
| 1:00 to 1:10 | `queries/03-needs-review.cypher`. | "The two it missed hold three distinct values each. Values alone can't settle that, so it hands them to a person instead of guessing." |
| 1:10 to 1:30 | `queries/04-customer-genres.cypher`, with the SQL comment at the top of the file visible. | "A question that takes five joins in SQL is one path here. It gives the same answer as the original database, even though these keys were never declared." |
| 1:30 to 1:45 | `queries/05-delete-impact.cypher`, then `docs/chinook-legacy-report.md` in a Markdown preview. | "Before you delete a customer, it shows which rows depend on it. And the report is ready to paste into a migration ticket, with the constraints to add." |
| 1:45 to 1:55 | The GitHub repo page, then `stores/` in the file list. | "The graph is one Relate file, committed in the repo. Clone it, open it, query it." |

Optional, if time allows: replace the 1:30 shot with Claude Code using the read-only MCP server from `.mcp.json` to answer "which tables depend on Track?".
