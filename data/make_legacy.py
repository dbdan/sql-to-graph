"""Make a 'legacy' copy of Chinook: no declared foreign keys, and some columns renamed
the way older systems name them. Also writes the answer key used to score inference.

    python data/make_legacy.py data/chinook.sqlite data/chinook-legacy.sqlite
"""
import json
import os
import re
import sqlite3
import sys

# Renames applied in the legacy copy: (table, old column) -> new column.
RENAMES = {
    ("Invoice", "CustomerId"): "cust_no",
    ("InvoiceLine", "TrackId"): "trk_id",
    ("InvoiceLine", "InvoiceId"): "inv_no",
    ("Track", "AlbumId"): "album_ref",
    ("Track", "MediaTypeId"): "media_type_code",
}


def main(src: str, dst: str) -> None:
    if os.path.exists(dst):
        os.remove(dst)
    s = sqlite3.connect(src)
    d = sqlite3.connect(dst)
    truth = []
    for (name, sql) in s.execute(
        "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ):
        for ref, frm, to in s.execute('SELECT "table","from","to" FROM pragma_foreign_key_list(?)', (name,)):
            truth.append([name, RENAMES.get((name, frm), frm), ref, RENAMES.get((ref, to), to)])
        # Drop every FOREIGN KEY clause from the CREATE TABLE statement.
        sql = re.sub(r",\s*CONSTRAINT\s+\[?\w+\]?\s+FOREIGN KEY[^)]*\)\s*REFERENCES\s+\[?\w+\]?\s*\([^)]*\)"
                     r"(\s+ON\s+(DELETE|UPDATE)\s+NO ACTION)*", "", sql, flags=re.I)
        sql = re.sub(r",\s*FOREIGN KEY[^)]*\)\s*REFERENCES\s+\[?\w+\]?\s*\([^)]*\)"
                     r"(\s+ON\s+(DELETE|UPDATE)\s+\w+( \w+)?)*", "", sql, flags=re.I)
        d.execute(sql)
        for (old_t, old_c), new_c in RENAMES.items():
            if old_t == name:
                d.execute(f'ALTER TABLE "{name}" RENAME COLUMN "{old_c}" TO "{new_c}"')
    d.commit()
    d.execute("ATTACH DATABASE ? AS src", (src,))
    for (name,) in s.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        d.execute(f'INSERT INTO main."{name}" SELECT * FROM src."{name}"')
    d.commit()
    d.execute("DETACH DATABASE src")
    left = d.execute(
        "SELECT count(*) FROM sqlite_master m, pragma_foreign_key_list(m.name) WHERE m.type='table'"
    ).fetchone()[0]
    assert left == 0, f"{left} foreign keys still declared"
    d.execute("VACUUM")
    d.close()
    key = os.path.splitext(dst)[0] + ".answer-key.json"
    with open(key, "w") as f:
        json.dump({"source": os.path.basename(src), "renames": [[t, c, n] for (t, c), n in RENAMES.items()],
                   "foreign_keys": sorted(truth)}, f, indent=2)
    print(f"wrote {dst} (0 declared foreign keys) and {key} ({len(truth)} known keys)")


if __name__ == "__main__":
    main(*sys.argv[1:3])
