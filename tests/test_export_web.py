"""The browser demo's data in docs/demo must match the committed store and the query files."""
import glob
import json
import pathlib

import relate

from sql_to_graph.export_web import export_meta, export_queries, strip_comments

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO = ROOT / "docs" / "demo"


def _store_counts(store):
    db = relate.Database(str(store), read_only=True)
    try:
        labels = {r["l"]: r["c"] for r in db.execute("MATCH (n) RETURN labels(n)[0] AS l, count(*) AS c").data}
        types = {r["t"]: r["c"] for r in db.execute("MATCH ()-[r]->() RETURN type(r) AS t, count(*) AS c").data}
    finally:
        db.close()
    return labels, types


def test_graph_json_matches_store():
    graph = json.loads((DEMO / "graph.json").read_text(encoding="utf-8"))
    labels, types = _store_counts(ROOT / graph["store"])
    assert graph["store"] == "stores/chinook-legacy.rl"
    assert {k: len(v["rows"]) for k, v in graph["nodes"].items()} == labels
    rel_counts = {}
    for g in graph["rels"]:
        rel_counts[g["type"]] = rel_counts.get(g["type"], 0) + len(g["rows"])
    assert rel_counts == types
    assert sum(labels.values()) == 6968 and sum(types.values()) == 24559


def test_queries_json_matches_query_files():
    doc = json.loads((DEMO / "queries.json").read_text(encoding="utf-8"))
    files = sorted(glob.glob(str(ROOT / "queries" / "*.cypher")))
    assert [q["file"] for q in doc["queries"]] == ["queries/" + pathlib.Path(f).name for f in files]
    for q, f in zip(doc["queries"], files):
        text = pathlib.Path(f).read_text(encoding="utf-8")
        assert q["text"] == text
        assert q["cypher"] == strip_comments(text)
    assert doc == export_queries(str(ROOT))


def test_meta_json_matches_sources():
    meta = json.loads((DEMO / "meta.json").read_text(encoding="utf-8"))
    assert meta == export_meta(str(ROOT))
    assert len(meta["answer_key"]["foreign_keys"]) == 11
