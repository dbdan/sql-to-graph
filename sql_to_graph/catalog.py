"""Read a SQLite catalog: tables, columns, keys, indexes, and simple column stats."""
from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field


@dataclass
class Column:
    table: str
    name: str
    type: str
    nullable: bool
    pk_position: int  # 0 = not part of the primary key
    distinct_count: int = 0
    null_count: int = 0

    @property
    def is_pk(self) -> bool:
        return self.pk_position > 0

    @property
    def affinity(self) -> str:
        """SQLite type affinity, per https://www.sqlite.org/datatype3.html section 3.1."""
        t = self.type.upper()
        if "INT" in t:
            return "INTEGER"
        if any(s in t for s in ("CHAR", "CLOB", "TEXT")):
            return "TEXT"
        if t == "" or "BLOB" in t:
            return "BLOB"
        if any(s in t for s in ("REAL", "FLOA", "DOUB")):
            return "REAL"
        return "NUMERIC"


@dataclass
class ForeignKey:
    table: str
    column: str
    ref_table: str
    ref_column: str
    declared: bool = True
    # Evidence, filled in for inferred keys.
    confidence: float = 1.0
    name_score: float = 0.0
    containment: float = 1.0
    distinct_checked: int = 0
    orphans: int = 0
    reason: str = "declared in schema"

    @property
    def key(self) -> tuple[str, str, str, str]:
        return (self.table, self.column, self.ref_table, self.ref_column)


@dataclass
class Index:
    table: str
    name: str
    unique: bool
    columns: list[str]


@dataclass
class Table:
    name: str
    row_count: int
    columns: list[Column] = field(default_factory=list)
    indexes: list[Index] = field(default_factory=list)

    @property
    def pk(self) -> list[Column]:
        return sorted((c for c in self.columns if c.is_pk), key=lambda c: c.pk_position)

    def column(self, name: str) -> Column:
        for c in self.columns:
            if c.name == name:
                return c
        raise KeyError(f"{self.name}.{name}")

    def unique_single_columns(self) -> set[str]:
        out = {c.name for c in self.pk} if len(self.pk) == 1 else set()
        for ix in self.indexes:
            if ix.unique and len(ix.columns) == 1:
                out.add(ix.columns[0])
        return out


@dataclass
class Catalog:
    path: str
    tables: dict[str, Table]
    foreign_keys: list[ForeignKey]


def q(ident: str) -> str:
    """Quote a SQLite identifier."""
    return '"' + ident.replace('"', '""') + '"'


def read_catalog(path: str) -> Catalog:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        names = [
            r[0]
            for r in con.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' ORDER BY name"
            )
        ]
        tables: dict[str, Table] = {}
        fks: list[ForeignKey] = []
        for name in names:
            rows = con.execute(f"SELECT count(*) FROM {q(name)}").fetchone()[0]
            t = Table(name=name, row_count=rows)
            for cid, cname, ctype, notnull, _dflt, pk in con.execute(
                "SELECT cid, name, type, \"notnull\", dflt_value, pk FROM pragma_table_info(?)",
                (name,),
            ):
                col = Column(name, cname, ctype or "", not notnull, pk)
                col.distinct_count, col.null_count = con.execute(
                    f"SELECT count(DISTINCT {q(cname)}), sum({q(cname)} IS NULL) FROM {q(name)}"
                ).fetchone()
                col.null_count = col.null_count or 0
                t.columns.append(col)
            for _seq, iname, unique, _origin, _partial in con.execute(
                "SELECT seq, name, \"unique\", origin, partial FROM pragma_index_list(?)", (name,)
            ):
                cols = [
                    r[0]
                    for r in con.execute(
                        "SELECT name FROM pragma_index_info(?) ORDER BY seqno", (iname,)
                    )
                ]
                t.indexes.append(Index(name, iname, bool(unique), cols))
            for ref_table, from_col, to_col in con.execute(
                "SELECT \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?)", (name,)
            ):
                fks.append(ForeignKey(name, from_col, ref_table, to_col))
            tables[name] = t
        # A foreign key may omit the target column; it then means the target's primary key.
        for fk in fks:
            if fk.ref_column is None and fk.ref_table in tables:
                pk = tables[fk.ref_table].pk
                fk.ref_column = pk[0].name if pk else "rowid"
        return Catalog(path, tables, fks)
    finally:
        con.close()
