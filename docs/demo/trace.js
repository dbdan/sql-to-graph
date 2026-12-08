// Plays a plan from analyse.js on a schema picture drawn by schema.js (with opts.traceable).
// Cards and column rows light as the pattern reaches them, a pulse travels along each link,
// then everything settles into a steady state that stays until clear() or the next play().
import { el, reducedMotion } from "./util.js";

const CARD_CLS = ["lit", "soft", "part", "reach"];
const ease = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** Total visual length in ms, from the number of steps. Between 1.2 and 2.0 s. */
function timeline(plan) {
  const weights = plan.steps.map(s => (s.kind === "node" ? 1 : 2.4 * s.waves.length));
  const raw = weights.reduce((a, b) => a + b, 0);
  const total = Math.max(1200, Math.min(2000, raw * 150));
  const unit = raw ? (total - 250) / raw : 0;
  let t = 120;
  return { total, at: weights.map(w => { const s = t; t += w * unit; return [s, w * unit]; }) };
}

export function makeTracer(r, svg) {
  const cards = new Map(r.cards.map(c => [c.dataset.table, c]));
  const links = new Map(r.links.map(o => [o.g.dataset.link, o]));
  const layer = el("g", { class: "trace-layer", "aria-hidden": "true" });
  svg.append(layer);
  let raf = 0, pulses = [], events = [], t0 = 0, onDone = null, playing = false;

  function clearClasses() {
    svg.classList.remove("traced", "tracing");
    for (const c of cards.values()) c.classList.remove(...CARD_CLS);
    for (const o of links.values()) o.g.classList.remove("lit", "soft");
    for (const c of Object.values(r.cols || {})) { c.rect.classList.remove("lit", "soft"); c.text.classList.remove("lit", "soft"); }
    for (const p of Object.values(r.pills || {})) p.g.classList.remove("on");
  }
  function stop() {
    cancelAnimationFrame(raf); raf = 0;
    pulses = []; events = []; onDone = null; playing = false;
    layer.replaceChildren();
  }
  function showPill(table, text) {
    const p = r.pills && r.pills[table];
    if (!p) return;
    p.text.textContent = text;
    const w = 22 + text.length * 10.3;
    p.rect.setAttribute("x", 192 - w); p.rect.setAttribute("width", w);
    p.text.setAttribute("x", 192 - w / 2);
    p.g.classList.add("on");
  }
  const lightCard = (t, cls = "lit") => { const c = cards.get(t); if (c) c.classList.add(cls); };
  const lightCol = (k, cls = "lit") => { const c = r.cols && r.cols[k]; if (c) { c.rect.classList.add(cls); c.text.classList.add(cls); c.card.classList.add("part"); } };

  /** The steady state: what the query touched, at two strengths. */
  function settle(plan) {
    stop();
    clearClasses();
    if (!plan || !plan.mapped) return;
    svg.classList.add("traced");
    const F = plan.final;
    for (const t of F.parts) lightCard(t, "part");
    for (const [t, lv] of F.cards) lightCard(t, lv === 2 ? "lit" : "soft");
    for (const [k, lv] of F.cols) lightCol(k, lv === 2 ? "lit" : "soft");
    for (const [k, lv] of F.links) { const o = links.get(k); if (o) o.g.classList.add(lv === 2 ? "lit" : "soft"); }
    for (const [t, text] of F.pills) showPill(t, text);
  }

  function pulse(o, reverse, start, dur) {
    const d = o.line.getAttribute("d");
    const glow = el("path", { class: "trace-glow", d });
    const dash = el("path", { class: "trace-dash", d });
    const halo = el("circle", { class: "trace-halo", r: 24, cx: -999, cy: -999 });
    const head = el("circle", { class: "trace-head", r: 11, cx: -999, cy: -999 });
    const len = o.line.getTotalLength();
    for (const p of [glow, dash]) { p.style.strokeDasharray = `${len} ${len}`; p.style.strokeDashoffset = reverse ? -len : len; }
    layer.append(glow, dash, halo, head);
    pulses.push({ o, reverse, start, dur, len, glow, dash, halo, head, done: false });
  }

  function frame(now) {
    const t = now - t0;
    while (events.length && events[0].at <= t) events.shift().fn();
    for (const p of pulses) {
      if (p.done || t < p.start) continue;
      const k = Math.min(1, (t - p.start) / p.dur), e = ease(k);
      const off = (1 - e) * p.len * (p.reverse ? -1 : 1);
      p.glow.style.strokeDashoffset = off; p.dash.style.strokeDashoffset = off;
      const pt = p.o.line.getPointAtLength(p.reverse ? (1 - e) * p.len : e * p.len);
      for (const c of [p.halo, p.head]) { c.setAttribute("cx", pt.x); c.setAttribute("cy", pt.y); }
      if (k >= 1) {
        p.done = true;
        p.o.g.classList.add("lit");
        for (const n of [p.glow, p.dash, p.halo, p.head]) n.classList.add("fade");
      }
    }
    if (events.length || pulses.some(p => !p.done)) raf = requestAnimationFrame(frame);
    else { raf = 0; }
  }

  /** Play a plan. onSettle runs once the picture reaches its steady state (at once with reduced motion). */
  function play(plan, { onSettle } = {}) {
    stop();
    clearClasses();
    if (!plan || !plan.mapped || !plan.steps.length || reducedMotion() || document.hidden) {
      settle(plan);
      if (onSettle) onSettle();
      return;
    }
    playing = true;
    onDone = onSettle || null;
    const { total, at } = timeline(plan);
    svg.classList.add("traced", "tracing");
    plan.steps.forEach((s, i) => {
      const [start, dur] = at[i];
      if (s.kind === "node") {
        events.push({ at: start, fn: () => {
          s.cards.forEach(t => { lightCard(t); lightCard(t, "reach"); });
          s.cols.forEach(k => lightCol(k));
          if (s.pill) showPill(s.pill.table, s.pill.text);
        } });
      } else {
        const per = dur / s.waves.length;
        s.waves.forEach((w, wi) => w.forEach(x => { const o = links.get(x.key); if (o) pulse(o, x.reverse, start + wi * per, per); }));
        events.push({ at: start + dur, fn: () => s.cards.forEach(t => { lightCard(t); lightCard(t, "reach"); }) });
      }
    });
    events.push({ at: total, fn: () => { const f = onDone; settle(plan); if (f) f(); } });
    events.sort((a, b) => a.at - b.at);
    t0 = performance.now();
    raf = requestAnimationFrame(frame);
  }

  return {
    play, settle,
    /** Stop any animation and clear every highlight. */
    clear() { stop(); clearClasses(); },
    get playing() { return playing && !!raf; },
  };
}
