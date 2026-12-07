"""Run a Cypher file against a store, read-only, and print a table.

    python -m sql_to_graph.query stores/chinook-legacy.rl queries/02-inferred-keys-with-evidence.cypher
"""
import sys

import relate


def main(store: str, path: str) -> int:
    text = open(path, encoding="utf-8").read()
    cypher = "\n".join(l for l in text.splitlines() if not l.strip().startswith("//")).strip().rstrip(";")
    db = relate.Database(store, read_only=True)
    try:
        res = db.execute(cypher)
    finally:
        db.close()
    cols = res.columns
    rows = [[("" if r[c] is None else str(r[c])) for c in cols] for r in res.data]
    widths = [min(60, max([len(c)] + [len(x[i]) for x in rows])) for i, c in enumerate(cols)]
    fmt = lambda vals: "  ".join(v[:w].ljust(w) for v, w in zip(vals, widths))
    print(fmt(cols))
    print("  ".join("-" * w for w in widths))
    for r in rows:
        print(fmt(r))
    print(f"({len(rows)} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
