"""The join path found on the legacy copy must give the same rows as the original schema."""
import pathlib
import sqlite3

from sql_to_graph.joinpath import find_paths, to_sql

ROOT = pathlib.Path(__file__).resolve().parent.parent


def _count(db, sql):
    con = sqlite3.connect(str(ROOT / "data" / db))
    try:
        return con.execute(f"SELECT count(*) FROM (\n{sql}\n)").fetchone()[0]
    finally:
        con.close()


def test_customer_to_genre_on_legacy_matches_original():
    legacy = find_paths(str(ROOT / "stores" / "chinook-legacy.rl"), "Customer", "Genre")[0]
    original = find_paths(str(ROOT / "stores" / "chinook.rl"), "Customer", "Genre")[0]
    assert legacy["tables"] == original["tables"] == ["Customer", "Invoice", "InvoiceLine", "Track", "Genre"]
    assert legacy["inferred_hops"] == 4 and original["inferred_hops"] == 0
    sql = to_sql(legacy)
    assert '"cust_no"' in sql and '"trk_id"' in sql
    assert _count("chinook-legacy.sqlite", sql) == _count("chinook.sqlite", to_sql(original)) == 2240


def test_no_path_when_only_candidates_connect():
    # SupportRepId was not inferred, so Customer and Employee stay unconnected on the legacy copy.
    assert find_paths(str(ROOT / "stores" / "chinook-legacy.rl"), "Customer", "Employee") == []
    assert find_paths(str(ROOT / "stores" / "chinook.rl"), "Customer", "Employee")[0]["tables"] == ["Customer", "Employee"]
