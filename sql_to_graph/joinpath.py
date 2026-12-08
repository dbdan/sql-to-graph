"""Find how to join two tables, using the key graph, and write the SQL.

    python -m sql_to_graph.joinpath stores/chinook-legacy.rl Customer Genre
    python -m sql_to_graph.joinpath stores/chinook-legacy.rl Customer Genre --check data/chinook-legacy.sqlite

The search runs in Relate over (:SqlTable)-[:JOINS_TO]->(:SqlTable), which holds
declared and inferred keys alike. Among the shortest paths it picks the one whose
weakest link has the highest confidence. The SQL uses the source database's own
column names, so it runs as written, even where the keys were never declared.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys

import relate

PATHS = """
MATCH (a:SqlTable {name: $from}), (b:SqlTable {name: $to})
MATCH p = allShortestPaths((a)-[:JOINS_TO*..8]-(b))
RETURN [n IN nodes(p) | n.name] AS tables,
       [r IN relationships(p) | {
          from_table: startNode(r).name, from_column: r.from_column,
          to_table: endNode(r).name, to_column: r.to_column,
          declared: r.declared, confidence: r.confidence}] AS hops
LIMIT 50
"""


def qi(ident: str) -> str:
    return '"' + ident.replace('"', '""') + '"'


def find_paths(store: str, src: str, dst: str) -> list[dict]:
    db = relate.Database(store, read_only=True)
    try:
        rows = db.execute(PATHS, {"from": src, "to": dst}).data
    finally:
        db.close()
    paths = []
    for r in rows:
        hops = r["hops"]
        weakest = min((h["confidence"] for h in hops), default=1.0)
        paths.append({"tables": r["tables"], "hops": hops, "weakest": weakest,
                      "inferred_hops": sum(1 for h in hops if not h["declared"])})
    # Strongest weakest link first, then fewer inferred hops.
    paths.sort(key=lambda p: (-p["weakest"], p["inferred_hops"], p["tables"]))
    return paths


def review_hints(store: str, tables: list[str]) -> list[str]:
    """Candidate keys touching these tables, or the table list when a name is unknown."""
    db = relate.Database(store, read_only=True)
    try:
        known = {r["n"] for r in db.execute("MATCH (t:SqlTable) RETURN t.name AS n").data}
        missing = [t for t in tables if t not in known]
        if missing:
            return [f"unknown table {', '.join(missing)}; tables are {', '.join(sorted(known))}"]
        rows = db.execute(
            "MATCH (a:SqlColumn)-[r:CANDIDATE_REFERENCES]->(b:SqlColumn) "
            "WHERE a.table IN $t OR b.table IN $t "
            "RETURN a.table + '.' + a.name AS col, b.table + '.' + b.name AS ref, r.confidence AS c "
            "ORDER BY c DESC", {"t": tables}).data
    finally:
        db.close()
    return [f"{r['col']} -> {r['ref']} (candidate, confidence {r['c']:.2f}; see queries/03-needs-review.cypher)" for r in rows]


def to_sql(path: dict) -> str:
    tables = path["tables"]
    alias = {}
    for t in tables:
        if t not in alias:
            alias[t] = f"t{len(alias)}"
    lines = [f"SELECT *", f"FROM {qi(tables[0])} AS {alias[tables[0]]}"]
    seen = {tables[0]}
    for h, nxt in zip(path["hops"], tables[1:]):
        if nxt in seen:  # a self-join or a revisit needs its own alias
            alias[nxt] = f"t{len(alias)}_{len(seen)}"
        seen.add(nxt)
        a_from, a_to = alias[h["from_table"]], alias[h["to_table"]]
        tag = "declared" if h["declared"] else f"inferred, confidence {h['confidence']:.2f}"
        lines.append(f"  -- {h['from_table']}.{h['from_column']} -> {h['to_table']}.{h['to_column']}: {tag}")
        lines.append(f"JOIN {qi(nxt)} AS {alias[nxt]} ON {a_from}.{qi(h['from_column'])} = {a_to}.{qi(h['to_column'])}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="sql-to-graph-joinpath", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("store")
    p.add_argument("from_table")
    p.add_argument("to_table")
    p.add_argument("--check", metavar="SQLITE", help="run the SQL against this SQLite file and print the row count")
    p.add_argument("--json", action="store_true", help="print the result as JSON, for agents")
    a = p.parse_args(argv)

    if a.from_table == a.to_table:
        p.error("from_table and to_table must differ")
    paths = find_paths(a.store, a.from_table, a.to_table)
    if not paths:
        msg = f"no join path between {a.from_table} and {a.to_table} in {a.store}"
        hints = review_hints(a.store, [a.from_table, a.to_table])
        if hints:
            msg += ". Unconfirmed links that may connect them: " + "; ".join(hints)
        print(json.dumps({"error": msg}) if a.json else msg, file=sys.stdout if a.json else sys.stderr)
        return 1
    best = paths[0]
    sql = to_sql(best)
    result = {"tables": best["tables"], "hops": best["hops"], "weakest_confidence": best["weakest"],
              "inferred_hops": best["inferred_hops"], "alternatives": len(paths) - 1, "sql": sql}
    if a.check:
        con = sqlite3.connect(f"file:{a.check}?mode=ro", uri=True)
        try:
            result["check"] = {"database": a.check,
                               "rows": con.execute(f"SELECT count(*) FROM (\n{sql}\n)").fetchone()[0]}
        finally:
            con.close()
    if a.json:
        print(json.dumps(result, indent=2))
        return 0
    print(" -> ".join(best["tables"]))
    print(f"{len(best['hops'])} joins, {best['inferred_hops']} on inferred keys, weakest link {best['weakest']:.2f}"
          + (f", {result['alternatives']} other path(s) of the same length" if result["alternatives"] else ""))
    print()
    print(sql + ";")
    if a.check:
        print(f"\nchecked on {a.check}: {result['check']['rows']} rows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
