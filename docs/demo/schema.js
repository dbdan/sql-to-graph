// The schema graph: one card per table, links between columns. Hand-placed, so the
// same picture carries through steps 1 to 5 and the links cross as little as possible.
import { el, fmtInt, fmtNum, reducedMotion } from "./util.js";

const W = 180;          // card width
const HEAD = 42;        // card header height
const RH = 22;          // column row height
const PAD = 6;          // padding above and below the column rows
const XS = [70, 298, 526, 754, 982];
// [grid column, y in the compact modes (rows, keys), y in the columns mode]
const LAYOUT = {
  Employee:      [0, 40, 20],
  Customer:      [0, 280, 425],
  Playlist:      [1, 40, 20],
  Invoice:       [1, 280, 425],
  PlaylistTrack: [2, 40, 20],
  InvoiceLine:   [2, 280, 425],
  Artist:        [3, 40, 20],
  Track:         [3, 280, 425],
  Album:         [4, 40, 20],
  MediaType:     [4, 280, 425],
  Genre:         [4, 470, 550],
};
export const VIEW = { compact: [-50, 10, 1226, 600], columns: [-50, 0, 1226, 785] };

const KEYISH = /(Id|_id|_no|_ref|_code|_key)$/;
/** A column that is not its table's primary key but is named like one. */
export const looksLikeKey = c => !c.pk && KEYISH.test(c.name);

function place(tables, mode) {
  const pos = {};
  let extra = 0;
  for (const t of tables) {
    const l = LAYOUT[t.name];
    if (l) pos[t.name] = { x: XS[l[0]], y: mode === "columns" ? l[2] : l[1], col: l[0] };
    else { pos[t.name] = { x: XS[extra % 5], y: 700 + Math.floor(extra / 5) * 260, col: extra % 5 }; extra++; }
  }
  return pos;
}

/** Which columns each card lists, for a mode. */
function shownColumns(t, mode, keyCols) {
  if (mode === "rows") return { cols: [], more: 0 };
  if (mode === "columns") return { cols: t.columns, more: 0 };
  const cols = t.columns.filter(c => c.pk || keyCols.has(t.name + "." + c.name));
  return { cols, more: t.columns.length - cols.length };
}

/**
 * Render into an <svg>.
 * opts: mode ("rows" | "columns" | "keys"), links [{kind, from:[t,c], to:[t,c], label, aria, data}],
 *       keyCols Set("Table.col"), highlightKeyish, onLink(link, g), onTable(name, g), view [x,y,w,h], path [tables]
 */
export function renderSchema(svg, tables, opts) {
  const mode = opts.mode;
  svg.replaceChildren();
  const view = opts.view || (mode === "columns" ? VIEW.columns : VIEW.compact);
  svg.setAttribute("viewBox", view.join(" "));
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const pos = place(tables, mode);
  const maxRows = Math.max(...tables.map(t => t.rows || 1));
  const defs = el("defs");
  for (const k of ["inferred", "candidate", "missed"]) {
    defs.append(el("marker", { id: "arrow-" + k, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
      el("path", { d: "M0,1 L9,5 L0,9 z", style: `fill: var(--${k === "inferred" ? "accent" : k})` })));
  }
  svg.append(defs);
  const linkLayer = el("g", { class: "links" });
  const cardLayer = el("g", { class: "cards" });
  const labelLayer = el("g", { class: "labels" });
  svg.append(cardLayer, linkLayer, labelLayer);

  // Cards.
  const ports = {};   // "Table.col" -> {yl, xl, xr}
  const boxes = {};
  for (const t of tables) {
    const p = pos[t.name];
    const { cols, more } = shownColumns(t, mode, opts.keyCols || new Set());
    let h;
    if (mode === "rows") h = HEAD + 56;
    else h = HEAD + PAD + (cols.length + (more ? 1 : 0)) * RH + PAD;
    boxes[t.name] = { x: p.x, y: p.y, w: W, h, col: p.col };
    const g = el("g", { class: "card", transform: `translate(${p.x},${p.y})`, "data-table": t.name });
    g.append(
      el("rect", { class: "bg", width: W, height: h, rx: 10 }),
      el("path", { class: "head-fill", d: `M0,10 a10,10 0 0 1 10,-10 h${W - 20} a10,10 0 0 1 10,10 v${HEAD - 10} h${-W} z`, style: "fill: var(--card-head)" }),
      el("text", { class: "tname", x: 12, y: 28 }, t.name),
    );
    if (mode === "rows") {
      g.append(
        el("text", { class: "big", x: 12, y: HEAD + 28 }, fmtInt(t.rows), el("tspan", { class: "rows", dx: 6 }, "rows")),
        el("rect", { class: "bar-bg", x: 12, y: HEAD + 40, width: W - 24, height: 6, rx: 3 }),
        el("rect", { class: "bar", x: 12, y: HEAD + 40, width: Math.max(4, (W - 24) * Math.log10(1 + t.rows) / Math.log10(1 + maxRows)), height: 6, rx: 3 }),
      );
    }
    cols.forEach((c, i) => {
      const y = HEAD + PAD + i * RH;
      const keyish = opts.highlightKeyish && looksLikeKey(c);
      if (keyish) g.append(el("rect", { class: "keyish-bg", x: 4, y: y + 1, width: W - 8, height: RH - 2, rx: 4 }));
      g.append(el("text", { class: "col mono" + (mode === "columns" ? " small" : "") + (c.pk ? " pk" : "") + (keyish ? " keyish-text" : ""), x: 12, y: y + 16.5 }, c.name));
      if (c.pk) g.append(el("text", { class: "tag", x: W - 10, y: y + 15.5, "text-anchor": "end" }, "PK"));
      ports[t.name + "." + c.name] = { y: p.y + y + RH / 2 };
    });
    if (more) g.append(el("text", { class: "more", x: 12, y: HEAD + PAD + cols.length * RH + 16 }, `+ ${more} more column${more > 1 ? "s" : ""}`));
    if (opts.onTable) {
      g.classList.add("clickable");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", `Table ${t.name}, ${fmtInt(t.rows)} rows. Highlight its links.`);
      const fire = () => opts.onTable(t.name, g);
      g.addEventListener("click", fire);
      g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire(); } });
    } else {
      g.setAttribute("role", "img");
      g.setAttribute("aria-label", `Table ${t.name}, ${fmtInt(t.rows)} rows, ${t.columns.length} columns`);
    }
    cardLayer.append(g);
  }

  // Links.
  const out = [];
  const portY = (t, c) => (ports[t + "." + c] || { y: boxes[t].y + HEAD / 2 }).y;
  for (const link of opts.links || []) {
    const [ft, fc] = link.from, [tt, tc] = link.to;
    const a = boxes[ft], b = boxes[tt];
    if (!a || !b) continue;
    const y1 = portY(ft, fc), y2 = portY(tt, tc);
    let d;
    if (a.col === b.col) {
      const bulge = link.bulge || (ft === tt ? 34 : 58);
      const x = a.x;
      d = `M${x},${y1} C${x - bulge * 1.3},${y1} ${x - bulge * 1.3},${y2} ${x},${y2}`;
    } else {
      const right = b.col > a.col;
      const x1 = right ? a.x + W : a.x, x2 = right ? b.x : b.x + W;
      const s = right ? 1 : -1;
      const between = Object.values(boxes).filter(bx => (right ? bx.col > a.col && bx.col < b.col : bx.col < a.col && bx.col > b.col));
      const blocked = between.some(bx => {
        for (let k = 1; k < 10; k++) {
          const tk = k / 10, x = x1 + (x2 - x1) * tk, y = y1 + (y2 - y1) * tk;
          if (x > bx.x - 4 && x < bx.x + W + 4 && y > bx.y - 4 && y < bx.y + bx.h + 4) return true;
        }
        return false;
      });
      if (blocked) {
        // Go round underneath the cards in between.
        const lane = Math.max(...between.map(bx => bx.y + bx.h), y1, y2 - 1) + 26;
        const r = 30;
        d = `M${x1},${y1} C${x1 + s * r},${y1} ${x1 + s * r},${lane} ${x1 + s * 2 * r},${lane} `
          + `L${x2 - s * 2 * r},${lane} C${x2 - s * r},${lane} ${x2 - s * r},${y2} ${x2},${y2}`;
      } else {
        const dx = Math.max(30, Math.abs(x2 - x1) / 2);
        d = `M${x1},${y1} C${x1 + s * dx},${y1} ${x2 - s * dx},${y2} ${x2},${y2}`;
      }
    }
    const g = el("g", { class: `link ${link.kind}`, tabindex: "0", role: "button", "aria-label": link.aria, "data-link": `${ft}.${fc}>${tt}.${tc}` });
    const line = el("path", { class: "line", d, "marker-end": `url(#arrow-${link.kind === "declared" ? "inferred" : link.kind})` });
    g.append(el("path", { class: "hit", d }), line);
    linkLayer.append(g);
    out.push({ link, g, line, bracket: a.col === b.col, short: Math.abs(y2 - y1) < 50 });
  }
  // Labels at the middle of each path, nudged apart when two would overlap.
  const placed = [];
  for (const o of out) {
    if (!o.link.label) continue;
    const len = o.line.getTotalLength();
    const tAt = o.link.labelAt ?? 0.5;
    let pt = o.line.getPointAtLength(len * tAt);
    let { x, y } = pt;
    const w = 12 + o.link.label.length * 9, h = 24;
    if (o.bracket && o.short) x -= w / 2 + 4;
    for (let tries = 0; tries < 8 && placed.some(p => Math.abs(p.x - x) < (p.w + w) / 2 + 2 && Math.abs(p.y - y) < h + 2); tries++) y += h + 4;
    placed.push({ x, y, w });
    const lbl = el("g", { class: "lbl", transform: `translate(${x},${y})` },
      el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 6 }),
      el("text", { x: 0, y: 5, "text-anchor": "middle" }, o.link.label));
    o.g.append(lbl);
    o.lbl = lbl;
  }
  for (const o of out) {
    const fire = () => opts.onLink && opts.onLink(o.link, o.g);
    o.g.addEventListener("click", fire);
    o.g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire(); } });
  }
  // Labels go on top of every line.
  for (const o of out) if (o.lbl) { const holder = el("g", { class: o.g.getAttribute("class"), "aria-hidden": "true", "data-link": `${o.link.from.join(".")}>${o.link.to.join(".")}` }); holder.append(o.lbl); labelLayer.append(holder); o.lblHolder = holder; holder.addEventListener("click", () => opts.onLink && opts.onLink(o.link, o.g)); }
  return { links: out, cards: [...cardLayer.children], boxes };
}

/** Reveal links one at a time. Returns a cancel function. */
export function drawIn(links, stepMs = 250) {
  const timers = [];
  const reveal = o => {
    o.g.classList.remove("pending"); o.g.classList.add("drawn");
    if (o.lblHolder) { o.lblHolder.classList.remove("pending"); o.lblHolder.classList.add("drawn"); }
    if (o.link.kind === "inferred" && !reducedMotion()) {
      const len = o.line.getTotalLength();
      o.line.style.transition = "none";
      o.line.style.strokeDasharray = `${len}`;
      o.line.style.strokeDashoffset = `${len}`;
      o.line.getBoundingClientRect();
      o.line.style.transition = "stroke-dashoffset 0.45s ease-out";
      o.line.style.strokeDashoffset = "0";
      timers.push(setTimeout(() => { o.line.style.strokeDasharray = ""; o.line.style.strokeDashoffset = ""; o.line.style.transition = ""; }, 500));
    }
  };
  for (const o of links) {
    o.g.classList.add("pending"); o.g.classList.remove("drawn");
    if (o.lblHolder) { o.lblHolder.classList.add("pending"); o.lblHolder.classList.remove("drawn"); }
  }
  if (reducedMotion()) { links.forEach(reveal); return () => {}; }
  links.forEach((o, i) => timers.push(setTimeout(() => reveal(o), 200 + i * stepMs)));
  return () => { timers.forEach(clearTimeout); links.forEach(reveal); };
}

export const confLabel = v => fmtNum(v, "FLOAT");
