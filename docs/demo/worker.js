// Runs Relate (WebAssembly) off the page thread. Messages: {id, cmd: "load"} and {id, cmd: "query", cypher, params}.
import init, { RelateDb } from "./vendor/relate/relate.js";
import { replay } from "./replay.js";

let db;
self.onmessage = async ({ data }) => {
  const reply = msg => self.postMessage({ id: data.id, ...msg });
  try {
    if (data.cmd === "load") {
      const t0 = performance.now();
      await init();
      db = new RelateDb();
      const res = await fetch(new URL("./graph.json", import.meta.url));
      if (!res.ok) throw new Error(`graph.json: HTTP ${res.status}`);
      const g = await res.json();
      const counts = replay(db, g);
      reply({ ok: true, out: { ms: performance.now() - t0, store: g.store, ...counts } });
    } else if (data.cmd === "query") {
      const t0 = performance.now();
      const env = JSON.parse(db.execute(data.cypher, data.params ? JSON.stringify(data.params) : null));
      const ms = performance.now() - t0;
      reply({ ok: true, out: { ms, columns: env.columns || [], columnTypes: env.columnTypes || [], rows: env.rows || [],
                               stats: env.stats || {}, error: env.error || null } });
    }
  } catch (e) {
    reply({ ok: false, error: String((e && e.message) || e) });
  }
};
