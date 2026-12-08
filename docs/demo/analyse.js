// Works out which parts of the schema picture a Cypher statement touches. No DOM here.
//
// 1. Read the MATCH patterns: node labels, relationship types, literal property maps, in the
//    order they are written. Comments are dropped and strings masked first.
// 2. Map them onto the picture with a model read from the live graph: a data label that is a
//    table name is that table's card; a data relationship type is the schema link(s) whose
//    graph_rel_type it is; SqlTable and SqlColumn are the cards and their column rows;
//    REFERENCES, INFERRED_REFERENCES and CANDIDATE_REFERENCES are the links of that kind.
// 3. Narrow each pattern node to what its neighbours allow, so that, for example,
//    (a:SqlColumn)-[:INFERRED_REFERENCES]->(b) lights only the columns at the ends of inferred links.
// 4. Read the result: cells that are table names, "Table.column" strings, a table paired with
//    one of its columns, or relationship types. Untyped variable-length hops take their path
//    from relationship-type lists in the result. A variable-length hop over a type the picture
//    does not draw (JOINS_TO) takes its path from the rows, when each row names one link.

const SCHEMA_RELS = new Set(["REFERENCES", "INFERRED_REFERENCES", "CANDIDATE_REFERENCES"]);
const ID = "(?:[A-Za-z_][A-Za-z0-9_]*|`\\x02*`)";
const NODE = new RegExp(`\\(\\s*(${ID})?\\s*((?:[:|&]\\s*:?\\s*${ID}\\s*)*)(\\{[^{}]*\\})?\\s*\\)`, "dy");
const REL = new RegExp(`(<\\s*)?-\\s*(?:\\[\\s*(${ID})?\\s*((?::\\s*${ID}(?:\\s*\\|\\s*:?\\s*${ID})*)?)\\s*`
  + `(\\*\\s*(\\d*)\\s*(\\.\\.\\s*(\\d*))?)?\\s*(\\{[^{}]*\\})?\\s*\\]\\s*)?-(\\s*>)?`, "dy");
const CLAUSE = /\b(OPTIONAL\s+MATCH|MATCH|WHERE|RETURN|WITH|ORDER\s+BY|UNWIND|CREATE|MERGE|SET|DETACH\s+DELETE|DELETE|REMOVE|CALL|LIMIT|SKIP|UNION|FOREACH|YIELD|ON\s+CREATE|ON\s+MATCH)\b/gi;

const unquote = s => (s.startsWith("`") ? s.slice(1, -1).replaceAll("``", "`") : s);

/** Drop // and /* *\/ comments that sit outside strings. */
export function stripComments(text) {
  let out = "", q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (q) {
      out += c;
      if (c === "\\" && q !== "`" && i + 1 < text.length) { out += n; i++; }
      else if (c === q) q = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { q = c; out += c; continue; }
    if (c === "/" && n === "/") { while (i + 1 < text.length && text[i + 1] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? text.length : e + 1; out += " "; continue; }
    out += c;
  }
  return out;
}

/** Same length as the input; string contents become \x01 and backtick contents \x02. */
function mask(text) {
  let out = "", q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === "\\" && q !== "`" && i + 1 < text.length) { out += "\x01\x01"; i++; continue; }
      if (c === q) { q = null; out += c; continue; }
      out += q === "`" ? "\x02" : "\x01";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") q = c;
    out += c;
  }
  return out;
}

/** Split on commas that are not inside (), [] or {}. Returns [start, end] spans. */
function topLevelSplit(m, from, to) {
  const spans = [];
  let depth = 0, start = from;
  for (let i = from; i < to; i++) {
    const c = m[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) { spans.push([start, i]); start = i + 1; }
  }
  spans.push([start, to]);
  return spans;
}

function parseLiteral(v) {
  v = v.trim();
  let m;
  if ((m = /^'((?:[^'\\]|\\.)*)'$/s.exec(v)) || (m = /^"((?:[^"\\]|\\.)*)"$/s.exec(v))) return { lit: m[1].replace(/\\(.)/g, "$1") };
  if (/^-?\d+(\.\d+)?$/.test(v)) return { lit: Number(v) };
  if (/^(true|false)$/i.test(v)) return { lit: v.toLowerCase() === "true" };
  return { lit: undefined };   // a parameter or an expression: not a literal
}

/** {k: v, ...} from the original text, using the masked text to find the commas. */
function parseMap(orig, m, start, end) {
  if (start < 0) return [];
  const props = [];
  for (const [a, b] of topLevelSplit(m, start + 1, end - 1)) {
    const colon = m.indexOf(":", a);
    if (colon < 0 || colon >= b) continue;
    const key = unquote(orig.slice(a, colon).trim());
    const { lit } = parseLiteral(orig.slice(colon + 1, b));
    if (key) props.push({ key, lit });
  }
  return props;
}

const groupText = (orig, match, g) => (match.indices[g] ? orig.slice(...match.indices[g]) : "");
const names = s => s.split(/[:|&]/).map(x => unquote(x.trim())).filter(Boolean);

/**
 * Parse the MATCH patterns. Returns { nodes, rels, order } where order lists pattern elements
 * in the order they are written. A variable used twice is the same node.
 */
export function parsePatterns(text) {
  const orig = stripComments(text);
  const m = mask(orig);
  const kws = [...m.matchAll(CLAUSE)];
  const vars = new Map();
  const nodes = [], rels = [], order = [];
  const mkNode = (variable, labels, props, raw) => {
    if (variable && vars.has(variable)) {
      const n = vars.get(variable);
      for (const l of labels) if (!n.labels.includes(l)) n.labels.push(l);
      n.props.push(...props);
      if (raw && !n.raw) n.raw = raw;
      return n;
    }
    const n = { id: nodes.length, variable, labels: [...labels], props: [...props], raw };
    nodes.push(n);
    if (variable) vars.set(variable, n);
    return n;
  };
  kws.forEach((k, ki) => {
    if (!/MATCH$/i.test(k[1].replace(/\s+/g, " "))) return;
    const from = k.index + k[0].length, to = ki + 1 < kws.length ? kws[ki + 1].index : m.length;
    for (const [a, b] of topLevelSplit(m, from, to)) {
      let prev = null, pendingRel = null;
      let i = a;
      while (i < b) {
        if (/\s/.test(m[i])) { i++; continue; }
        NODE.lastIndex = i;
        let x = NODE.exec(m);
        if (x && NODE.lastIndex <= b) {
          const variable = x.indices[1] ? unquote(orig.slice(...x.indices[1])) : null;
          const props = x.indices[3] ? parseMap(orig, m, ...x.indices[3]) : [];
          const lits = props.filter(p => p.lit !== undefined);
          const raw = lits.length ? groupText(orig, x, 3).replace(/\s+/g, " ") : null;
          const n = mkNode(variable, names(groupText(orig, x, 2)), props, raw);
          if (pendingRel) { pendingRel.right = n; pendingRel = null; }
          if (!order.some(o => o.node === n)) order.push({ node: n });
          prev = n;
          i = NODE.lastIndex;
          continue;
        }
        if (m[i] === "<" || m[i] === "-") {
          REL.lastIndex = i;
          x = REL.exec(m);
          if (x && REL.lastIndex <= b) {
            const left = !!x[1], right = !!x[9];
            const r = {
              id: rels.length,
              variable: x.indices[2] ? unquote(orig.slice(...x.indices[2])) : null,
              types: names(groupText(orig, x, 3)),
              varLen: !!x[4],
              min: x[4] ? (x[5] !== "" ? Number(x[5]) : 1) : 1,
              max: x[4] ? (x[6] ? (x[7] !== "" ? Number(x[7]) : Infinity) : (x[5] !== "" ? Number(x[5]) : Infinity)) : 1,
              dir: left && !right ? "in" : right && !left ? "out" : "both",
              left: prev || mkNode(null, [], [], null),
              right: null,
            };
            rels.push(r);
            order.push({ rel: r });
            pendingRel = r;
            i = REL.lastIndex;
            continue;
          }
        }
        i++;
      }
      if (pendingRel) pendingRel.right = mkNode(null, [], [], null);
    }
  });
  return { nodes, rels, order };
}

// ---------- The model, from the live graph ----------

/**
 * tables [{name, columns:[{name}]}], links [{type, from_table, from_col, to_table, to_col, graph_rel_type}],
 * relEnds [{type, from, to}] (distinct relationship types with the labels at each end).
 */
export function buildModel({ tables, links, relEnds }) {
  const tableSet = new Set(tables.map(t => t.name));
  const colsOf = new Map(tables.map(t => [t.name, new Set(t.columns.map(c => c.name))]));
  const key = l => `${l.from_table}.${l.from_col}>${l.to_table}.${l.to_col}`;
  const ends = new Map();
  for (const e of relEnds) {
    if (!tableSet.has(e.from) || !tableSet.has(e.to)) continue;   // data relationships only
    if (!ends.has(e.type)) ends.set(e.type, []);
    ends.get(e.type).push([e.from, e.to]);
  }
  const byRelType = new Map(), byKind = new Map();
  for (const l of links) {
    if (!byRelType.has(l.graph_rel_type)) byRelType.set(l.graph_rel_type, []);
    byRelType.get(l.graph_rel_type).push(l);
    if (!byKind.has(l.type)) byKind.set(l.type, []);
    byKind.get(l.type).push(l);
  }
  const M = { tables, tableSet, colsOf, links, key, ends, byRelType, byKind, allEdges: null };
  M.allEdges = [...[...ends.keys()].flatMap(t => edgesFor(t, M)), ...[...SCHEMA_RELS].flatMap(t => edgesFor(t, M)), ...edgesFor("HAS_COLUMN", M)];
  return M;
}

/** The (from, to) pairs a relationship type can join, as entity keys: "T:table" a data row of the
 *  table, "S:table" its SqlTable node, "C:table.col" a SqlColumn node. */
function edgesFor(type, M) {
  if (M.ends.has(type)) {
    const ls = (M.byRelType.get(type) || []).map(M.key);
    return M.ends.get(type).map(([a, b]) => ({ from: "T:" + a, to: "T:" + b, links: ls, data: true }));
  }
  if (SCHEMA_RELS.has(type))
    return (M.byKind.get(type) || []).map(l => ({ from: `C:${l.from_table}.${l.from_col}`, to: `C:${l.to_table}.${l.to_col}`, links: [M.key(l)], data: false }));
  if (type === "HAS_COLUMN")
    return M.tables.flatMap(t => t.columns.map(c => ({ from: "S:" + t.name, to: `C:${t.name}.${c.name}`, links: [], data: false })));
  return [];
}

function nodeSet(n, M) {
  if (!n.labels.length) return null;   // any node
  const lit = k => { const p = n.props.find(p => p.key === k && typeof p.lit === "string"); return p ? p.lit : undefined; };
  const s = new Set();
  for (const L of n.labels) {
    if (L === "SqlTable") {
      for (const t of M.tables) if (lit("name") === undefined || lit("name") === t.name) s.add("S:" + t.name);
    } else if (L === "SqlColumn") {
      for (const t of M.tables) {
        if (lit("table") !== undefined && lit("table") !== t.name) continue;
        for (const c of t.columns) if (lit("name") === undefined || lit("name") === c.name) s.add(`C:${t.name}.${c.name}`);
      }
    } else if (M.tableSet.has(L)) s.add("T:" + L);
  }
  return s;
}

const tableOf = k => k.slice(2).split(".")[0];
const isCard = k => k.startsWith("T:") || k.startsWith("S:");

/** Order links for a walk that starts at the tables in `at`: waves of {key, reverse}. */
function walk(linkObjs, at, M, fallbackForward) {
  const waves = [];
  let rest = [...linkObjs];
  at = new Set(at);
  while (rest.length) {
    let wave = rest.filter(l => at.has(l.from_table) || at.has(l.to_table));
    if (!wave.length) wave = rest;
    const next = new Set();
    waves.push(wave.map(l => {
      const fromHere = at.has(l.from_table), toHere = at.has(l.to_table);
      const reverse = toHere && !fromHere ? true : fromHere ? false : !fallbackForward;
      next.add(reverse ? l.from_table : l.to_table);
      return { key: M.key(l), reverse };
    }));
    rest = rest.filter(l => !wave.includes(l));
    at = next;
  }
  return waves;
}

// ---------- The result ----------

const COLUMNISH = /col|column|name|via|field|key/i;
const prefix = h => h.split(/[._]/)[0].toLowerCase();

function readResult(res, M) {
  const out = { cards: new Set(), cols: new Set(), types: new Set(), lists: [], rows: [] };
  if (!res || !res.rows) return out;
  const isType = v => typeof v === "string" && (M.ends.has(v) || M.byRelType.has(v));
  for (const row of res.rows.slice(0, 2000)) {
    const rr = { cards: new Set(), cols: new Set(), types: new Set() };
    const tableCells = [];
    const visit = (v, h) => {
      if (v === null || v === undefined) return;
      if (typeof v === "string") {
        if (M.tableSet.has(v)) { rr.cards.add(v); if (h) tableCells.push([h, v]); }
        const tc = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(v);
        if (tc && M.colsOf.get(tc[1])?.has(tc[2])) rr.cols.add(v);
        if (isType(v)) rr.types.add(v);
      } else if (Array.isArray(v)) {
        if (v.length && v.every(isType)) out.lists.push(v);
        v.forEach(x => visit(x, null));
      } else if (typeof v === "object") {
        if (v.kind === "node") (v.labels || []).forEach(l => M.tableSet.has(l) && rr.cards.add(l));
        else if (v.kind === "relationship" && isType(v.type)) rr.types.add(v.type);
      }
    };
    for (const c of res.columns) visit(row[c], c);
    // A column name next to a table name in the same row: Invoice + cust_no is Invoice.cust_no.
    for (const c of res.columns) {
      const v = row[c];
      if (typeof v !== "string" || !COLUMNISH.test(c) || M.tableSet.has(v)) continue;
      const owners = tableCells.filter(([h, t]) => h !== c && M.colsOf.get(t)?.has(v));
      if (!owners.length) continue;
      const same = owners.find(([h]) => prefix(h) === prefix(c));
      rr.cols.add(`${(same || owners[0])[1]}.${v}`);
    }
    rr.cards.forEach(x => out.cards.add(x));
    rr.cols.forEach(x => out.cols.add(x));
    rr.types.forEach(x => out.types.add(x));
    out.rows.push(rr);
  }
  return out;
}

/** Links the result rows talk about: both ends named in one row, or a type named next to one of its ends. */
function resultLinks(rr, M) {
  const s = new Set();
  for (const l of M.links) {
    const fromSide = rr.cols.has(`${l.from_table}.${l.from_col}`) || rr.cards.has(l.from_table);
    const toSide = rr.cols.has(`${l.to_table}.${l.to_col}`) || rr.cards.has(l.to_table);
    const typed = rr.types.has(l.graph_rel_type);
    const bare = !rr.cards.size && !rr.cols.size;
    if ((fromSide && toSide && (rr.cols.has(`${l.from_table}.${l.from_col}`) || rr.cols.has(`${l.to_table}.${l.to_col}`) || typed || !rr.types.size))
      || (typed && (fromSide || toSide || bare))) s.add(M.key(l));
  }
  return s;
}

// ---------- The plan ----------

/**
 * Plan what to light for one statement and its result.
 * Returns { steps, final, mapped, tokens, hopsFromResult, tiered }.
 *   steps: [{ kind: "node", cards, cols, pill } | { kind: "rel", waves: [[{key, reverse}]], cards }]
 *   final: { cards: Map(table -> 1|2), cols: Map("T.c" -> 1|2), links: Map(key -> 1|2), parts: Set(table), pills: Map(table -> text) }
 *   2 is a full highlight, 1 a lighter one: reached by the pattern but not named in the result.
 */
export function planTrace(cypher, M, res) {
  const P = parsePatterns(cypher);
  const tokens = {
    labels: P.order.filter(o => o.node).flatMap(o => o.node.labels),
    rels: P.order.filter(o => o.rel).map(o => (o.rel.types.length ? o.rel.types.join("|") : "(any)") + (o.rel.varLen ? `*${o.rel.min}..${o.rel.max === Infinity ? "" : o.rel.max}` : "")),
  };
  for (const n of P.nodes) n.set = nodeSet(n, M);
  for (const r of P.rels) r.edges = r.varLen ? null : (r.types.length ? r.types.flatMap(t => edgesFor(t, M)) : M.allEdges);

  // Narrow each node to the ends of the edges its neighbours allow, until nothing changes.
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const r of P.rels) {
      if (!r.edges) continue;
      const L = r.left, R = r.right, valid = [];
      for (const e of r.edges) {
        const ori = r.dir === "out" ? [[e.from, e.to, true]] : r.dir === "in" ? [[e.to, e.from, false]] : [[e.from, e.to, true], [e.to, e.from, false]];
        for (const [l, rt, fwd] of ori) if ((!L.set || L.set.has(l)) && (!R.set || R.set.has(rt))) valid.push({ e, l, r: rt, fwd });
      }
      r.valid = valid;
      const ls = new Set(valid.map(v => v.l)), rs = new Set(valid.map(v => v.r));
      if (!L.set || ls.size < L.set.size) { if (!L.set || L.set.size !== ls.size) changed = true; L.set = ls; }
      if (!R.set || rs.size < R.set.size) { if (!R.set || R.set.size !== rs.size) changed = true; R.set = rs; }
    }
    if (!changed) break;
  }

  const result = readResult(res, M);
  const linkByKey = new Map(M.links.map(l => [M.key(l), l]));
  const steps = [];
  const touched = { cards: new Set(), cols: new Set(), links: new Set(), parts: new Set(), pills: new Map() };
  let hopsFromResult = false;
  const seenNodes = new Set();

  const nodeStep = n => {
    if (seenNodes.has(n.id) || !n.set || !n.set.size) return;
    seenNodes.add(n.id);
    const cards = [...n.set].filter(isCard).map(k => k.slice(2));
    const cols = [...n.set].filter(k => k.startsWith("C:")).map(k => k.slice(2));
    let pill = null;
    const tables = new Set([...n.set].map(tableOf));
    if (!n.raw && cards.every(c => touched.cards.has(c)) && cols.every(c => touched.cols.has(c))) return;   // already lit
    if (n.raw && tables.size === 1) {
      pill = { table: [...tables][0], text: n.raw.length > 30 ? n.raw.slice(0, 29) + "…}" : n.raw };
      cards.includes(pill.table) || cards.push(pill.table);
      touched.pills.set(pill.table, pill.text);
    }
    cards.forEach(c => touched.cards.add(c));
    cols.forEach(c => { touched.cols.add(c); touched.parts.add(tableOf("C:" + c)); });
    steps.push({ kind: "node", cards, cols, pill });
  };

  for (const o of P.order) {
    if (o.node) { nodeStep(o.node); continue; }
    const r = o.rel;
    const fromTables = r.left.set ? [...r.left.set].map(tableOf) : [];
    if (!r.varLen) {
      if (!r.valid || !r.valid.length) { continue; }
      const waves = [];
      const seen = new Set();
      for (const v of r.valid) {
        const ls = v.e.links.map(k => linkByKey.get(k)).filter(l => l && !seen.has(M.key(l)));
        ls.forEach(l => seen.add(M.key(l)));
        if (!ls.length) continue;
        // Data relationships walk from the left node's table; schema ones run column to column.
        const w = v.e.data ? walk(ls, [tableOf(v.l)], M, v.fwd) : [ls.map(l => ({ key: M.key(l), reverse: !v.fwd }))];
        w.forEach((x, i) => (waves[i] = (waves[i] || []).concat(x)));
      }
      if (waves.length) steps.push({ kind: "rel", waves, cards: [] });
    } else {
      // Variable length. Typed: walk the links of those types hop by hop. Untyped: take the hops
      // from relationship-type lists in the result rows.
      let hopTypes = [];
      // Types the picture has no links for, such as JOINS_TO between SqlTable nodes: when every
      // result row names one link (both ends as "Table.column"), the rows are the hops, in order.
      const pictured = r.types.some(t => M.byRelType.has(t) || M.ends.has(t) || SCHEMA_RELS.has(t) || t === "HAS_COLUMN");
      const perRow = result.rows.map(rr => [...resultLinks(rr, M)]);
      if ((r.types.length ? !pictured : !result.lists.length) && perRow.length && perRow.length <= 12 && perRow.every(ls => ls.length === 1)) {
        hopsFromResult = true;
        let at = new Set(fromTables);
        const seen = new Set();
        for (const [k] of perRow) {
          if (seen.has(k)) continue;
          seen.add(k);
          const l = linkByKey.get(k);
          const waves = walk([l], at, M, r.dir !== "in");
          const x = waves[0][0];
          const next = x.reverse ? l.from_table : l.to_table;
          const cards = at.has(next) ? [] : [next];
          steps.push({ kind: "rel", waves, cards });
          cards.forEach(c => touched.cards.add(c));
          at = new Set([next]);
        }
        continue;
      }
      if (r.types.length) {
        const max = Math.min(r.max, 4);
        for (let h = 0; h < max; h++) hopTypes.push(new Set(r.types));
      } else if (result.lists.length) {
        hopsFromResult = true;
        const depth = Math.max(...result.lists.map(l => l.length));
        for (let h = 0; h < depth; h++) hopTypes.push(new Set(result.lists.map(l => l[h]).filter(Boolean)));
      }
      let at = new Set(fromTables);
      const reached = new Set();
      const seen = new Set();
      for (const types of hopTypes) {
        let ls = M.links.filter(l => types.has(l.graph_rel_type) && !seen.has(M.key(l)) && (M.ends.has(l.graph_rel_type)));
        const near = ls.filter(l => at.has(l.from_table) || at.has(l.to_table));
        if (at.size && near.length) ls = near;
        else if (at.size && r.types.length) break;   // nothing more to reach from here
        if (!ls.length) break;
        ls.forEach(l => seen.add(M.key(l)));
        const waves = walk(ls, at, M, r.dir !== "in");
        const next = new Set();
        for (const w of waves) for (const x of w) { const l = linkByKey.get(x.key); next.add(x.reverse ? l.from_table : l.to_table); }
        // Join tables (PlaylistTrack) are passed through, not reached.
        const ends = new Set();
        for (const t of types) for (const [a, b] of M.ends.get(t) || []) { ends.add(a); ends.add(b); }
        const cards = [...next].filter(t => ends.has(t) && !at.has(t));
        cards.forEach(c => reached.add(c));
        steps.push({ kind: "rel", waves, cards });
        cards.forEach(c => touched.cards.add(c));
        at = new Set([...next]);
      }
      if (r.right && !r.right.set && reached.size) r.right.set = new Set([...reached].map(t => "T:" + t));
    }
  }
  for (const s of steps) {
    if (s.kind !== "rel") continue;
    for (const w of s.waves) for (const x of w) {
      touched.links.add(x.key);
      const l = linkByKey.get(x.key);
      touched.parts.add(l.from_table); touched.parts.add(l.to_table);
    }
    s.cards.forEach(c => touched.cards.add(c));
  }

  // Combine with the result. Within each kind, when the result names some of what the pattern
  // reached, those stay full and the rest go lighter.
  const named = { cards: result.cards, cols: result.cols, links: new Set() };
  for (const rr of result.rows) resultLinks(rr, M).forEach(k => named.links.add(k));
  const levels = (reached, inResult, keep = new Set()) => {
    const out = new Map();
    const overlap = [...reached].some(x => inResult.has(x));
    for (const x of reached) out.set(x, !overlap || inResult.has(x) || keep.has(x) ? 2 : 1);
    for (const x of inResult) out.set(x, 2);
    return out;
  };
  const final = {
    cards: levels(touched.cards, named.cards, new Set(touched.pills.keys())),
    cols: levels(touched.cols, named.cols),
    links: levels(touched.links, named.links),
    parts: new Set([...touched.parts, ...[...named.cols].map(c => c.split(".")[0])]),
    pills: touched.pills,
  };
  for (const k of named.links) { const l = linkByKey.get(k); final.parts.add(l.from_table); final.parts.add(l.to_table); }
  const tiered = [final.cards, final.cols, final.links].some(m => [...m.values()].includes(1));
  const mapped = final.cards.size + final.cols.size + final.links.size > 0;
  return { steps, final, mapped, tokens, hopsFromResult, tiered, resultOnly: mapped && !steps.length };
}
