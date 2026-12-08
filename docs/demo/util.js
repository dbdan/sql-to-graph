const SVG = "http://www.w3.org/2000/svg";
const SVG_TAGS = new Set(["svg", "g", "rect", "path", "text", "tspan", "circle", "line", "defs", "marker", "title", "linearGradient", "stop"]);

/** Make an element. SVG tags get the SVG namespace. Children may be strings or nodes. */
export function el(tag, attrs = {}, ...children) {
  const n = SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "text") n.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : String(c));
  return n;
}

export const fmtInt = n => (typeof n === "number" ? n.toLocaleString("en-US") : String(n));

/** Format a value the way the CLI does: floats keep a decimal point. */
export function fmtNum(v, type) {
  if (typeof v !== "number") return String(v);
  if (type === "FLOAT" && Number.isInteger(v)) return v.toFixed(1);
  if (Number.isInteger(v)) return v.toLocaleString("en-US");
  return String(v);
}

export const fmtMs = ms => (ms < 10 ? ms.toFixed(1) : Math.round(ms).toLocaleString("en-US")) + " ms";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Show any engine value as short text. Whole nodes and relationships get a Cypher-like form. */
export function showValue(v, type) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return fmtNum(v, type);
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return "[" + v.map(x => showValue(x)).join(", ") + "]";
  if (v.kind === "node") return `(:${v.labels.join(":")} ${propsText(v.properties)})`;
  if (v.kind === "relationship") return `[:${v.type} ${propsText(v.properties)}]`;
  if (v.kind === "path") return "path";
  return propsText(v);
}
function propsText(p) {
  const ents = Object.entries(p || {});
  const shown = ents.slice(0, 6).map(([k, x]) => `${k}: ${typeof x === "string" ? JSON.stringify(x) : showValue(x)}`);
  return "{" + shown.join(", ") + (ents.length > 6 ? `, … ${ents.length - 6} more` : "") + "}";
}

/** A result table element from an engine result. */
export function resultTable(res, { maxRows = 500, compact = false } = {}) {
  const cols = res.columns;
  const types = res.columnTypes || [];
  const rows = res.rows.slice(0, maxRows);
  const table = el("table", { class: "result" + (compact ? " compact" : "") },
    el("thead", {}, el("tr", {}, cols.map(c => el("th", { scope: "col" }, c)))),
    el("tbody", {}, rows.map(r => el("tr", {}, cols.map((c, i) => {
      const v = r[c];
      return el("td", { class: typeof v === "number" ? "n-cell" : "" }, showValue(v, types[i]));
    })))));
  return el("div", { class: "table-wrap" }, table);
}
