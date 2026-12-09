# Demo video script (about 1 minute 54 seconds)

Record at 1920x1080, with a terminal font of 20pt or more and the browser zoomed to 125%. There are eight short shots, and the line to say is under each one. Talk the way you would to a friend at your desk. Smile on the first line. The lines add up to about 235 words, which is about 95 seconds of talking, so there is room to breathe between shots and still finish under the 2-minute limit.

## Before you record

1. In the repo folder, run `git pull`, then `pip install -e .`.
2. **Terminal:** clear the screen. Keep the commands from shots 3 and 5 ready to paste. Shot 3 writes to `:memory:`, so it never touches the committed store, which Claude Code's MCP server holds open.
3. **Browser:** https://dbdan.github.io/sql-to-graph/ open on step 0. Press Ctrl+F5 once so you have the newest page.
4. **Claude Code:** open in the repo folder. Check that `/mcp` shows `chinook-legacy-graph` as connected, then clear the screen. Paste the prompt in shot 6 instead of typing it, and speed up the wait for the answer when you edit.

## Shots

| # | Time | On screen | Say |
| --- | --- | --- | --- |
| 1 | 0:00 to 0:10 | Browser, step 0 "Connect to Relate": the Relate logo and the six ways in. | "Hi, I'm Dan. This is Relate. It's a fast embedded graph database. No server. Just one file inside your app or your agent." |
| 2 | 0:10 to 0:24 | Click Next to step 1 "The inherited database", then Next to step 2 "Read the catalog" and let the key-like columns highlight. | "Here's my problem. A music store database with eleven tables and zero declared keys. So where is the data and what is the real id? Names like cust_no are only a hint." |
| 3 | 0:24 to 0:38 | Terminal: `sql-to-graph data/chinook-legacy.sqlite --out :memory: --infer --answer-key data/chinook-legacy.answer-key.json`. Let the accept and review lines scroll, and stop on the `score:` line. | "So I ran one command. It loads every row into a Relate graph. Then it checks the values themselves and works out which columns are really keys." |
| 4 | 0:38 to 0:56 | Browser, step 3 "Infer the undeclared keys". Click `trk_id` to open its evidence. Then Next to step 4 "Check it against the answer key" and hold on the three tiles. | "Did it work? I kept the answer key so we can check. It found nine of the eleven real keys and got none wrong. Two were just too fuzzy to accept, so it flags them for review. That's a feature, not a bug." |
| 5 | 0:56 to 1:16 | Terminal. First paste the join anyone would guess: `python -c "import sqlite3; sqlite3.connect('data/chinook-legacy.sqlite').execute('SELECT * FROM Customer c JOIN Invoice i ON i.CustomerId = c.CustomerId')"` and hold on the last line, `no such column: i.CustomerId`. Then run `sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite`. Hold on the SQL with `cust_no` and `trk_id`, then the "2240 rows" line. | "Now the fun part. Here's the join anyone would guess. No such column! So let's ask the graph how to get from Customer to Genre. It finds the path and writes the SQL with the real column names. It runs. 2,240 rows." |
| 6 | 1:16 to 1:34 | Claude Code. Paste: **Using the chinook-legacy-graph MCP server, which tables depend on Track? Show the Cypher you ran.** Hold on "Called chinook-legacy-graph", the Cypher, and the table with `trk_id` at 0.80 and `PlaylistTrack.TrackId` at 1.00. | "An agent can do the same thing. Claude Code asks the graph over MCP which tables depend on Track. It gets two answers and a confidence score on each. No guessing." |
| 7 | 1:34 to 1:46 | Browser, step 7 "Ask the graph yourself". Click "Which genres does each country spend on?" and let the graph animate. Then click "What depends on customer 5?". | "You can try it too. Six questions run live in your browser. Click one and watch the query light up the graph." |
| 8 | 1:46 to 1:54 | Browser, step 8 "What to take away". Hold on the headline. | "Give your agents the map your schema forgot. That's sql-to-graph. Thanks for watching!" |

## If you run long

Drop the `trk_id` click in shot 4 and the second question in shot 7. If you still need time, cut "Hi, I'm Dan." from shot 1.

## Why shot 5 has a before and an after

The failed guess shows the problem in two seconds. The legacy database renamed `CustomerId` to `cust_no` on Invoice, so the obvious join does not run. The graph already knows the real column, so the second command works first time. This is the clearest picture in the video of what an agent gains from the graph.

## For reference: the Cypher from the MCP test on Dec 7

```cypher
MATCH (src:SqlColumn)-[r:INFERRED_REFERENCES]->(dst:SqlColumn {table: 'Track'})
RETURN src.table AS dependent_table, src.name AS column, dst.name AS references,
       r.confidence AS confidence, r.containment AS containment, r.orphans AS orphans,
       r.declared AS declared, r.reason AS reason
ORDER BY dependent_table
```
