"""Export a store for the browser demo in docs/.

    python -m sql_to_graph.export_web stores/chinook-legacy.rl docs/demo/graph.json

Writes three files into the folder of the output path:

- graph.json   every node and relationship of the store, for replay into Relate in the browser
- queries.json the showcase queries from queries/*.cypher, and the example query from AGENTS.md
- meta.json    the answer key, and the MCP config from .mcp.json

graph.json has this shape:

    {"version": 1,
     "schema": ["CREATE CONSTRAINT ...", "CREATE INDEX ..."],
     "nodes": {Label: {"key": prop, "floats": [...], "rows": [{props}, ...]}},
     "rels":  [{"type": T, "from": [Label, keyProp], "to": [Label, keyProp],
                "props": {...} (when every row has the same properties),
                "rows": [[startKey, endKey], ...] or [[startKey, endKey, {props}], ...],
                "floats": [...]}]}

"floats" names the properties that hold floats. JSON writes 1.0 as 1, so the page
restores the type with toFloat().
"""
from __future__ import annotations

import collections
import glob
import json
import os
import re
import sys

import relate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def bq(ident: str) -> str:
    return "`" + ident.replace("`", "``") + "`"


def _floats(dicts) -> list[str]:
    return sorted({k for d in dicts for k, v in d.items() if isinstance(v, float)})


def export_graph(store: str) -> dict:
    db = relate.Database(store, read_only=True)
    try:
        q = lambda c: db.execute(c).data
        schema, keyprop = [], {}
        for c in q("SHOW CONSTRAINTS"):
            if c["type"] != "NODE_PROPERTY_UNIQUENESS" or len(c["labelsOrTypes"]) != 1 or len(c["properties"]) != 1:
                raise ValueError(f"unsupported constraint: {c}")
            label, prop = c["labelsOrTypes"][0], c["properties"][0]
            keyprop[label] = prop
            schema.append(f"CREATE CONSTRAINT {bq(c['name'])} IF NOT EXISTS FOR (n:{bq(label)}) REQUIRE n.{bq(prop)} IS UNIQUE")
        for i in q("SHOW INDEXES"):
            if i["type"] == "RANGE" and not i["owningConstraint"]:
                props = ", ".join(f"n.{bq(p)}" for p in i["properties"])
                schema.append(f"CREATE INDEX {bq(i['name'])} IF NOT EXISTS FOR (n:{bq(i['labelsOrTypes'][0])}) ON ({props})")

        nodes, key_of = {}, {}
        for r in q("MATCH (n) RETURN id(n) AS i, labels(n) AS l, properties(n) AS p ORDER BY i"):
            if len(r["l"]) != 1 or r["l"][0] not in keyprop or r["p"].get(keyprop[r["l"][0]]) is None:
                raise ValueError(f"each node needs one label with a unique key: {r}")
            label = r["l"][0]
            nodes.setdefault(label, {"key": keyprop[label], "rows": []})["rows"].append(r["p"])
            key_of[r["i"]] = (label, r["p"][keyprop[label]])
        for v in nodes.values():
            v["floats"] = _floats(v["rows"])

        groups = collections.OrderedDict()
        for r in q("MATCH (a)-[x]->(b) RETURN id(a) AS a, id(b) AS b, type(x) AS t, properties(x) AS p ORDER BY id(x)"):
            (la, ka), (lb, kb) = key_of[r["a"]], key_of[r["b"]]
            groups.setdefault((r["t"], la, lb), []).append((ka, kb, r["p"] or {}))
        rels = []
        for (t, la, lb), rows in groups.items():
            g = {"type": t, "from": [la, keyprop[la]], "to": [lb, keyprop[lb]]}
            props = [p for _, _, p in rows]
            if all(p == props[0] for p in props):
                g["props"] = props[0]
                g["rows"] = [[a, b] for a, b, _ in rows]
            else:
                g["rows"] = [[a, b, p] if p else [a, b] for a, b, p in rows]
            g["floats"] = _floats(props)
            rels.append(g)
    finally:
        db.close()
    return {"version": 1, "schema": schema, "nodes": nodes, "rels": rels}


def strip_comments(text: str) -> str:
    """The same cleaning as sql_to_graph.query: drop // lines and a trailing semicolon."""
    return "\n".join(l for l in text.splitlines() if not l.strip().startswith("//")).strip().rstrip(";")


def export_queries(root: str = ROOT) -> dict:
    out = []
    for path in sorted(glob.glob(os.path.join(root, "queries", "*.cypher"))):
        with open(path, encoding="utf-8") as f:
            text = f.read()
        out.append({"file": "queries/" + os.path.basename(path), "text": text, "cypher": strip_comments(text)})
    extra = []
    with open(os.path.join(root, "AGENTS.md"), encoding="utf-8") as f:
        agents = f.read()
    m = re.search(r"^## (Example: [^\n]+)\n+```cypher\n(.*?)```", agents, re.S | re.M)
    if m:
        extra.append({"file": "AGENTS.md", "title": m.group(1).split(": ", 1)[1], "cypher": m.group(2).strip()})
    return {"queries": out, "extra": extra}


def export_meta(root: str = ROOT) -> dict:
    with open(os.path.join(root, "data", "chinook-legacy.answer-key.json"), encoding="utf-8") as f:
        key = json.load(f)
    with open(os.path.join(root, ".mcp.json"), encoding="utf-8") as f:
        mcp = f.read()
    return {"answer_key": key, "answer_key_file": "data/chinook-legacy.answer-key.json", "mcp_json": mcp}


def _dump(doc, path: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
        f.write("\n")


def main(store: str, out: str) -> int:
    folder = os.path.dirname(os.path.abspath(out))
    os.makedirs(folder, exist_ok=True)
    graph = export_graph(store)
    graph["store"] = os.path.relpath(os.path.abspath(store), ROOT).replace("\\", "/")
    _dump(graph, out)
    _dump(export_queries(), os.path.join(folder, "queries.json"))
    _dump(export_meta(), os.path.join(folder, "meta.json"))
    n = sum(len(v["rows"]) for v in graph["nodes"].values())
    r = sum(len(g["rows"]) for g in graph["rels"])
    print(f"{out}: {n} nodes, {r} relationships in {len(graph['rels'])} groups")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], sys.argv[2]))
