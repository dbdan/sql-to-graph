// The guided demo. Every fact on the right comes from a Cypher query against Relate running in the worker.
import { Engine } from "./engine.js";
import { el, fmtInt, fmtNum, fmtMs, resultTable, scrollHints, showValue, reducedMotion } from "./util.js";
import { renderSchema, drawIn, looksLikeKey } from "./schema.js";
import { cleanCypher } from "./replay.js";
import { buildModel, planTrace } from "./analyse.js";
import { makeTracer } from "./trace.js";

const engine = new Engine();
const stageView = document.getElementById("stage-view");
const statusChip = document.getElementById("status");
const statusText = document.getElementById("status-text");

let S = null;               // everything read from the graph at load time
let token = 0;              // bumps on every step render, so late answers are dropped
let cleanup = () => {};
let consoleState = { text: null, preset: null, result: null, ran: null };

const Q = {
  version: "CALL dbms.components() YIELD name, versions RETURN name, versions",
  nodes: "MATCH (n) RETURN count(n) AS nodes",
  rels: "MATCH ()-[r]->() RETURN count(r) AS relationships",
  db: "MATCH (d:SqlDatabase) RETURN d.name AS name, d.source_path AS source_path",
  tables: "MATCH (t:SqlTable) RETURN t.name AS name, t.row_count AS rows, t.is_join_table AS join ORDER BY name",
  columns: "MATCH (t:SqlTable)-[:HAS_COLUMN]->(c:SqlColumn) "
    + "RETURN t.name AS table, c.name AS name, c.type AS type, c.is_primary_key AS pk ORDER BY id(c)",
  links: "MATCH (a:SqlColumn)-[r:REFERENCES|INFERRED_REFERENCES|CANDIDATE_REFERENCES]->(b:SqlColumn) "
    + "RETURN type(r) AS type, a.table AS from_table, a.name AS from_col, b.table AS to_table, b.name AS to_col, "
    + "r.confidence AS confidence, r.reason AS reason, r.graph_rel_type AS graph_rel_type ORDER BY type DESC, confidence DESC, from_table, from_col",
  evidence: "MATCH (a:SqlColumn {table: $table, name: $column})-[r:REFERENCES|INFERRED_REFERENCES|CANDIDATE_REFERENCES]->(b:SqlColumn) "
    + "RETURN type(r) AS status, b.table AS to_table, b.name AS to_column, r.confidence AS confidence, "
    + "r.name_score AS name_score, r.containment AS containment, r.distinct_checked AS distinct_checked, "
    + "r.orphans AS orphans, r.reason AS reason, r.graph_rel_type AS graph_rel_type",
  dependents: "MATCH p = (c:Customer {CustomerId: $id})<-[*1..3]-(dep) "
    + "RETURN length(p) AS hops, labels(dep)[0] AS label, id(dep) AS id, id(nodes(p)[-2]) AS parent, "
    + "type(last(relationships(p))) AS via, properties(dep) AS props ORDER BY hops, id",
  customer: "MATCH (c:Customer {CustomerId: $id}) RETURN id(c) AS id, properties(c) AS props",
  relEnds: "MATCH (a)-[r]->(b) RETURN DISTINCT type(r) AS type, labels(a)[0] AS from, labels(b)[0] AS to",
};

const KIND = { INFERRED_REFERENCES: "inferred", CANDIDATE_REFERENCES: "candidate", REFERENCES: "declared" };
const plural = (n, one, many = one + "s") => `${fmtInt(n)} ${n === 1 ? one : many}`;

// ---------- Loading ----------

async function fetchJson(name) {
  const r = await fetch(new URL("./" + name, import.meta.url));
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.json();
}

async function loadGraph() {
  statusChip.classList.remove("ok", "bad");
  statusText.textContent = "Loading the graph into Relate…";
  const info = await engine.load();
  const [ver] = await Promise.all([engine.rows(Q.version)]);
  const relate = ver.find(r => r.name === "Relate");
  const nodes = (await engine.rows(Q.nodes))[0].nodes;
  const rels = (await engine.rows(Q.rels))[0].relationships;
  const db = (await engine.rows(Q.db))[0] || {};
  const tables = await engine.rows(Q.tables);
  const columns = await engine.rows(Q.columns);
  const links = await engine.rows(Q.links);
  const relEnds = await engine.rows(Q.relEnds);
  for (const t of tables) t.columns = columns.filter(c => c.table === t.name);
  const facts = { version: relate ? relate.versions[0] : "", nodes, rels, loadMs: info.wallMs, db, store: info.store };
  statusText.textContent = `Relate ${facts.version} running in your browser · ${fmtInt(nodes)} nodes · `
    + `${fmtInt(rels)} relationships · loaded in ${(info.wallMs / 1000).toFixed(1)} s`;
  statusChip.classList.add("ok");
  return { facts, tables, columns, links, relEnds, model: null };
}

/** What the query analyser needs, read from the live graph at load time. */
const model = () => S.model || (S.model = buildModel(S));

async function start() {
  try {
    const [queries, meta] = await Promise.all([fetchJson("queries.json"), fetchJson("meta.json")]);
    const g = await loadGraph();
    S = { ...g, queries, meta };
    window.demoNav.ready();
    window.demoNav.onChange(showStep);
    window.__demo = { engine, state: () => S, ready: true, plan: (cypher, res) => planTrace(cleanCypher(cypher), model(), res) };
  } catch (e) {
    console.warn("sql-to-graph demo:", e);
    window.demoFatal("The Relate engine did not start (" + e.message + ").");
    window.__demo = { ready: false, error: String(e.message) };
  }
}

// ---------- Shared pieces ----------

function caption(title, text, facts, extra) {
  return el("div", { class: "caption" },
    el("h2", {}, title),
    text ? el("p", {}, text) : null,
    facts || extra ? el("div", { class: "facts-row" },
      facts ? el("div", { class: "facts" }, facts.map(([k, v]) => el("span", {}, k + " ", el("b", {}, v)))) : null,
      extra || null) : null);
}

const declaredCount = () => S.links.filter(l => l.type === "REFERENCES").length;
const linkKey = (ft, fc, tt, tc) => `${ft}.${fc}>${tt}.${tc}`;
const query = file => S.queries.queries.find(q => q.file.endsWith(file));

function keyColumns() {
  const s = new Set();
  for (const l of S.links) { s.add(l.from_table + "." + l.from_col); s.add(l.to_table + "." + l.to_col); }
  for (const [a, b, c, d] of S.meta.answer_key.foreign_keys) { s.add(a + "." + b); s.add(c + "." + d); }
  return s;
}

function graphLinks({ withCandidates = true, withMissed = false } = {}) {
  const out = [];
  const missed = withMissed ? scoreAgainstKey().missed : [];
  const missedKeys = new Set(missed.map(m => linkKey(...m)));
  for (const l of S.links) {
    const kind = KIND[l.type];
    if (kind === "candidate" && !withCandidates) continue;
    const k = linkKey(l.from_table, l.from_col, l.to_table, l.to_col);
    if (missedKeys.has(k)) continue;   // drawn below as a missed key
    out.push({
      kind, from: [l.from_table, l.from_col], to: [l.to_table, l.to_col], data: l,
      label: fmtNum(l.confidence, "FLOAT"),
      aria: `${l.from_table}.${l.from_col} to ${l.to_table}.${l.to_col}, ${kind}, confidence ${fmtNum(l.confidence, "FLOAT")}. Show evidence.`,
    });
  }
  for (const m of missed) {
    out.push({
      kind: "missed", from: [m[0], m[1]], to: [m[2], m[3]], data: null, missed: m, label: "missed",
      aria: `${m[0]}.${m[1]} to ${m[2]}.${m[3]}, a real key the tool did not infer. Show why.`,
    });
  }
  return out;
}

function scoreAgainstKey() {
  const truth = S.meta.answer_key.foreign_keys;
  const tset = new Set(truth.map(k => linkKey(...k)));
  const inferred = S.links.filter(l => l.type !== "CANDIDATE_REFERENCES");
  const iset = new Set(inferred.map(l => linkKey(l.from_table, l.from_col, l.to_table, l.to_col)));
  return {
    expected: truth.length,
    recovered: [...iset].filter(k => tset.has(k)).length,
    falsePositives: inferred.filter(l => !tset.has(linkKey(l.from_table, l.from_col, l.to_table, l.to_col))),
    missed: truth.filter(k => !iset.has(linkKey(...k))),
    review: S.links.filter(l => l.type === "CANDIDATE_REFERENCES"),
  };
}

// Light syntax tint for the read-only code panels. Text content is unchanged.
const KW = new Set(("MATCH OPTIONAL WHERE RETURN WITH ORDER BY LIMIT SKIP AS DESC ASC DISTINCT CALL YIELD UNWIND CASE WHEN THEN ELSE END IN AND OR NOT "
  + "SELECT FROM JOIN ON GROUP").split(" "));
function tint(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/(\/\/[^\n]*)|('[^'\n]*'|"[^"\n]*")|(:[A-Za-z_]\w*)|\b([A-Z]{2,})\b/g)) {
    const [tok, com, str, label, word] = m;
    const cls = com ? "t-com" : str ? "t-str" : label ? "t-type" : KW.has(word) ? "t-kw" : null;
    if (!cls) continue;
    out.push(text.slice(last, m.index), el("span", { class: cls }, tok));
    last = m.index + tok.length;
  }
  out.push(text.slice(last));
  return out;
}

function legend(items) {
  const parts = {
    inferred: [el("span", { class: "sw inf" }), "inferred (confidence)"],
    candidate: [el("span", { class: "sw cand" }), "candidate, for review"],
    missed: [el("span", { class: "sw miss" }), "real key, not inferred"],
    keyish: [el("span", { class: "box keyish" }), "looks like a key, nothing says so"],
  };
  return el("div", { class: "legend" }, items.map(i => el("span", {}, ...parts[i])));
}

function schemaBlock(opts) {
  const svg = el("svg", { role: "group", "aria-label": opts.aria || "Schema graph" });
  const wrap = el("div", { class: "graph-wrap" }, svg);
  if (opts.height) wrap.style.cssText = `flex: 0 0 auto; height: ${opts.height}; min-height: 0`;
  const holder = { svg, wrap, r: null };
  // Render once attached, so SVG lengths can be measured.
  holder.render = () => { holder.r = renderSchema(svg, S.tables, opts); return holder.r; };
  return holder;
}

function setLinkState(r, pred, cls) {
  for (const o of r.links) {
    const on = pred(o);
    o.g.classList.toggle(cls, on);
    if (o.lblHolder) o.lblHolder.classList.toggle(cls, on);
  }
}

// ---------- Steps ----------

const STEPS = { 1: step1, 2: step2, 3: step3, 4: step4, 5: step5, 6: step6, 7: step7 };

function showStep(n) {
  if (!S) return;
  cleanup(); cleanup = () => {};
  const my = ++token;
  stageView.replaceChildren();
  if (n === 8) fillTakeaway();
  if (!STEPS[n]) return;   // steps 0 and 8 are static HTML in the page
  stageView.dataset.step = n;
  const title = document.querySelector(`#steps .step[data-step="${n}"] .title`);
  stageView.append(el("p", { class: "eyebrow" }, `Step ${n} of ${Object.keys(STEPS).length}` + (title ? ` · ${title.textContent}` : "")));
  STEPS[n](my);
}

/** Step 8's numbers: the same scoring as step 4 and the same counts as the status chip. */
function fillTakeaway() {
  const s = scoreAgainstKey();
  const v = {
    recovered: fmtInt(s.recovered), expected: fmtInt(s.expected), false_positives: fmtInt(s.falsePositives.length),
    review: fmtInt(s.review.length), missed: fmtInt(s.missed.length),
    nodes: fmtInt(S.facts.nodes), rels: fmtInt(S.facts.rels), load: `${(S.facts.loadMs / 1000).toFixed(1)} s`,
  };
  for (const node of document.querySelectorAll("#stage-takeaway [data-stat]")) node.textContent = v[node.dataset.stat];
  document.getElementById("tk-note").textContent =
    "Measured in this tab just now. The scoring is step 4's, and the counts and load time match the status chip.";
  document.getElementById("stage-takeaway").classList.add("live");
}

function step1() {
  const total = S.tables.reduce((s, t) => s + t.rows, 0);
  const g = schemaBlock({ mode: "rows", aria: "Tables in the legacy database, with row counts" });
  stageView.append(
    caption(`${S.tables.length} tables and ${fmtInt(total)} rows, and the schema doesn't say how they connect.`,
      "Each box is a table in a fictitious music database, read from the Relate graph. The bar is its row count on a log scale.",
      [["Tables", fmtInt(S.tables.length)], ["Rows", fmtInt(total)], ["Declared foreign keys", fmtInt(declaredCount())]]),
    g.wrap);
  g.render();
}

function step2() {
  const cols = S.tables.flatMap(t => t.columns);
  const keyish = cols.filter(looksLikeKey);
  const named = keyish.filter(c => c.name.includes("_")).map(c => c.name);
  const g = schemaBlock({ mode: "columns", highlightKeyish: true, aria: "Tables and their columns" });
  stageView.append(
    caption(`${fmtInt(cols.length)} columns, and ${plural(keyish.length, "looks", "look")} like a key without being declared as one.`,
      `Where is the data and what is the real id? Good question. `
      + (named.length ? `Names like ${named.slice(0, 3).join(", ")} are only a hint. ` : "")
      + `The magic is in the next step, which checks the values themselves and gives each link a confidence you can trust.`,
      [["Tables", fmtInt(S.tables.length)], ["Columns", fmtInt(cols.length)], ["Look like keys", fmtInt(keyish.length)], ["Declared foreign keys", fmtInt(declaredCount())]],
      legend(["keyish"])),
    g.wrap);
  g.render();
}

const HINT = "Click a link to see why it was inferred, or click a table to highlight its links.";
function evidencePanel(defaultContent) {
  const body = el("div", {});
  const panel = el("div", { class: "panel evidence-panel", "aria-live": "polite" }, body);
  const reset = () => body.replaceChildren(...(defaultContent ? defaultContent() : [el("p", { class: "empty" }, HINT)]));
  reset();
  return { panel, body, reset };
}

async function showEvidence(my, body, link) {
  const [ft, fc] = link.from, [tt, tc] = link.to;
  body.replaceChildren(el("p", { class: "empty" }, "Reading the scores from the graph…"));
  const res = await engine.query(Q.evidence, { table: ft, column: fc });
  if (my !== token) return;
  if (res.error) { body.replaceChildren(el("p", { class: "empty" }, "The engine said: " + res.error)); return; }
  const types = Object.fromEntries(res.columns.map((c, i) => [c, res.columnTypes[i]]));
  const f = (row, k) => fmtNum(row[k], types[k]);
  const row = res.rows.find(r => r.to_table === tt && r.to_column === tc);
  const items = [];
  const dl = pairs => el("dl", { class: "evidence" }, pairs.flatMap(([k, v, cls, field]) => [el("dt", {}, k), el("dd", { class: cls || "", "data-field": field || "" }, v)]));
  if (row) {
    items.push(el("div", { class: "panel-head" },
      el("h3", {}, `${ft}.${fc} → ${tt}.${tc}`),
      el("span", { class: "meta" }, `read from the graph in ${fmtMs(res.ms)}`)));
    if (link.kind === "missed") items.push(el("p", { class: "empty" }, "This key is in the answer key. The tool didn't infer it and put it on the review list instead."));
    items.push(dl([
      ["Status", row.status, "", "status"],
      ["Confidence", f(row, "confidence"), "", "confidence"],
      ["Name score", f(row, "name_score"), "", "name_score"],
      ["Containment", `${f(row, "containment")} (${Math.round(row.containment * 100)}% of values found)`, "", "containment"],
      ["Distinct values checked", f(row, "distinct_checked"), "", "distinct_checked"],
      ["Orphan rows", f(row, "orphans"), "", "orphans"],
      ["Reason", row.reason, "reason", "reason"],
      ["Row relationship", `(:${ft})-[:${row.graph_rel_type}]->(:${tt})`, "mono", "graph_rel_type"],
    ]));
  } else {
    items.push(el("div", { class: "panel-head" },
      el("h3", {}, `${ft}.${fc} → ${tt}.${tc}`),
      el("span", { class: "meta" }, `read from the graph in ${fmtMs(res.ms)}`)));
    items.push(el("p", { class: "empty" }, "This key is in the answer key, but the graph has no inferred link for it."));
    for (const r of res.rows) {
      items.push(dl([
        ["What the graph has", `${r.status} → ${r.to_table}.${r.to_column}`, "", "status"],
        ["Best guess", r.to_table === tt && r.to_column === tc ? "right" : `wrong, the real target is ${tt}.${tc}`, "", "guess"],
        ["Confidence", f(r, "confidence"), "", "confidence"],
        ["Distinct values checked", f(r, "distinct_checked"), "", "distinct_checked"],
        ["Reason", r.reason, "reason", "reason"],
      ]));
    }
  }
  body.replaceChildren(...items);
}

function interactiveSchema(my, { withMissed, defaultContent }) {
  const ev = evidencePanel(defaultContent);
  let selTable = null;
  const g = schemaBlock({
    mode: "keys", keyCols: keyColumns(), aria: "Schema graph with inferred links",
    links: graphLinks({ withMissed }),
    onLink: (link, node) => {
      selTable = null;
      for (const c of g.r.cards) c.classList.remove("sel", "dim");
      setLinkState(g.r, o => o.g === node, "sel");
      setLinkState(g.r, () => false, "dim");
      showEvidence(my, ev.body, link);
    },
    onTable: (name, node) => {
      selTable = selTable === name ? null : name;
      const touches = o => o.link.from[0] === name || o.link.to[0] === name;
      const near = new Set([name]);
      for (const o of g.r.links) if (touches(o)) { near.add(o.link.from[0]); near.add(o.link.to[0]); }
      for (const c of g.r.cards) {
        c.classList.toggle("sel", selTable !== null && c === node);
        c.classList.toggle("dim", selTable !== null && !near.has(c.dataset.table));
      }
      setLinkState(g.r, o => selTable !== null && !touches(o), "dim");
      setLinkState(g.r, () => false, "sel");
      if (selTable) {
        const mine = g.r.links.filter(touches);
        ev.body.replaceChildren(el("p", { class: "empty" },
          `${name}: ${plural(mine.filter(o => o.link.kind === "inferred").length, "inferred link")}, `
          + `${plural(mine.filter(o => o.link.kind === "candidate").length, "candidate")}`
          + (withMissed ? `, ${plural(mine.filter(o => o.link.kind === "missed").length, "missed key")}` : "")
          + ". Click a link for its evidence, or the table again to show all."));
      } else ev.reset();
    },
  });
  return { g, ev };
}

function step3(my) {
  const inferred = S.links.filter(l => l.type === "INFERRED_REFERENCES");
  const cands = S.links.filter(l => l.type === "CANDIDATE_REFERENCES");
  const { g, ev } = interactiveSchema(my, { withMissed: false });
  const replayBtn = el("button", { class: "btn small", type: "button" }, "Replay");
  stageView.append(
    caption(`${plural(inferred.length, "key")} inferred, ${plural(cands.length, "candidate")} left for review.`,
      "Solid links are INFERRED_REFERENCES, labelled with their confidence. The dashed ones are CANDIDATE_REFERENCES, which were too weak to accept.",
      [["Inferred", fmtInt(inferred.length)], ["Candidates", fmtInt(cands.length)], ["Declared", fmtInt(declaredCount())]],
      el("div", { class: "toolbar" }, legend(["inferred", "candidate"]), replayBtn)),
    g.wrap, ev.panel);
  const r = g.render();
  // Inferred links first, strongest first, then the candidates.
  const order = [...r.links].sort((a, b) => (a.link.kind === "candidate") - (b.link.kind === "candidate"));
  let cancel = drawIn(order, 250);
  replayBtn.addEventListener("click", () => { cancel(); cancel = drawIn(order, 250); });
  cleanup = () => cancel();
}

function step4(my) {
  const s = scoreAgainstKey();
  const missedContent = () => [
    el("div", { class: "panel-head" }, el("h3", {}, `Missed: ${plural(s.missed.length, "key")}`), el("span", { class: "meta" }, HINT)),
    el("ul", { class: "missed-list" }, s.missed.map(m => {
      const c = S.links.find(l => l.from_table === m[0] && l.from_col === m[1]);
      return el("li", {},
        el("span", { class: "k" }, `${m[0]}.${m[1]} → ${m[2]}.${m[3]}`), " ",
        el("span", { class: "why" }, c
          ? `Filed for review. Best guess ${c.to_table}.${c.to_col} (${c.to_table === m[2] && c.to_col === m[3] ? "right" : "wrong"}), confidence ${fmtNum(c.confidence, "FLOAT")}. Reason: ${(c.reason || "").split(";")[0]}.`
          : "Not in the graph."));
    }))];
  const { g, ev } = interactiveSchema(my, { withMissed: true, defaultContent: s.missed.length ? missedContent : null });
  const missedFlagged = s.missed.filter(m => S.links.some(l => l.from_table === m[0] && l.from_col === m[1])).length;
  const board = el("div", { class: "scoreboard" },
    el("div", { class: "score good" }, el("div", { class: "n", "data-field": "recovered" }, fmtInt(s.recovered), el("small", {}, ` of ${fmtInt(s.expected)}`)), el("div", { class: "l" }, "real keys recovered")),
    el("div", { class: "score" + (s.falsePositives.length ? "" : " good") }, el("div", { class: "n", "data-field": "false_positives" }, fmtInt(s.falsePositives.length)), el("div", { class: "l" }, "wrong keys accepted")),
    el("div", { class: "score" }, el("div", { class: "n", "data-field": "review" }, fmtInt(s.review.length)), el("div", { class: "l" }, "weak guesses flagged for review")),
    el("div", { class: "score key" }, legend(["inferred", "candidate", "missed"])));
  stageView.append(
    caption(`Found ${fmtInt(s.recovered)} of the ${fmtInt(s.expected)} real keys and accepted ${s.falsePositives.length ? fmtInt(s.falsePositives.length) + " wrong" : "none that were wrong"}.`,
      `To test the tool I took a database whose keys are known, renamed some columns and removed every declared key. Then I compared what the tool found with the original schema. `
      + (s.missed.length
        ? (missedFlagged === s.missed.length
            ? `The ${fmtInt(s.missed.length)} it missed were too uncertain to accept so they sit among the ${fmtInt(s.review.length)} weak guesses flagged for a person to review.`
            : `It missed ${fmtInt(s.missed.length)} and flagged ${fmtInt(s.review.length)} weak guesses for a person to review.`)
        : `It also flagged ${fmtInt(s.review.length)} weak guesses for a person to review.`)),
    board,
    g.wrap,
    ev.panel);
  g.render();
}

function pathTables(cypher) {
  const m = /MATCH\s+([^\n]+)/.exec(cypher);
  return m ? [...m[1].matchAll(/\(\w*:(\w+)\)/g)].map(x => x[1]) : [];
}
function sqlFromComments(text) {
  const lines = text.split("\n");
  const i = lines.findIndex(l => /SQL:\s*$/.test(l));
  if (i < 0) return "";
  const out = [];
  for (const l of lines.slice(i + 1)) { if (!/^\/\/\s{2,}/.test(l)) break; out.push(l.replace(/^\/\/\s{3}/, "")); }
  return out.join("\n");
}

async function step5(my) {
  const q = query("04-customer-genres.cypher");
  const path = pathTables(q.cypher);
  const pairs = new Set(path.slice(1).map((t, i) => path[i] + ">" + t).concat(path.slice(1).map((t, i) => t + ">" + path[i])));
  const onPath = l => pairs.has(l.from[0] + ">" + l.to[0]);
  const links = graphLinks({ withCandidates: false }).map(l => ({ ...l, label: null }));
  const relTypes = path.slice(1).map((t, i) => links.find(l => onPath(l) && [l.from[0], l.to[0]].sort().join() === [path[i], t].sort().join())).filter(Boolean).map(l => l.data.graph_rel_type);
  const g = schemaBlock({ mode: "keys", keyCols: keyColumns(), links, view: [46, 227, 1184, 283], height: "clamp(180px, 28vh, 290px)", aria: "The path from Customer to Genre" });
  const results = el("div", {}, el("p", { class: "result-meta" }, "Running the query…"));
  const meta5 = el("span", { class: "result-meta", "data-field": "meta" });
  const sql = sqlFromComments(q.text);
  stageView.append(
    caption(`A path through ${path.length} tables.`,
      [`${path.join(" → ")}, along ${relTypes.join(", ")}. All of these keys were `, el("strong", { class: "stress" }, "inferred"), ", since the database declares none of them."]),
    g.wrap,
    el("div", { class: "s5" },
      el("div", {},
        el("div", {}, el("p", { class: "codebox-title" }, `SQL (from the comment in ${q.file})`), el("pre", { class: "codebox" }, tint(sql))),
        el("div", {}, el("p", { class: "codebox-title" }, "Cypher"), el("pre", { class: "codebox" }, tint(q.cypher)))),
      el("div", {}, el("div", { class: "codebox-title row" }, el("span", {}, "Result, run in your browser"), meta5), results)));
  const r = g.render();
  // The path lights hop by hop, as the pattern reads, then the result appears.
  const tracer = makeTracer(r, g.svg);
  cleanup = () => tracer.clear();
  const res = await engine.query(q.cypher);
  if (my !== token) return;
  meta5.textContent = `${plural(res.rows.length, "row")} in ${fmtMs(res.ms)}`;
  if (res.error) { results.replaceChildren(el("div", { class: "errbox" }, el("pre", {}, res.error))); return; }
  const table = resultTable(res, { compact: true });
  table.classList.add("rows-pending");
  results.replaceChildren(scrollHints(table));
  tracer.play(planTrace(q.cypher, model(), res), { onSettle: () => revealRows(table) });
}

/** Fade result rows in, one after another. */
function revealRows(wrap) {
  wrap.querySelectorAll("tbody tr").forEach((tr, i) => tr.style.setProperty("--i", Math.min(i, 14)));
  wrap.classList.remove("rows-pending");
  wrap.classList.add("rows-in");
}

async function step6(my) {
  const q = query("05-delete-impact.cypher");
  const idm = /CustomerId:\s*(\d+)/.exec(q.cypher);
  const id = idm ? Number(idm[1]) : 5;
  const graphBox = el("div", { class: "graph-wrap" }, el("p", { class: "result-meta" }, "Running the query…"));
  const side = el("div", { class: "s6-side" }, el("p", { class: "result-meta" }, "Running the query…"));
  const head = el("div", {});
  stageView.append(head, el("div", { class: "rowgraph" }, graphBox, side));
  head.append(caption(`Before you delete customer ${id}`, "Reading its dependent rows from the graph…"));
  const center = (await engine.rows(Q.customer, { id }))[0];
  const deps = await engine.query(Q.dependents, { id });
  const summary = await engine.query(q.cypher);
  if (my !== token) return;
  if (!center || deps.error) { graphBox.replaceChildren(el("p", { class: "result-meta" }, "Customer not found: " + (deps.error || id))); return; }
  // Keep one row per node at its shortest hop.
  const seen = new Set(), rows = [];
  for (const r of deps.rows) if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
  const total = rows.length;
  const name = [center.props.FirstName, center.props.LastName].filter(Boolean).join(" ");
  head.replaceChildren(caption(`Customer ${id} has ${plural(total, "row")} that depend on it.`,
    `${name ? name + ", " : ""}${center.props.City || ""}${center.props.Country ? ", " + center.props.Country : ""}. Delete it and these rows are left pointing at nothing. The query walks back along the inferred keys. Hover a row to see it.`,
    summary.error ? null : summary.rows.map(r => [`Hop ${r.hops}: ${r.table}`, fmtInt(r.rows)])));
  drawRowGraph(graphBox, center, rows, id);
  side.replaceChildren(
    el("div", { class: "s6-block" },
      el("div", { class: "codebox-title row" }, el("span", {}, "Result, run in your browser"),
        el("span", { class: "result-meta", "data-field": "meta" }, `${plural(summary.rows.length, "row")} in ${fmtMs(summary.ms)}`)),
      summary.error ? el("div", { class: "errbox" }, el("pre", {}, summary.error)) : scrollHints(resultTable(summary, { compact: true }))),
    el("div", { class: "s6-block" },
      el("p", { class: "codebox-title" }, q.file),
      el("pre", { class: "codebox" }, tint(q.cypher))));
}

function drawRowGraph(box, center, rows, id) {
  const CAP = 60;
  const W = 640, H = 600, cx = W / 2, cy = H / 2;
  const R = { 1: 135, 2: 260, 3: 285 };
  const byHop = {};
  for (const r of rows) (byHop[r.hops] = byHop[r.hops] || []).push(r);
  const shown = new Map([[center.id, { x: cx, y: cy }]]);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": `Customer ${id} and the rows that depend on it` });
  const tip = el("div", { class: "tip", hidden: true });
  const edges = el("g"), nodes = el("g");
  for (const h of Object.keys(R)) if (byHop[h]) svg.append(el("circle", { class: "ring", cx, cy, r: R[h] }));
  svg.append(edges, nodes);
  let notes = [];
  // Hop 1 spreads evenly; each later hop sits in its parent's slice of the circle.
  const slices = new Map([[center.id, [-Math.PI / 2, 1.5 * Math.PI]]]);
  for (const h of Object.keys(byHop).map(Number).sort()) {
    const ring = byHop[h];
    const visible = ring.filter(r => shown.has(r.parent)).slice(0, CAP);
    if (visible.length < ring.length) notes.push(`showing ${fmtInt(visible.length)} of ${fmtInt(ring.length)} ${ring[0].label} rows`);
    const byParent = new Map();
    for (const r of visible) { if (!byParent.has(r.parent)) byParent.set(r.parent, []); byParent.get(r.parent).push(r); }
    // Each parent's slice is split among its children in proportion to their own child counts (at least 1).
    const weight = r => 1 + (byHop[h + 1] || []).filter(x => x.parent === r.id).length;
    for (const [pid, kids] of byParent) {
      const [a0, a1] = slices.get(pid) || [0, 2 * Math.PI];
      const tot = kids.reduce((s, k) => s + (h === 1 ? weight(k) : 1), 0);
      let a = a0;
      for (const k of kids) {
        const span = (a1 - a0) * (h === 1 ? weight(k) : 1) / tot;
        const ang = a + span / 2;
        slices.set(k.id, [a, a + span]);
        a += span;
        const p = { x: cx + R[Math.min(h, 3)] * Math.cos(ang), y: cy + R[Math.min(h, 3)] * Math.sin(ang), ang };
        shown.set(k.id, p);
        const pp = shown.get(pid);
        edges.append(el("line", { class: "redge h" + h, x1: pp.x, y1: pp.y, x2: p.x, y2: p.y }));
        nodes.append(rowNode(k, p, h));
      }
    }
  }
  const c = el("g", { class: "rnode center", tabindex: "0", role: "img", "aria-label": `Customer ${id}` },
    el("circle", { cx, cy, r: 30 }),
    el("text", { class: "rlabel center", x: cx, y: cy + 5, "text-anchor": "middle" }, "Customer " + id));
  hookTip(c, "Customer", center.props, { x: cx, y: cy });
  c.querySelector("text").setAttribute("y", cy + 50);
  nodes.append(c);
  box.replaceChildren(svg, tip);
  if (notes.length) box.append(el("p", { class: "result-meta", style: "position:absolute;left:4px;bottom:0" }, notes.join("; ")));

  function rowNode(r, p, h) {
    const keyName = Object.keys(r.props).find(k => k === r.label + "Id") || Object.keys(r.props)[0];
    const label = `${r.label} ${r.props[keyName]}`;
    const g = el("g", { class: "rnode h" + h, tabindex: "0", role: "img", "aria-label": `${label}, hop ${h} via ${r.via}` },
      el("circle", { cx: p.x, cy: p.y, r: h === 1 ? 15 : 8 }));
    if (h === 1) {
      const out = 30, tx = p.x + out * Math.cos(p.ang), ty = p.y + out * Math.sin(p.ang);
      g.append(el("text", { class: "rlabel", x: tx, y: ty + 5, "text-anchor": Math.cos(p.ang) > 0.3 ? "start" : Math.cos(p.ang) < -0.3 ? "end" : "middle" }, label));
    }
    hookTip(g, label, r.props, p);
    return g;
  }
  function hookTip(g, title, props, p) {
    const show = () => {
      const ents = Object.entries(props).slice(0, 12);
      tip.replaceChildren(el("h4", {}, title), el("table", {}, ents.map(([k, v]) => el("tr", {}, el("td", {}, k), el("td", {}, showValue(v))))));
      tip.hidden = false;
      const rect = svg.getBoundingClientRect(), boxRect = box.getBoundingClientRect();
      const sx = rect.width / W, sy = rect.height / H, s = Math.min(sx, sy);
      const ox = rect.left - boxRect.left + (rect.width - W * s) / 2, oy = rect.top - boxRect.top + (rect.height - H * s) / 2;
      let x = ox + p.x * s + 14, y = oy + p.y * s + 14;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      if (x + tw > box.clientWidth) x = ox + p.x * s - tw - 14;
      if (y + th > box.clientHeight) y = Math.max(0, box.clientHeight - th);
      tip.style.left = Math.max(0, x) + "px"; tip.style.top = y + "px";
    };
    const hide = () => { tip.hidden = true; };
    g.addEventListener("mouseenter", show); g.addEventListener("mouseleave", hide);
    g.addEventListener("focus", show); g.addEventListener("blur", hide);
  }
}

// Step 7's questions, keyed by query file. The wording says what each query returns.
const QUESTIONS = {
  "02-inferred-keys-with-evidence": { stack: 0, q: "Which keys were inferred, and why?" },
  "03-needs-review": { stack: 0, q: "What should a person check first?" },
  "04-customer-genres": { stack: 1, q: "Which genres does each country spend on?" },
  "05-delete-impact": { stack: 1, q: "What depends on customer 5?" },
  "06-join-path": { stack: 1, q: "How do I join Customer to Genre?" },
  "AGENTS.md": { stack: 0, q: "Which tables depend on Track?" },
};
const STACKS = ["Understand the schema", "Use the graph"];
const FIRST_QUESTION = "06-join-path";   // what step 7 runs when you first arrive

function step7Links() {
  return graphLinks({ withCandidates: true }).map(l => ({
    ...l, label: null,
    aria: `${l.from.join(".")} to ${l.to.join(".")}, ${l.kind}${l.data ? ", becomes " + l.data.graph_rel_type : ""}`,
  }));
}

/** The words under the picture: what is highlighted, and that it is slowed down. */
function traceCaption(plan, res, animated) {
  if (!plan.mapped) return "Nothing in this query maps onto the schema picture, so nothing is highlighted.";
  const kinds = [];
  if (plan.final.cards.size) kinds.push("tables");
  if (plan.final.cols.size) kinds.push("columns");
  if (plan.final.links.size) kinds.push("links");
  const what = kinds.length > 1 ? kinds.slice(0, -1).join(", ") + " and " + kinds.at(-1) : kinds[0];
  let text = plan.resultOnly
    ? `Highlighted: the ${what} named in the result.`
    : `Highlighted: the ${what} this query's pattern names`
      + (plan.hopsFromResult ? ", with the hops read from its result" : "")
      + (plan.tiered ? ". The ones its result names are strongest." : ".");
  text += animated ? ` Slowed down so you can see it; the query took ${fmtMs(res.ms)}.` : ` The query took ${fmtMs(res.ms)}.`;
  return text;
}

function step7(my) {
  const presets = [
    ...S.queries.queries.map(q => {
      const key = q.file.replace(/^queries\//, "").replace(/\.cypher$/, "");
      return { key, src: q.file.replace(/^queries\//, ""), cypher: q.cypher, fallback: (q.text.split("\n")[0] || "").replace(/^\/\/\s*/, "") };
    }),
    ...S.queries.extra.map(x => ({ key: x.file, src: `from ${x.file}`, cypher: x.cypher, fallback: x.title })),
  ];
  // Six questions, three to a stack. Query files without a question here are not shown.
  for (let i = presets.length - 1; i >= 0; i--) if (!QUESTIONS[presets[i].key]) presets.splice(i, 1);
  for (const p of presets) Object.assign(p, QUESTIONS[p.key]);
  if (consoleState.text === null) {
    const first = presets.find(p => p.key === FIRST_QUESTION) || presets[0];
    consoleState.text = first.cypher; consoleState.preset = first.key;
  }

  const ta = el("textarea", { class: "editor", id: "s7-cypher", spellcheck: "false", "aria-label": "Cypher query", "aria-keyshortcuts": "Control+Enter Meta+Enter", rows: 5 });
  ta.value = consoleState.text;
  const runBtn = el("button", { class: "btn primary", type: "button", title: "Ctrl+Enter or Cmd+Enter" }, "Run");
  const resetBtn = el("button", { class: "btn", type: "button" }, "Reset graph");
  const replayBtn = el("button", { class: "btn", type: "button", hidden: true }, "Replay");
  const meta = el("span", { class: "meta-chip", "data-field": "meta", "aria-live": "polite" }, "");
  const srcNote = el("span", { class: "src-note", "data-field": "src" }, "");
  const showSrc = () => { const p = presets.find(x => x.key === consoleState.preset); srcNote.textContent = p ? p.src : "your own query"; };
  const out = el("div", { class: "console-out" });
  const capText = el("span", { class: "trace-text", "data-field": "trace" });
  const cap = el("p", { class: "trace-cap", hidden: true }, capText);
  // The editor scrolls inside its box: a fade at the bottom edge says there is more.
  const edBox = el("div", { class: "editor-box" }, ta);
  const edFade = () => edBox.classList.toggle("more", ta.scrollHeight - ta.scrollTop - ta.clientHeight > 2);
  ta.addEventListener("scroll", edFade);

  const cards = presets.map(p => {
    const b = el("button", { class: "qcard", type: "button", "aria-pressed": String(p.key === consoleState.preset), "data-preset": p.key, title: p.src },
      el("span", { class: "q" }, p.q));
    b.addEventListener("click", () => {
      ta.value = p.cypher; consoleState.text = ta.value; consoleState.preset = p.key;
      ta.scrollTop = 0; edFade();
      markSelected();
      run();
      // On narrow screens the picture can be below the fold: bring it into view.
      const box = g.wrap.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight) g.wrap.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    });
    return b;
  });
  const markSelected = () => { cards.forEach((b, i) => b.setAttribute("aria-pressed", String(presets[i].key === consoleState.preset))); showSrc(); };
  const stacks = el("div", { class: "qstacks", role: "group", "aria-label": "Example questions" },
    STACKS.map((title, si) => {
      const id = "qstack-" + si;
      return el("section", { class: "qstack", "aria-labelledby": id },
        el("h3", { class: "s7-label", id }, title),
        el("div", { class: "qlist" }, cards.filter((_, i) => presets[i].stack === si)));
    }));

  const g = schemaBlock({ mode: "keys", keyCols: keyColumns(), links: step7Links(), traceable: true, inert: true, pad: 8,
    aria: "Schema graph. After each run it highlights the tables, columns and links the query touched." });
  // One grid: the two question stacks and the editor in three equal columns, then the run
  // toolbar (with the words that say what is lit), the picture and the results, all full width.
  const s7 = el("div", { class: "s7" },
    el("div", { class: "s7-top" }, stacks,
      el("section", { class: "s7-editor", "aria-labelledby": "s7-ed-label" },
        el("h3", { class: "s7-label", id: "s7-ed-label" }, el("label", { for: "s7-cypher" }, "Cypher"), srcNote,
          el("span", { class: "note keys" }, "Ctrl+Enter or Cmd+Enter runs")),
        edBox)),
    el("div", { class: "runbar" }, runBtn, resetBtn, replayBtn, meta, cap),
    el("div", { class: "s7-graph" }, g.wrap),
    el("div", { class: "s7-results" }, out));

  ta.addEventListener("input", () => {
    consoleState.text = ta.value;
    edFade();
    const p = presets.find(x => x.key === consoleState.preset);
    if (p && ta.value !== p.cypher) { consoleState.preset = null; markSelected(); }
  });
  ta.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
  runBtn.addEventListener("click", () => run());
  let tracer = null, plan = null, seq = 0;
  replayBtn.addEventListener("click", () => {
    if (!plan || !consoleState.result) return;
    const table = out.querySelector(".table-wrap");
    if (table) { table.classList.remove("rows-in"); table.classList.add("rows-pending"); }
    tracer.play(plan, { onSettle: () => table && revealRows(table) });
  });
  resetBtn.addEventListener("click", async () => {
    seq++;
    resetBtn.disabled = runBtn.disabled = true;
    tracer.clear(); plan = null; cap.hidden = true; replayBtn.hidden = true;
    meta.textContent = "Reloading the graph…";
    try {
      const fresh = await loadGraph();
      Object.assign(S, fresh);
      if (my !== token) return;
      drawGraph();
      meta.textContent = `Graph reloaded: ${fmtInt(S.facts.nodes)} nodes, ${fmtInt(S.facts.rels)} relationships.`;
    } catch (e) { window.demoFatal("The Relate engine did not restart (" + e.message + ")."); }
    resetBtn.disabled = runBtn.disabled = false;
  });

  async function run() {
    const mine = ++seq;
    const cypher = cleanCypher(ta.value);
    if (!cypher) { meta.textContent = "Type a Cypher statement first."; return; }
    tracer.clear(); plan = null;
    capText.textContent = ""; replayBtn.hidden = true;
    meta.textContent = "Running…";
    let res;
    try { res = await engine.query(cypher); }
    catch (e) { res = { error: "The engine stopped: " + e.message + ". Press Reset graph to start it again.", rows: [], columns: [], ms: 0 }; }
    if (my !== token || mine !== seq) return;
    consoleState.result = res; consoleState.ran = cypher;
    renderResult(res, true);
  }
  function renderResult(res, animate) {
    if (res.error) {
      tracer.clear(); plan = null; cap.hidden = true; replayBtn.hidden = true;
      out.replaceChildren(el("div", { class: "errbox", role: "alert" }, el("p", {}, "The engine returned an error:"), el("pre", { "data-field": "error" }, res.error)));
      meta.textContent = `Error after ${fmtMs(res.ms)}`;
      return;
    }
    const st = res.stats || {};
    const writes = [["nodes_created", "node", "created"], ["nodes_deleted", "node", "deleted"], ["relationships_created", "relationship", "created"],
      ["relationships_deleted", "relationship", "deleted"], ["properties_set", "property", "set", "properties"]]
      .filter(([k]) => st[k]).map(([k, one, verb, many]) => `${plural(st[k], one, many)} ${verb}`);
    const table = res.columns.length ? el("div", { class: "console-results table-wrap" }, resultTable(res).firstChild) : null;
    out.replaceChildren(table ? scrollHints(table) : el("p", { class: "result-meta" }, "No rows returned."));
    meta.textContent = `${plural(res.rows.length, "row")} in ${fmtMs(res.ms)}` + (res.rows.length > 500 ? ", first 500 shown" : "") + (writes.length ? ` · ${writes.join(", ")}` : "");
    plan = planTrace(consoleState.ran, model(), res);
    const moving = animate && plan.mapped && plan.steps.length > 0 && !reducedMotion();
    cap.hidden = false;
    cap.classList.toggle("quiet", !plan.mapped);
    capText.textContent = traceCaption(plan, res, moving);
    cap.title = capText.textContent;   // the line is clamped to two lines where the toolbar is narrow
    replayBtn.hidden = !(plan.mapped && plan.steps.length > 0) || reducedMotion();
    if (moving && table) table.classList.add("rows-pending");
    if (!moving) tracer.settle(plan);
    else tracer.play(plan, { onSettle: () => table && revealRows(table) });
  }
  function drawGraph() {
    g.render();
    tracer = makeTracer(g.r, g.svg);
  }

  stageView.append(
    caption("Ask the graph yourself", "This is your own copy of the graph, running in this tab, so you can write to it too. Reset graph puts it back."),
    s7);
  drawGraph();
  showSrc();

  // Fit the step to the pane: the picture as tall as it can be while the first result rows
  // (six on a tall screen, four or three on a shorter one) still show below it without scrolling.
  // The picture's frame spans the full width, so its edges line up with the rows above and below.
  const stage = stageView.parentElement;
  const fit = () => {
    edFade();
    if (innerWidth <= 900 || s7.clientWidth <= 860) { s7.style.height = ""; g.wrap.style.height = ""; return; }
    const cs = getComputedStyle(stage);
    const avail = Math.floor(stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - (s7.offsetTop - stageView.offsetTop));
    const gap = parseFloat(getComputedStyle(s7).rowGap) || 0;
    const rows = innerHeight >= 1000 ? 6 : innerHeight >= 800 ? 4 : 3;
    const results = 33 + rows * 33 + 2;   // header and rows as style.css draws them
    const vb = (g.svg.getAttribute("viewBox") || "0 0 1217 506").split(/\s+/).map(Number);
    const aspect = vb[2] / vb[3];
    const fixed = s7.querySelector(".s7-top").offsetHeight + s7.querySelector(".runbar").offsetHeight + 3 * gap;
    let h = Math.max(200, avail - fixed - results);
    h = Math.min(h, g.wrap.clientWidth / aspect);
    g.wrap.style.height = Math.floor(h + 2) + "px";
    s7.style.height = Math.max(520, avail) + "px";
  };
  const ro = new ResizeObserver(fit);
  ro.observe(stage);
  fit();
  cleanup = () => { ro.disconnect(); tracer.clear(); seq++; };

  if (consoleState.result) {
    consoleState.ran = consoleState.ran || cleanCypher(consoleState.text);
    renderResult(consoleState.result, false);
  } else run();
}

start();
