"""Write a catalog and its rows into a Relate store as two connected layers.

Schema layer:  (:SqlDatabase)-[:HAS_TABLE]->(:SqlTable)-[:HAS_COLUMN]->(:SqlColumn)
               (:SqlColumn)-[:REFERENCES | INFERRED_REFERENCES | CANDIDATE_REFERENCES]->(:SqlColumn)
Data layer:    one node per row, labelled with its table name; one relationship per
               foreign key value; join tables become a single relationship.

Every write is a MERGE on keys, so a second run changes nothing.
"""
from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from typing import Callable, Iterable, Protocol

from .catalog import Catalog, ForeignKey, Table, q
from .infer import _norm, _singular, column_stem

BATCH = 1000


class Sink(Protocol):
    def write(self, cypher: str, params: dict | None = None) -> None: ...


def bq(ident: str) -> str:
    """Quote a Cypher identifier with backticks."""
    return "`" + ident.replace("`", "``") + "`"


def upper_snake(name: str) -> str:
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    s = re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")
    return s.upper()


def rel_type_for(fk: ForeignKey) -> str:
    """AlbumId -> ALBUM, cust_no -> CUSTOMER, ReportsTo -> REPORTS_TO, SupportRepId -> SUPPORT_REP."""
    stem, table = column_stem(fk.column), _singular(_norm(fk.ref_table))
    if stem == table or (len(stem) >= 3 and table.startswith(stem)) or (
        len(stem) >= 3 and stem[0] == table[0] and all(c in iter(table) for c in stem)
    ):
        return upper_snake(fk.ref_table)
    t = upper_snake(fk.column)
    t = re.sub(r"_(ID|NO|NUM|NBR|REF|KEY|FK|CODE)$", "", t)
    return t or upper_snake(fk.ref_table)


def _batches(items: list, size: int = BATCH) -> Iterable[list]:
    for i in range(0, len(items), size):
        yield items[i : i + size]


def _clean(value):
    if isinstance(value, (bytes, bytearray, memoryview)):
        return None  # BLOBs are left out of the graph
    return value


def join_tables(catalog: Catalog, fks: list[ForeignKey]) -> dict[str, tuple[ForeignKey, ForeignKey]]:
    """Tables whose primary key is exactly two foreign keys, and that nothing references."""
    referenced = {fk.ref_table for fk in fks}
    out = {}
    for t in catalog.tables.values():
        pk = [c.name for c in t.pk]
        if len(pk) != 2 or t.name in referenced:
            continue
        by_col = {fk.column: fk for fk in fks if fk.table == t.name}
        if all(c in by_col for c in pk):
            out[t.name] = (by_col[pk[0]], by_col[pk[1]])
    return out


def load(
    catalog: Catalog,
    sink: Sink,
    accepted: list[ForeignKey],
    candidates: list[ForeignKey],
    schema_only: bool = False,
    log: Callable[[str], None] = print,
) -> dict:
    db_name = catalog.path.replace("\\", "/").rsplit("/", 1)[-1]
    joins = join_tables(catalog, accepted)
    stats = {"tables": 0, "row_nodes": 0, "row_relationships": 0, "join_tables": sorted(joins)}

    # Constraints first, so every later write is checked and MERGE has an index.
    sink.write("CREATE CONSTRAINT sql_db_name IF NOT EXISTS FOR (n:SqlDatabase) REQUIRE n.name IS UNIQUE")
    sink.write("CREATE CONSTRAINT sql_table_key IF NOT EXISTS FOR (n:SqlTable) REQUIRE n.key IS UNIQUE")
    sink.write("CREATE CONSTRAINT sql_column_key IF NOT EXISTS FOR (n:SqlColumn) REQUIRE n.key IS UNIQUE")
    sink.write("CREATE INDEX sql_column_table IF NOT EXISTS FOR (n:SqlColumn) ON (n.table)")
    for t in catalog.tables.values():
        if t.name in joins or schema_only:
            continue
        cname = "pk_" + re.sub(r"[^A-Za-z0-9_]", "_", t.name)
        pk = [c.name for c in t.pk] or ["_rowid"]
        if len(pk) == 1:
            sink.write(f"CREATE CONSTRAINT {cname} IF NOT EXISTS FOR (n:{bq(t.name)}) REQUIRE n.{bq(pk[0])} IS UNIQUE")
        else:
            cols = ", ".join(f"n.{bq(c)}" for c in pk)
            sink.write(f"CREATE CONSTRAINT {cname} IF NOT EXISTS FOR (n:{bq(t.name)}) REQUIRE ({cols}) IS NODE KEY")

    # Schema layer.
    sink.write(
        "MERGE (d:SqlDatabase {name: $name}) SET d.source_path = $path, d.imported_at = $at",
        {"name": db_name, "path": catalog.path, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")},
    )
    tables = [
        {
            "key": f"{db_name}:{t.name}", "name": t.name, "row_count": t.row_count,
            "is_join_table": t.name in joins,
            "graph_label": None if t.name in joins else t.name,
            "graph_rel_type": upper_snake(t.name) if t.name in joins else None,
        }
        for t in catalog.tables.values()
    ]
    sink.write(
        "MATCH (d:SqlDatabase {name: $db}) UNWIND $rows AS r "
        "MERGE (t:SqlTable {key: r.key}) SET t += r MERGE (d)-[:HAS_TABLE]->(t)",
        {"db": db_name, "rows": tables},
    )
    columns = [
        {
            "table_key": f"{db_name}:{t.name}", "key": f"{db_name}:{t.name}.{c.name}",
            "table": t.name, "name": c.name, "type": c.type, "affinity": c.affinity,
            "nullable": c.nullable, "is_primary_key": c.is_pk, "pk_position": c.pk_position,
            "distinct_count": c.distinct_count, "null_count": c.null_count,
        }
        for t in catalog.tables.values()
        for c in t.columns
    ]
    for chunk in _batches(columns):
        sink.write(
            "UNWIND $rows AS r MATCH (t:SqlTable {key: r.table_key}) "
            "MERGE (c:SqlColumn {key: r.key}) SET c += r MERGE (t)-[:HAS_COLUMN]->(c)",
            {"rows": chunk},
        )

    def ref_rows(fks: list[ForeignKey]) -> list[dict]:
        return [
            {
                "src": f"{db_name}:{fk.table}.{fk.column}", "dst": f"{db_name}:{fk.ref_table}.{fk.ref_column}",
                "props": {
                    "declared": fk.declared, "confidence": fk.confidence, "name_score": fk.name_score,
                    "containment": fk.containment, "distinct_checked": fk.distinct_checked,
                    "orphans": fk.orphans, "reason": fk.reason,
                    "graph_rel_type": upper_snake(fk.table) if fk.table in joins else rel_type_for(fk),
                },
            }
            for fk in fks
        ]

    declared = [fk for fk in accepted if fk.declared]
    inferred = [fk for fk in accepted if not fk.declared]
    for rel, fks in (("REFERENCES", declared), ("INFERRED_REFERENCES", inferred), ("CANDIDATE_REFERENCES", candidates)):
        if fks:
            sink.write(
                f"UNWIND $rows AS r MATCH (a:SqlColumn {{key: r.src}}) MATCH (b:SqlColumn {{key: r.dst}}) "
                f"MERGE (a)-[x:{rel}]->(b) SET x += r.props",
                {"rows": ref_rows(fks)},
            )
    # Table-level join graph: one JOINS_TO per usable key, so path search runs over
    # tables, and each hop carries the columns to put in a SQL JOIN.
    joins_to = [
        {
            "src": f"{db_name}:{fk.table}", "dst": f"{db_name}:{fk.ref_table}",
            "from_column": fk.column, "to_column": fk.ref_column,
            "props": {"declared": fk.declared, "confidence": fk.confidence},
        }
        for fk in accepted
    ]
    if joins_to:
        sink.write(
            "UNWIND $rows AS r MATCH (a:SqlTable {key: r.src}) MATCH (b:SqlTable {key: r.dst}) "
            "MERGE (a)-[j:JOINS_TO {from_column: r.from_column, to_column: r.to_column}]->(b) SET j += r.props",
            {"rows": joins_to},
        )
    stats["tables"] = len(catalog.tables)
    if schema_only:
        return stats

    # Data layer: rows.
    con = sqlite3.connect(f"file:{catalog.path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        for t in catalog.tables.values():
            if t.name in joins:
                continue
            pk = [c.name for c in t.pk]
            select = f"SELECT rowid AS _rowid, * FROM {q(t.name)}" if not pk else f"SELECT * FROM {q(t.name)}"
            key = pk or ["_rowid"]
            merge_map = ", ".join(f"{bq(k)}: r.{bq(k)}" for k in key)
            rows = [{k: _clean(v) for k, v in dict(r).items() if _clean(v) is not None} for r in con.execute(select)]
            for chunk in _batches(rows):
                sink.write(f"UNWIND $rows AS r MERGE (n:{bq(t.name)} {{{merge_map}}}) SET n += r", {"rows": chunk})
            stats["row_nodes"] += len(rows)
            log(f"  {t.name}: {len(rows)} rows")

        # Data layer: one relationship per foreign key value.
        for fk in accepted:
            if fk.table in joins:
                continue
            src_t = catalog.tables[fk.table]
            pk = [c.name for c in src_t.pk] or ["_rowid"]
            sel_pk = ", ".join("rowid AS _rowid" if k == "_rowid" else q(k) for k in pk)
            pairs = [
                {"a": {k: r[k] for k in pk}, "b": r["__ref"]}
                for r in con.execute(
                    f"SELECT {sel_pk}, {q(fk.column)} AS __ref FROM {q(fk.table)} WHERE {q(fk.column)} IS NOT NULL"
                )
            ]
            where = " AND ".join(f"a.{bq(k)} = r.a.{bq(k)}" for k in pk)
            props = {"inferred": not fk.declared, "confidence": fk.confidence}
            rel = rel_type_for(fk)
            for chunk in _batches(pairs):
                sink.write(
                    f"UNWIND $rows AS r MATCH (a:{bq(fk.table)}) WHERE {where} "
                    f"MATCH (b:{bq(fk.ref_table)} {{{bq(fk.ref_column)}: r.b}}) "
                    f"MERGE (a)-[x:{bq(rel)}]->(b) SET x += $props",
                    {"rows": chunk, "props": props},
                )
            stats["row_relationships"] += len(pairs)
            log(f"  {fk.table}.{fk.column} -[:{rel}]-> {fk.ref_table}: {len(pairs)}")

        # Join tables collapse into one relationship, extra columns as its properties.
        for name, (left, right) in joins.items():
            rel = upper_snake(name)
            extra = [c.name for c in catalog.tables[name].columns if c.name not in (left.column, right.column)]
            rows = [
                {"a": r[left.column], "b": r[right.column], "p": {k: _clean(r[k]) for k in extra if _clean(r[k]) is not None}}
                for r in con.execute(f"SELECT * FROM {q(name)}")
            ]
            for chunk in _batches(rows):
                sink.write(
                    f"UNWIND $rows AS r MATCH (a:{bq(left.ref_table)} {{{bq(left.ref_column)}: r.a}}) "
                    f"MATCH (b:{bq(right.ref_table)} {{{bq(right.ref_column)}: r.b}}) "
                    f"MERGE (a)-[x:{bq(rel)}]->(b) SET x += r.p",
                    {"rows": chunk},
                )
            stats["row_relationships"] += len(rows)
            log(f"  {name} (join table) -> {left.ref_table} -[:{rel}]-> {right.ref_table}: {len(rows)}")
    finally:
        con.close()
    return stats
