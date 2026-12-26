// Plays pretend films through streamcache.js from pretend slow, uneven and failing servers and counts the stalls.
// Run: node scripts/test-stream.js [name of one test]. The release build runs it before anything is published.
const http = require("node:http");
const { create } = require(process.env.STREAMCACHE || "../streamcache");
const MB = 1 << 20, wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0; const check = (n, ok, info) => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : "  " + JSON.stringify(info))); if (!ok) failed += 1; };
const byteAt = i => (i * 31 + (i >>> 12) * 7) & 255;
const piece = (a, n) => { const b = Buffer.allocUnsafe(n); for (let i = 0; i < n; i++) b[i] = byteAt(a + i); return b; };

// size in MB; rate: MB/s for each connection; lag: ms before an answer; act(nth request, first byte) may return
// { hang } (answers, then sends nothing), { rate } (this connection only), { status } or { cutAt } (bytes before it hangs up)
function server({ size, rate, lag = 60, act = () => null }){
  const st = { open: 0, most: 0, total: 0, sent: 0 }, n = size * MB;
  const s = http.createServer((q, r) => {
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ""), a = +m[1], b = m[2] ? Math.min(n - 1, +m[2]) : n - 1, k = ++st.total, how = act(k, a, st) || {};
    st.open++; st.most = Math.max(st.most, st.open); let t; r.on("close", () => { st.open--; clearTimeout(t); });
    setTimeout(() => {
      if (r.destroyed) return; if (how.status) { r.writeHead(how.status); return r.end(); }
      r.writeHead(206, { "Content-Range": `bytes ${a}-${b}/${n}`, "Content-Length": b - a + 1, "Content-Type": "video/mp4" }); r.flushHeaders();
      if (how.hang) return; let p = a; const from = Date.now(), speed = (how.rate || rate) * MB / 1000;
      const go = () => {
        if (r.destroyed) return; const due = Math.min(b + 1, a + Math.floor((Date.now() - from) * speed)), take = Math.min(due - p, MB);
        if (how.cutAt && p - a >= how.cutAt) return r.destroy();
        if (take > 0) { r.write(piece(p, take)); st.sent += take; p += take; } if (p > b) return r.end(); t = setTimeout(go, 20);
      }; go();
    }, lag);
  });
  return new Promise(ok => s.listen(0, "127.0.0.1", () => ok({ st, url: `http://127.0.0.1:${s.address().port}/film.mp4`, close: () => { s.close(); s.closeAllConnections(); } })));
}
// Reads like the player does: holds a few MB, starts with 3 seconds in hand (as src/crave.html does), plays at a steady rate,
// and stands still when it runs dry.
function watch(url, { rate, stats, from = 0, secs, hold = 12 }){
  return new Promise((ok, no) => {
    const out = { first: 0, stalls: 0, stalled: 0, bad: 0 }, t0 = Date.now(); let got = 0, used = 0, on = false, dry = 0, last = t0, res;
    const req = http.get(url + "?playback=1", { headers: { Range: `bytes=${from}-` }, agent: false }, r => { res = r; r.on("data", d => { for (let i = 0; i < d.length; i += 4099) if (d[i] !== byteAt(from + got + i)) out.bad++; got += d.length; if (got - used > hold * MB) r.pause(); }); r.on("error", () => {}); }); req.on("error", no);
    const t = setInterval(() => {
      const now = Date.now(), need = (now - last) * rate * MB / 1000; last = now;
      if (!on) { if (got - used >= Math.min(rate, 2) * MB && (!stats || out.first || now - t0 > 3000 || got - used + (stats().ahead || 0) >= 3 * rate * MB)) { on = true; if (!out.first) out.first = now - t0; else { out.stalled += now - dry; } } }
      else if (got - used < need) { on = false; dry = now; out.stalls++; } else used += need;
      if (res && res.isPaused() && got - used < hold * MB * .8) res.resume();
      if (now - t0 > secs * 1000) { clearInterval(t); if (!on && dry) out.stalled += now - dry; req.destroy(); ok(out); }
    }, 25);
  });
}
// Asks for 600 KB from a different place in the film, over and over, as the thumbnails do.
function peeks(url, size){
  const k = { got: 0, none: 0, bad: 0 }; let on = true;
  (async () => { for (let i = 1; on; i++) { const a = Math.floor((i * 0.37 % 1) * (size - 2) * MB); await new Promise(ok => { const q = http.get(url + "?preview=1", { headers: { Range: `bytes=${a}-${a + 600000}` }, agent: false }, r => { let n = 0; r.on("data", d => { for (let j = 0; j < d.length; j += 997) if (d[j] !== byteAt(a + n + j)) k.bad++; n += d.length; }); r.on("error", () => {}); r.on("close", () => { if (n === 600001) k.got++; else k.none++; ok(); }); }); q.on("error", ok); q.setTimeout(12000, () => q.destroy()); }); await wait(120); } })();
  return { stop: () => { on = false; return k; } };
}
const tests = {
  async "a fast server"(){ const s = await server({ size: 200, rate: 20 }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 8 }); check(this.name, !r.stalls && !r.bad && r.first < 1500, r); return [s, c]; },
  // 10 MB/s is an 80 Mbps 4K disc copy; each connection only gives 3
  async "a 4K film from a server that caps each connection"(){ const s = await server({ size: 600, rate: 3, lag: 150 }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 10, secs: 20 }); check(this.name, !r.stalls && !r.bad && r.first < 3500, r); console.log("    ", r, s.st); return [s, c]; },
  async "connections that go silent"(){ const s = await server({ size: 400, rate: 6, act: k => (k % 5 === 3 ? { hang: true } : null) }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 25 }); check(this.name, !r.stalls && !r.bad && r.first < 4000, r); console.log("    ", r, s.st); return [s, c]; },
  async "connections that crawl"(){ const s = await server({ size: 400, rate: 6, act: k => (k % 4 === 2 ? { rate: .15 } : null) }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 25 }); check(this.name, !r.stalls && !r.bad && r.first < 4000, r); console.log("    ", r, s.st); return [s, c]; },
  async "connections that drop halfway"(){ const s = await server({ size: 400, rate: 6, act: k => (k % 3 === 2 ? { cutAt: 1.5 * MB } : null) }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 15 }); check(this.name, !r.stalls && !r.bad, r); console.log("    ", r, s.st); return [s, c]; },
  // a server that turns extra connections away must not be asked for more and more of them
  async "a server that allows two connections"(){ const s = await server({ size: 400, rate: 6, act: (k, a, st) => (st.open >= 2 ? { status: 429 } : null) }); const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 15 }); check(this.name, !r.stalls && !r.bad && s.st.total < 260, { r, st: s.st }); console.log("    ", r, s.st); return [s, c]; },
  // everything stops for 12 seconds; what was read ahead has to cover it
  async "an outage of 12 seconds"(){ const s = await server({ size: 600, rate: 8, act: () => (out() ? { hang: true } : null) }); const t0 = Date.now(), out = () => Date.now() - t0 > 9000 && Date.now() - t0 < 21000; const c = create({ ua: "x" }), o = await c.open(s.url); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 3, secs: 30 }); check(this.name, !r.stalls && !r.bad, r); console.log("    ", r, s.st); return [s, c]; },
  // thumbnails are asked for all over the film the whole time: right bytes, one extra connection at most, and the film never notices
  async "thumbnails while a 4K film plays"(){ const s = await server({ size: 600, rate: 3, lag: 150 }); const c = create({ ua: "x" }), o = await c.open(s.url); c.about(o.id, { secs: 60 }); const p = peeks(o.url, 600); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 10, secs: 20 }); const k = p.stop(); check(this.name, !r.stalls && !r.bad && r.first < 3500 && k.got > 3 && !k.bad && s.st.most <= 9, { r, k, st: s.st }); console.log("    ", r, k, s.st); return [s, c]; },
  async "thumbnails and a server that allows two connections"(){ const s = await server({ size: 400, rate: 6, act: (k, a, st) => (st.open >= 2 ? { status: 429 } : null) }); const c = create({ ua: "x" }), o = await c.open(s.url); c.about(o.id, { secs: 80 }); const p = peeks(o.url, 400); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 15 }); const k = p.stop(); check(this.name, !r.stalls && !r.bad && !k.bad, { r, k, st: s.st }); console.log("    ", r, k, s.st); return [s, c]; },
  async "thumbnails on a line for one connection"(){ let two = 0; const s = await server({ size: 60, rate: 12, act: (k, a, st) => { if (busy && st.open > 1) two++; return null; } }); let busy = false; const c = create({ ua: "x" }), o = await c.open(s.url); c.about(o.id, { secs: 60, single: true }); const f = watch(o.url, { stats: () => c.stats(o.id), rate: 1, secs: 12 }); await wait(5000); busy = true; const p = peeks(o.url, 60); const r = await f; const k = p.stop(); check(this.name, !r.stalls && !r.bad && !k.bad && k.got > 0 && !two, { r, k, two }); return [s, c]; },
  async "a skip"(){ const s = await server({ size: 600, rate: 8, lag: 120 }); const c = create({ ua: "x" }), o = await c.open(s.url); await watch(o.url, { stats: () => c.stats(o.id), rate: 5, secs: 3 }); const r = await watch(o.url, { stats: () => c.stats(o.id), rate: 5, from: 400 * MB, secs: 6 }); check(this.name, !r.stalls && !r.bad && r.first < 1500, r); console.log("    ", r); return [s, c]; }
};
// A few at a time: all at once they slow each other down on a small build machine, and the start times are measured.
(async () => {
  const todo = Object.entries(tests).filter(([name]) => !process.argv[2] || name.includes(process.argv[2])), quick = ["a fast server", "a skip"];
  const rest = todo.filter(([n]) => !quick.includes(n)), groups = [...todo.filter(([n]) => quick.includes(n)).map(t => [t]), rest.filter((t, i) => i % 2), rest.filter((t, i) => !(i % 2))];
  for (const g of groups) await Promise.all(g.map(async ([name, f]) => { const [s, c] = await f.call({ name }); c.shutdown(); s.close(); }));
  console.log(failed ? `${failed} FAILED` : "stream cache: all good"); process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
