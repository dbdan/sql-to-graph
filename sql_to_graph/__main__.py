"""Command line: python -m sql_to_graph SOURCE.sqlite --out STORE.rl [--infer]"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

from .catalog import read_catalog
from .infer import infer_foreign_keys
from .load import load
from .report import write_report


class RelateSink:
    """Writes through the embedded engine from the relate-db Python package."""

    def __init__(self, path: str):
        import relate

        self.db = relate.Database(path)
        self.statements = 0

    def write(self, cypher: str, params: dict | None = None) -> None:
        self.db.execute(cypher, params or {})
        self.statements += 1

    def close(self) -> None:
        self.db.close()


def score(accepted, answer_key_path: str) -> dict:
    with open(answer_key_path) as f:
        truth = {tuple(k) for k in json.load(f)["foreign_keys"]}
    found = {fk.key for fk in accepted}
    return {
        "expected": len(truth),
        "recovered": len(truth & found),
        "missed": sorted(truth - found),
        "false_positives": sorted(found - truth),
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="sql-to-graph", description=__doc__)
    p.add_argument("source", help="SQLite database file")
    p.add_argument("--out", required=True, help="Relate store: a .rl file, a directory, or :memory:")
    p.add_argument("--infer", action="store_true", help="infer undeclared foreign keys")
    p.add_argument("--min-confidence", type=float, default=0.8, help="accept inferred keys at or above this (default 0.8)")
    p.add_argument("--schema-only", action="store_true", help="write the schema layer only")
    p.add_argument("--report", help="write a Markdown report of inferred keys to this file")
    p.add_argument("--answer-key", help="JSON of known foreign keys, to score the inference")
    a = p.parse_args(argv)

    if not os.path.exists(a.source):
        print(f"no such file: {a.source}", file=sys.stderr)
        return 2
    t0 = time.time()
    cat = read_catalog(a.source)
    accepted = list(cat.foreign_keys)
    candidates = []
    if a.infer:
        for fk in infer_foreign_keys(cat):
            (accepted if fk.confidence >= a.min_confidence else candidates).append(fk)

    print(f"{a.source}: {len(cat.tables)} tables, {sum(t.row_count for t in cat.tables.values())} rows, "
          f"{len(cat.foreign_keys)} declared foreign keys")
    if a.infer:
        print(f"inferred: {len(accepted) - len(cat.foreign_keys)} accepted (confidence >= {a.min_confidence}), "
              f"{len(candidates)} left for review")
        for fk in sorted(accepted + candidates, key=lambda f: -f.confidence):
            if fk.declared:
                continue
            mark = "accept" if fk.confidence >= a.min_confidence else "review"
            print(f"  [{mark}] {fk.table}.{fk.column} -> {fk.ref_table}.{fk.ref_column}  "
                  f"confidence {fk.confidence:.2f}  ({fk.reason})")

    sink = RelateSink(a.out)
    try:
        stats = load(cat, sink, accepted, candidates, schema_only=a.schema_only)
    finally:
        sink.close()
    if a.report:
        write_report(a.report, cat, accepted, candidates, a.min_confidence, a.out)
        print(f"report: {a.report}")
    stats["statements"] = sink.statements
    stats["seconds"] = round(time.time() - t0, 2)
    if a.answer_key:
        stats["score"] = score(accepted, a.answer_key)
        s = stats["score"]
        print(f"score: recovered {s['recovered']} of {s['expected']} known keys, "
              f"{len(s['false_positives'])} false positives")
    print(json.dumps(stats, indent=2, default=list))
    return 0


if __name__ == "__main__":
    sys.exit(main())
