// Talks to worker.js. Every fact on the page comes through query().
export class Engine {
  constructor() { this.seq = 0; this.pending = new Map(); this.worker = null; }

  _start() {
    if (this.worker) this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("The engine was restarted."));
    this.pending.clear();
    const w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      data.ok ? p.resolve(data.out) : p.reject(new Error(data.error));
    };
    w.onerror = e => {
      e.preventDefault();
      const err = new Error(e.message || "The worker failed to start.");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
    this.worker = w;
  }

  _call(msg, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      let timer = null;
      if (timeoutMs) timer = setTimeout(() => { this.pending.delete(id); reject(new Error("The engine did not answer in time.")); }, timeoutMs);
      const done = f => v => { clearTimeout(timer); f(v); };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.worker.postMessage({ ...msg, id });
    });
  }

  /** Start a fresh worker and replay graph.json into a new in-memory store. */
  async load() {
    if (typeof WebAssembly !== "object") throw new Error("This browser has no WebAssembly.");
    if (typeof Worker !== "function") throw new Error("This browser has no Web Workers.");
    const t0 = performance.now();
    this._start();
    const out = await this._call({ cmd: "load" }, 120000);
    return { ...out, wallMs: performance.now() - t0 };
  }

  /** Run one Cypher statement. Engine errors come back in .error; they do not throw. */
  query(cypher, params) { return this._call({ cmd: "query", cypher, params }); }

  /** Run one statement and throw if the engine reports an error. */
  async rows(cypher, params) {
    const r = await this.query(cypher, params);
    if (r.error) throw new Error(r.error);
    return r.rows;
  }
}
