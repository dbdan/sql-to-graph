// Replay graph.json (written by sql_to_graph/export_web.py) into an in-memory RelateDb.
// Schema first, then nodes with CREATE and an explicit property map, then relationships
// with both ends found by their unique key. One statement per execute call.
const bq = s => "`" + String(s).replaceAll("`", "``") + "`";

export function run(db, cypher, params) {
  const env = JSON.parse(db.execute(cypher, params === undefined ? null : JSON.stringify(params)));
  if (env.error) throw new Error(env.error + "\n  in: " + cypher.slice(0, 200));
  return env;
}

// JSON writes 1.0 as 1, which the engine would store as an integer. toFloat() puts the type back.
const mapLit = (src, keys, floats) => "{" + keys.map(k =>
  `${bq(k)}: ` + (floats.includes(k) ? `toFloat(${src}.${bq(k)})` : `${src}.${bq(k)}`)).join(", ") + "}";
const keysOf = dicts => [...new Set(dicts.flatMap(Object.keys))];

export function replay(db, g, { batch = 5000, relBatch = 10000 } = {}) {
  for (const s of g.schema) run(db, s);
  let nodes = 0, rels = 0;
  for (const [label, { rows, floats = [] }] of Object.entries(g.nodes)) {
    const q = `UNWIND $rows AS r CREATE (:${bq(label)} ${mapLit("r", keysOf(rows), floats)})`;
    for (let i = 0; i < rows.length; i += batch) nodes += run(db, q, { rows: rows.slice(i, i + batch) }).stats.nodes_created;
  }
  for (const rel of g.rels) {
    const [la, ka] = rel.from, [lb, kb] = rel.to, fl = rel.floats || [];
    let props = "";
    if (rel.props !== undefined) {
      if (Object.keys(rel.props).length) props = " " + mapLit("$props", Object.keys(rel.props), fl);
    } else {
      const ks = keysOf(rel.rows.filter(r => r.length > 2).map(r => r[2]));
      if (ks.length) props = " " + mapLit("r[2]", ks, fl);
    }
    const q = `UNWIND $rows AS r MATCH (a:${bq(la)} {${bq(ka)}: r[0]}), (b:${bq(lb)} {${bq(kb)}: r[1]}) `
      + `CREATE (a)-[:${bq(rel.type)}${props}]->(b)`;
    for (let i = 0; i < rel.rows.length; i += relBatch) {
      const chunk = rel.rows.slice(i, i + relBatch).map(r => r.length > 2 ? r : [r[0], r[1], {}]);
      const env = run(db, q, rel.props !== undefined ? { rows: chunk, props: rel.props } : { rows: chunk });
      if (env.stats.relationships_created !== chunk.length)
        throw new Error(`${rel.type}: created ${env.stats.relationships_created} of ${chunk.length}`);
      rels += chunk.length;
    }
  }
  return { nodes, rels };
}

// The same cleaning as sql_to_graph/query.py: drop // comment lines and a trailing semicolon.
export function cleanCypher(text) {
  return text.split("\n").filter(l => !l.trim().startsWith("//")).join("\n").trim().replace(/;+\s*$/, "");
}
