#!/usr/bin/env bash
# Rebuild both stores from the SQLite files and run the five showcase queries.
# Needs Python 3.9+ and `pip install -e .` (or `pip install relate-db==1.5.0`).
set -euo pipefail
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
rm -f stores/chinook.rl stores/chinook-legacy.rl
$PY data/make_legacy.py data/chinook.sqlite data/chinook-legacy.sqlite
echo; echo "== Import Chinook with its declared keys"
$PY -m sql_to_graph data/chinook.sqlite --out stores/chinook.rl
echo; echo "== Import the legacy copy (no declared keys) and infer them"
$PY -m sql_to_graph data/chinook-legacy.sqlite --out stores/chinook-legacy.rl --infer \
    --answer-key data/chinook-legacy.answer-key.json \
    --report docs/chinook-legacy-report.md
for q in queries/*.cypher; do
  echo; echo "== $q on stores/chinook-legacy.rl"
  $PY -m sql_to_graph.query stores/chinook-legacy.rl "$q"
done
