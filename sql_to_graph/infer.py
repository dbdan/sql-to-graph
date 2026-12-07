"""Infer undeclared foreign keys from column names and value containment.

Every candidate keeps its evidence, so a person (or an agent) can see why a link
was proposed and decide whether to trust it.
"""
from __future__ import annotations

import re
import sqlite3

from .catalog import Catalog, Column, ForeignKey, q

_SUFFIXES = ("id", "no", "num", "nbr", "ref", "key", "fk", "code")
_PREFIXES = ("fk", "id", "ref")


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def _singular(s: str) -> str:
    if s.endswith("ies") and len(s) > 4:
        return s[:-3] + "y"
    if s.endswith("s") and not s.endswith("ss") and len(s) > 3:
        return s[:-1]
    return s


def column_stem(name: str) -> str:
    """customer_id -> customer, CustomerId -> customer, cust_no -> cust, fk_album -> album."""
    s = _norm(name)
    for p in _PREFIXES:
        if s.startswith(p) and len(s) > len(p) + 2:
            s = s[len(p):]
            break
    for suf in _SUFFIXES:
        if s.endswith(suf) and len(s) > len(suf) + 1:
            s = s[: -len(suf)]
            break
    return s


def _is_subsequence(short: str, long: str) -> bool:
    it = iter(long)
    return all(ch in it for ch in short)


def name_score(col: str, ref_table: str, ref_col: str) -> tuple[float, str]:
    """How strongly the column name points at the target. Returns (score, why)."""
    cn, rn = _norm(col), _norm(ref_col)
    table = _singular(_norm(ref_table))
    stem = column_stem(col)
    if cn == rn and rn not in ("id", "key", "code"):
        return 1.0, f"same name as {ref_table}.{ref_col}"
    if stem == table:
        return 1.0, f"'{col}' names table {ref_table}"
    if len(stem) >= 3 and table.startswith(stem):
        return 0.8, f"'{col}' abbreviates {ref_table} (prefix '{stem}')"
    if len(stem) >= 3 and stem.endswith(table):
        return 0.7, f"'{col}' ends with table name {ref_table}"
    if len(stem) >= 3 and stem[0] == table[0] and _is_subsequence(stem, table):
        return 0.6, f"'{col}' abbreviates {ref_table} (letters of '{table}')"
    return 0.0, "no name signal"


def _compatible(src: Column, dst: Column) -> bool:
    a, b = src.affinity, dst.affinity
    if a == b:
        return True
    return {a, b} <= {"INTEGER", "NUMERIC"}


def _containment(con: sqlite3.Connection, src: Column, dst: Column) -> tuple[float, int, int]:
    """Share of the source's distinct non-null values found in the target, plus orphan rows."""
    distinct, missing_distinct, orphan_rows = con.execute(
        f"""
        SELECT count(DISTINCT s.{q(src.name)}),
               count(DISTINCT CASE WHEN t.{q(dst.name)} IS NULL THEN s.{q(src.name)} END),
               sum(CASE WHEN t.{q(dst.name)} IS NULL THEN 1 ELSE 0 END)
        FROM {q(src.table)} AS s
        LEFT JOIN (SELECT DISTINCT {q(dst.name)} FROM {q(dst.table)}) AS t
               ON s.{q(src.name)} = t.{q(dst.name)}
        WHERE s.{q(src.name)} IS NOT NULL
        """
    ).fetchone()
    if not distinct:
        return 0.0, 0, 0
    return (distinct - missing_distinct) / distinct, distinct, orphan_rows or 0


def infer_foreign_keys(catalog: Catalog, min_containment: float = 0.95) -> list[ForeignKey]:
    """Propose one best target per undeclared column. Low scores are kept for review."""
    declared = {(fk.table, fk.column) for fk in catalog.foreign_keys}
    targets = [
        catalog.tables[t].column(c)
        for t in catalog.tables
        for c in sorted(catalog.tables[t].unique_single_columns())
    ]
    con = sqlite3.connect(f"file:{catalog.path}?mode=ro", uri=True)
    proposals: list[ForeignKey] = []
    try:
        for table in catalog.tables.values():
            sole_pk = table.pk[0].name if len(table.pk) == 1 else None
            for src in table.columns:
                if (table.name, src.name) in declared or src.distinct_count == 0:
                    continue
                if src.affinity not in ("INTEGER", "NUMERIC", "TEXT"):
                    continue
                scored: list[ForeignKey] = []
                for dst in targets:
                    if dst.table == table.name and dst.name == src.name:
                        continue
                    if not _compatible(src, dst):
                        continue
                    ns, why = name_score(src.name, dst.table, dst.name)
                    # A table's own surrogate key overlaps every other 1..N key; only
                    # trust it as a reference when the name says so (1:1 extension tables).
                    if src.name == sole_pk and (ns < 1.0 or column_stem(src.name) == _singular(_norm(table.name))):
                        continue
                    cont, distinct, orphans = _containment(con, src, dst)
                    if cont < min_containment:
                        continue
                    if ns > 0:
                        conf = cont * (0.5 + 0.5 * ns)
                        reason = f"{why}; {cont:.0%} of {distinct} distinct values found"
                    else:
                        # Values alone: small integer columns fit almost any key, so
                        # confidence grows with the number of distinct values checked.
                        conf = cont * 0.6 * min(1.0, distinct / 50)
                        reason = f"values only: {cont:.0%} of {distinct} distinct values found"
                    scored.append(
                        ForeignKey(
                            table.name, src.name, dst.table, dst.name,
                            declared=False, confidence=round(conf, 3), name_score=ns,
                            containment=round(cont, 4), distinct_checked=distinct,
                            orphans=orphans, reason=reason,
                        )
                    )
                if not scored:
                    continue
                # Ties go to the closest name, then to the smallest key that holds every
                # value: full containment in a small key is the less likely accident.
                stem = column_stem(src.name)
                scored.sort(key=lambda f: (
                    -f.confidence, -f.name_score,
                    abs(len(_singular(_norm(f.ref_table))) - len(stem)) if f.name_score else 0,
                    catalog.tables[f.ref_table].row_count,
                ))
                best = scored[0]
                if best.name_score == 0:
                    best.reason += (f"; smallest key holding every value is {best.ref_table}.{best.ref_column}"
                                    f" ({catalog.tables[best.ref_table].row_count} rows)")
                rivals = [f for f in scored[1:] if f.confidence >= best.confidence - 0.05]
                if rivals:
                    best.reason += f"; {len(rivals)} other key(s) fit as well, e.g. " + ", ".join(
                        f"{r.ref_table}.{r.ref_column}" for r in rivals[:3]
                    )
                proposals.append(best)
    finally:
        con.close()
    return proposals
