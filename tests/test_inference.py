"""Inference on the legacy copy must recover the known keys with no false positives."""
import json
import pathlib

from sql_to_graph.catalog import read_catalog
from sql_to_graph.infer import infer_foreign_keys

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"


def test_legacy_recovery():
    cat = read_catalog(str(DATA / "chinook-legacy.sqlite"))
    assert cat.foreign_keys == []
    accepted = {fk.key for fk in infer_foreign_keys(cat) if fk.confidence >= 0.8}
    truth = {tuple(k) for k in json.loads((DATA / "chinook-legacy.answer-key.json").read_text())["foreign_keys"]}
    assert accepted <= truth, f"false positives: {accepted - truth}"
    assert len(accepted & truth) >= 9
