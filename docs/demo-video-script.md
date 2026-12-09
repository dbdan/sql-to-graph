# Demo video script (about 1 minute 45 seconds)

Record at 1920x1080, with a terminal font of 20pt or more and the browser zoomed to 125%. There are eight short shots, and the line to say is under each one. Talk the way you would to a friend at your desk. The lines add up to about 205 words, which is about 82 seconds of talking. That leaves room to breathe between shots and 15 seconds of slack under the 2-minute limit.

## Before you record

1. In the repo folder, run `git pull`, then `pip install -e .`.
2. **Terminal:** clear the screen. Keep the command from shot 3 ready to paste. It writes to `:memory:`, so it never touches the committed store, which Claude Code's MCP server holds open.
3. **Browser:** https://dbdan.github.io/sql-to-graph/ open on step 0. Press Ctrl+F5 once so you have the newest page.
4. **Claude Code:** open in the repo folder. Check that `/mcp` shows `chinook-legacy-graph` as connected, then clear the screen. Paste the prompts in shots 5 and 6 instead of typing them, and speed up the waits when you edit.
5. **Do one practice run of shots 5 and 6 first.** An agent does not answer the same way every time. See "If Claude does something else" below.

## Shots

| # | Time | On screen | Say |
| --- | --- | --- | --- |
| 1 | 0:00 to 0:10 | Browser, step 0 "Connect to Relate": the Relate logo and the six ways in. | "Your agent can't join tables your schema never connected. Let's fix that with Relate. It's a fast embedded graph database. No server. Just one file." |
| 2 | 0:10 to 0:22 | Click Next to step 1 "The inherited database", then Next to step 2 "Read the catalog" and let the key-like columns highlight. | "Here's a music store database. Eleven tables and zero declared keys. So where is the data and what is the real id? Names like cust_no are only a hint." |
| 3 | 0:22 to 0:34 | Terminal: `sql-to-graph data/chinook-legacy.sqlite --out :memory: --infer --answer-key data/chinook-legacy.answer-key.json`. Let the accept and review lines scroll, and stop on the `score:` line. | "So I ran one command. It loads every row into a Relate graph. Then it checks the values themselves and works out which columns are really keys." |
| 4 | 0:34 to 0:50 | Browser, step 4 "Check it against the answer key". Hold on the three tiles. | "Did it work? I kept the answer key. It found nine of the eleven real keys and got none wrong. Two were too fuzzy to accept so it flags them for review. That's a feature, not a bug." |
| 5 | 0:50 to 1:06 | Claude Code. Paste: **Don't use the MCP server and don't read any files. From memory, write one SQLite query that joins Customer to Invoice in the Chinook database and counts invoices per customer. Run it on data/chinook-legacy.sqlite and show me exactly what comes back. Don't fix it.** Hold on the SQL with `CustomerId`, then on `no such column`. | "First let's ask an agent with no graph. Claude writes the join anyone would guess. No such column!" |
| 6 | 1:06 to 1:26 | Claude Code, same session. Paste: **Now follow AGENTS.md. Find the join path from Customer to Genre, run that SQL on data/chinook-legacy.sqlite and tell me how many rows come back.** Hold on the path, the SQL with `cust_no` and `trk_id`, then "2240 rows". | "Now give it the graph. Claude asks Relate for the path from Customer to Genre. It gets the real column names and a confidence score on every hop. The SQL runs. 2,240 rows. No guessing." |
| 7 | 1:26 to 1:37 | Browser, step 7 "Ask the graph yourself". Click "Which genres does each country spend on?" and let the graph animate. | "You can try it too. Six questions run live in your browser. Click one and watch the query light up the graph." |
| 8 | 1:37 to 1:45 | Browser, step 8 "What to take away". Hold on the headline. | "Give your agents the map your schema forgot. That's sql-to-graph. Thanks for watching!" |

## Why shots 5 and 6 are a before and an after

This is the picture of what an agent gains. The legacy database renamed `CustomerId` to `cust_no` on Invoice. An agent working from memory writes `Invoice.CustomerId`, which is right for the standard Chinook database and wrong for this one. The same agent with the graph reads the real column from Relate and gets it right first time.

## If Claude does something else

Nothing here is staged, so check it once before you record.

- **Shot 5, Claude peeks at the schema and gets the join right.** Start a new session and paste the prompt again. If it keeps happening, show the same failure yourself in the terminal: `python -c "import sqlite3; sqlite3.connect('data/chinook-legacy.sqlite').execute('SELECT * FROM Customer c JOIN Invoice i ON i.CustomerId = c.CustomerId')"`. The last line reads `no such column: i.CustomerId`. Then say "Here's the join anyone would guess" instead of naming Claude.
- **Shot 5, Claude fixes the query after it fails.** That's fine. Cut the clip right after `no such column`.
- **Shot 6, Claude takes a different route.** Any route is fine as long as the path is Customer, Invoice, InvoiceLine, Track, Genre and the count is 2240. To show it yourself, run `sql-to-graph-joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite`.

## If you run long

Skip step 1 in shot 2 and go straight to step 2. If you still need time, drop "Thanks for watching!" from shot 8.
