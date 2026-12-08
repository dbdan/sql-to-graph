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

/** One table cell. Lists show as separate tokens; long text gets room to wrap. */
function cell(v, type) {
  if (Array.isArray(v) && v.length && v.every(x => x === null || typeof x !== "object" || x.kind === undefined)) {
    return el("td", { class: "list-cell" }, el("span", { class: "sr-only" }, "list: "),
      v.flatMap((x, i) => [el("span", { class: "tok" }, showValue(x)), i < v.length - 1 ? el("span", { class: "sr-only" }, ", ") : null]));
  }
  const text = showValue(v, type);
  if (typeof v !== "number" && text.length > 90) {
    // Long text shows two lines; the button opens the rest. The whole text is in the page either way.
    const td = el("td", { class: "long clamped" }, el("span", { class: "clip" }, text));
    const more = el("button", { class: "cell-more", type: "button", "aria-expanded": "false" }, "Show all");
    more.addEventListener("click", () => {
      const open = td.classList.toggle("clamped");
      more.setAttribute("aria-expanded", String(!open));
      more.textContent = open ? "Show all" : "Show less";
    });
    td.prepend(more);   // floats right, beside the clipped line
    return td;
  }
  return el("td", { class: typeof v === "number" ? "n-cell" : text.length > 48 ? "long" : "" }, text);
}

/** A result table element from an engine result. Number columns are right-aligned, header included. */
export function resultTable(res, { maxRows = 500, compact = false } = {}) {
  const cols = res.columns;
  const types = res.columnTypes || [];
  const rows = res.rows.slice(0, maxRows);
  const numeric = cols.map(c => rows.length > 0 && rows.every(r => r[c] === null || typeof r[c] === "number"));
  // Header names stay on one line (style.css); a wide result scrolls sideways instead.
  const head = c => c;
  const table = el("table", { class: "result" + (compact ? " compact" : "") },
    el("thead", {}, el("tr", {}, cols.map((c, i) => el("th", { scope: "col", class: numeric[i] ? "n-cell" : "" }, head(c))))),
    el("tbody", {}, rows.map(r => el("tr", {}, cols.map((c, i) => cell(r[c], types[i]))))));
  return el("div", { class: "table-wrap" }, table);
}

/**
 * Wrap a scrolling table so its edges show when there is more to see: a soft shade on the side
 * that can scroll. Returns the wrapper. The shades are drawn by style.css (.scroll-host).
 */
export function scrollHints(wrap) {
  const host = el("div", { class: "scroll-host" }, wrap, el("div", { class: "shade-b", "aria-hidden": "true" }));
  const update = () => {
    const x = wrap.scrollLeft, maxX = wrap.scrollWidth - wrap.clientWidth;
    const y = wrap.scrollTop, maxY = wrap.scrollHeight - wrap.clientHeight;
    host.classList.toggle("more-l", x > 1);
    host.classList.toggle("more-r", maxX - x > 1);
    host.classList.toggle("more-b", maxY - y > 1);
  };
  wrap.addEventListener("scroll", update, { passive: true });
  wrap.addEventListener("animationend", update);   // rows slide in a few pixels, then settle
  const ro = new ResizeObserver(update);
  ro.observe(wrap);
  if (wrap.firstElementChild) ro.observe(wrap.firstElementChild);
  return host;
}
