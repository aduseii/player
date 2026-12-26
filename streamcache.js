// Stream cache: plays links through a small local server that
//  - downloads with several connections at once (debrid servers often cap each connection),
//  - keeps reading ahead of where you are, so forward skips land on data that is already here,
//  - keeps what it fetched, so backward skips never re-download,
//  - remembers where the link redirects to, so seeks skip the slow "resolve the link" step,
//  - drops a connection that goes silent or crawls and asks again on a new one, before the picture runs dry,
//  - uses more connections when the film needs it, and fewer when the server turns them away,
//  - serves the picture, Crave's sound decoder, subtitles and clip export from one download,
//  - reads the few pieces a skip thumbnail needs (?preview=1) on the side, and only while the picture has plenty in hand.
"use strict";
const http = require("http"), os = require("os"), path = require("path");

const CHUNK = 1 << 20;            // 1 MB pieces
const BLOCK = 16;                 // pieces per in-memory block (16 MB)
const RUN = 4;                    // pieces per request
const WORKERS = 4, MOST = 8;      // parallel connections: to begin with, and when that isn't keeping up
const BACK = 128;                 // pieces kept behind the picture, for skipping back
const SOON = 24;                  // pieces this close to the picture are in a hurry
const PEEK = 1 << 18, PEEKS = 192;   // thumbnails read 256 KB pieces and keep the last 48 MB of them, apart from the film's own
const GIVE_UP = 90000;            // how long an outage may last before the player is told
// Pieces read ahead of the picture (128 MB to 768 MB, by how much memory the PC has to spare). An 80 Mbps film uses 10 MB a second.
const aheadFor = () => Math.round(Math.min(768, Math.max(128, Math.min(os.totalmem() * .06, os.freemem() * .25) / CHUNK)) / BLOCK) * BLOCK;

class Stream {
  constructor(id, url, ua, headers = {}){
    Object.assign(this, { id, url, ua, headers, final: null, size: 0, type: "application/octet-stream", n: 0, have: null,
      inflight: new Map(), waiters: new Map(), readers: new Set(), workers: 0, errors: 0, dead: false, focus: 0, blocks: new Map(), initial: new AbortController(),
      ahead: aheadFor(), limit: WORKERS, ceiling: MOST, lags: [], speeds: [], peeks: new Map(), peeking: null, peekLine: Promise.resolve(), secs: 0, single: false, trouble: new Map(), part: new Map(), lost: 0, okAt: Date.now(), grewAt: 0, turnedAway: 0, meter: [], timer: null });
    this.ready = this.init();
  }
  async init(){
    for (let attempt = 0; ; attempt++) {
      try {
        const signal = AbortSignal.any([this.initial.signal, AbortSignal.timeout(attempt ? 8000 : 12000)]);
        const r = await this.req(this.url, 0, CHUNK - 1, signal);
        const range = this.range(r);
        if (!range || range.start !== 0 || range.end !== Math.min(range.size, CHUNK) - 1) {
          await r.body?.cancel();
          if (!this.retryable(r.status)) throw new Error("The server does not support byte-range playback.");
          throw new Error("The media server is temporarily unavailable.");
        }
        this.final = r.url || this.url;
        this.type = r.headers.get("content-type") || this.type;
        this.size = range.size; this.n = Math.ceil(range.size / CHUNK); this.have = new Uint8Array(this.n);
        await this.consume(r, 0, range.end + 1);
        this.timer = setInterval(() => this.tend(), 250);
        this.pump();
        return;
      } catch (error) {
        if (attempt || this.initial.signal.aborted || /byte-range/.test(error.message)) throw error;
      }
    }
  }
  retryable(status){ return [408, 425, 429].includes(status) || status >= 500; }
  range(r){
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get("content-range") || "");
    if (!m || r.status !== 206 || !Number.isSafeInteger(+m[3]) || +m[3] <= +m[2] || +m[2] < +m[1]) return null;
    return { start: +m[1], end: +m[2], size: +m[3] };
  }
  req(url, a, b, signal){
    return fetch(url, { headers: { Range: `bytes=${a}-${b}`, "User-Agent": this.ua, ...this.headers, "Accept-Encoding": "identity" }, redirect: "follow", signal });
  }
  writeAt(pos, buf){
    const blockSize = CHUNK * BLOCK;
    while (buf.length) {
      const b = Math.floor(pos / blockSize), off = pos % blockSize, len = Math.min(buf.length, blockSize - off);
      let block = this.blocks.get(b);
      if (!block) {
        block = Buffer.allocUnsafe(Math.min(blockSize, this.size - b * blockSize));
        this.blocks.set(b, block);
      }
      buf.copy(block, off, 0, len);
      pos += len; buf = buf.subarray(len);
    }
  }
  readAt(pos, len){
    const b = Math.floor(pos / (CHUNK * BLOCK)), off = pos % (CHUNK * BLOCK);
    return this.blocks.get(b).subarray(off, off + len);
  }
  // Write a response body into the cache, marking each 1 MB piece as it completes.
  async consume(r, start, end, run){
    let pos = start;
    for await (const part of r.body) {
        if (this.dead) break;
        const now = Date.now(); this.okAt = now; this.count(now, part.length);
        if (run) { run.last = now; run.got += part.length; }
        const buf = Buffer.from(part);
        if (pos + buf.length > end) throw new Error("Media server sent more bytes than requested");
        this.writeAt(pos, buf);
        const before = Math.floor(pos / CHUNK); pos += buf.length;
        const done = pos >= this.size ? this.n : Math.floor(pos / CHUNK);
        for (let c = before; c < done; c++) if (!this.have[c]) { this.have[c] = 1; this.trouble.delete(c); this.part.delete(c); this.wake(c); }
        if (pos % CHUNK && pos < this.size) this.part.set(Math.floor(pos / CHUNK), pos % CHUNK);   // a piece cut short is continued, not fetched again
    }
    if (!this.dead && pos !== end) throw new Error("Media server interrupted a range response");
  }
  count(now, bytes){ const m = this.meter, t = Math.floor(now / 500); if (m.length && m[m.length - 1].t === t) m[m.length - 1].n += bytes; else { m.push({ t, n: bytes }); if (m.length > 20) m.shift(); } }
  // Bytes a second over the last few seconds of downloading.
  speed(){ const t = Math.floor(Date.now() / 500), m = this.meter.filter(x => x.t < t && t - x.t <= 10); return m.length ? m.reduce((a, x) => a + x.n, 0) / Math.max(1, t - m[0].t) * 2 : 0; }
  // How many pieces in a row are ready from the picture on.
  inHand(){ let c = this.focus; while (c < this.n && this.have[c]) c++; return c - this.focus; }
  // Four times a second: replace connections that hold things up, and add one when the film isn't getting ahead.
  tend(){
    if (this.dead || !this.have) return;
    const now = Date.now(), mid = l => (l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : 0), lag = mid(this.lags), pace = run => run.got / Math.max(1, now - run.first) * 1000,
      usual = Math.max(mid(this.speeds), ...[...this.inflight.values()].map(run => (run.first && now - run.first > 600 ? pace(run) : 0)));
    let cut = false;
    for (const [s, run] of this.inflight) {
      if (run.ctl.signal.aborted) continue;
      let c = s; while (c < run.end && this.have[c]) c++; if (c >= run.end) continue;
      const blocking = (this.waiters.get(c) || []).some(w => w.reader.playback), soon = blocking || this.waiters.has(c) || (c >= this.focus && c < this.focus + SOON), again = this.trouble.get(c) || 0;
      // more patience each time the same piece fails (from the second time when the other connections are fine), so a server that is simply slow still gets there
      const patience = Math.min(12000, Math.max(blocking ? 900 : soon ? 1200 : 4000, lag * 4) * 2 ** (usual ? Math.max(0, again - 1) : again)), quiet = now - run.last > patience, age = now - (run.first || now);
      const crawl = usual && again < 3 && age > patience && pace(run) < usual / 4;
      if (quiet || crawl) { this.trouble.set(c, again + 1); run.ctl.abort(quiet ? "silent" : "slow"); cut = true; }
    }
    if (!cut && this.limit < this.ceiling && this.workers >= this.limit && now - this.grewAt > 500 && now - this.turnedAway > 30000 && this.inHand() < Math.min(this.ahead, this.n - this.focus, 64)) { this.limit++; this.grewAt = now; this.pump(); }
  }
  // The server allows fewer connections than were open: stay below that.
  fewer(){ this.turnedAway = Date.now(); this.limit = Math.max(1, Math.min(this.limit, this.workers) - 1); this.ceiling = Math.max(this.limit, Math.min(this.ceiling, this.limit + 1)); }
  wake(c){ const w = this.waiters.get(c); if (w) { this.waiters.delete(c); w.forEach(f => f.ok()); } }
  wait(c, reader){
    if (this.have[c]) return Promise.resolve();
    return new Promise((ok, fail) => {
      const list = this.waiters.get(c) || [];
      list.push({ ok, fail, reader });
      if (reader.playback && this.peeking) this.peeking.abort();
      this.waiters.set(c, list);
      this.pump();
    });
  }
  dropReader(reader){
    this.readers.delete(reader);
    const list = this.waiters.get(reader.chunk);
    if (list) {
      const keep = list.filter(w => {
        if (w.reader !== reader) return true;
        w.fail(new Error("range closed"));
        return false;
      });
      if (keep.length) this.waiters.set(reader.chunk, keep);
      else this.waiters.delete(reader.chunk);
    }
    this.pump();
  }
  pump(){
    if (this.dead || !this.have) return;
    const urgent = [], background = [];
    for (const [c, waiters] of this.waiters) {
      (waiters.some(w => w.reader.playback) ? urgent : background).push(c);
    }
    const wanted = urgent.concat(background);
    const lo = this.focus, ahead = Math.min(this.n, lo + this.ahead);
    const live = [...this.inflight].filter(([, run]) => !run.ctl.signal.aborted), spare = [];
    for (const [s, run] of live) {
      if (wanted.some(c => c >= s && c < run.end)) continue;
      if (run.end <= lo || s >= ahead) run.ctl.abort("superseded"); else spare.push([s, run]);   // left behind by a skip
    }
    // While the link is being looked up again, one connection asks and the others wait for its answer.
    const most = this.final ? this.limit : 1;
    // The picture is waiting for something nobody is fetching and every connection is busy: the one furthest ahead makes room.
    if (this.workers >= most && spare.length && urgent.some(c => !this.isInflight(c)) && !live.some(([, run]) => run.ctl.signal.reason === "superseded")) spare.sort((a, b) => b[0] - a[0])[0][1].ctl.abort("superseded");
    while (this.workers < most) {
      let s = wanted.find(c => !this.have[c] && !this.isInflight(c)) ?? -1;
      if (s < 0) for (let c = lo; c < ahead; c++) if (!this.have[c] && !this.isInflight(c)) { s = c; break; }
      if (s < 0) break;
      let e = s + 1;
      while (e < this.n && e - s < RUN && !this.have[e] && !this.isInflight(e)) e++;
      this.fetchRun(s, e);
    }
    this.trim(lo);
  }
  isInflight(c){ for (const [s, run] of this.inflight) if (c >= s && c < run.end) return true; return false; }
  async fetchRun(s, e){
    const run = { end: e, ctl: new AbortController(), last: Date.now(), first: 0, got: 0 };
    this.inflight.set(s, run); this.workers++;
    let status = 0;
    try {
      const start = s * CHUNK + (this.part.get(s) || 0), end = Math.min(this.size, e * CHUNK), asked = Date.now();
      const target = this.final || this.url;
      let r = await this.req(target, start, end - 1, run.ctl.signal);
      if (target !== this.url && [401, 403, 404, 410].includes(r.status)) {
        await r.body?.cancel();
        if (this.final === target) this.final = null;
        run.last = Date.now();
        r = await this.req(this.url, start, end - 1, run.ctl.signal);
      }
      const range = this.range(r); status = r.status;
      if (!range || range.start !== start || range.end !== end - 1 || range.size !== this.size) {
        await r.body?.cancel();
        throw new Error("Media server rejected the requested range");
      }
      if (r.url) this.final = r.url;
      const keep = (l, x) => { l.push(x); if (l.length > 15) l.shift(); };
      run.first = run.last = Date.now(); keep(this.lags, run.first - asked);
      await this.consume(r, start, end, run);
      if (Date.now() > run.first + 50) keep(this.speeds, run.got / (Date.now() - run.first) * 1000);
      this.errors = this.lost = 0;
    } catch (err) {
      const why = run.ctl.signal.reason;
      if (!this.dead && why !== "superseded") {
        const refused = status >= 400 && status !== 408;
        if (refused && this.workers > 1) this.fewer();
        else if (!run.got) {
          // Nothing at all came. After a few of those the address itself may have gone bad: look the link up again.
          this.errors++; if (++this.lost >= 6) { this.lost = 0; this.final = null; }
        }
        // Keep trying through an outage; tell the player only when the link is dead or it has lasted too long.
        if (this.errors >= 8 && ([401, 403, 404, 410].includes(status) || Date.now() - this.okAt > GIVE_UP)) {
          for (const [, list] of this.waiters) list.forEach(f => f.fail(err)); this.waiters.clear(); this.errors = 0;
        }
        if (refused || (!run.got && !why)) await new Promise(r => setTimeout(r, Math.min(3000, 300 * Math.max(1, this.errors))));
      }
    } finally {
      this.inflight.delete(s); this.workers--;
      if (!this.dead) setImmediate(() => this.pump());
    }
  }
  // Drop memory blocks furthest from the picture first; the room behind it is smaller than the room ahead.
  trim(lo){
    const excess = this.blocks.size - (this.ahead + BACK) / BLOCK - 1;
    if (excess <= 0) return;
    const here = Math.floor(lo / BLOCK);
    const busy = new Set([...this.readers].map(r => Math.floor(r.chunk / BLOCK)));
    for (const [s, run] of this.inflight) {
      for (let b = Math.floor(s / BLOCK); b <= Math.floor((run.end - 1) / BLOCK); b++) busy.add(b);
    }
    const away = b => (b < here ? (here - b) * this.ahead / BACK : b - here);
    const far = [...this.blocks.keys()].filter(b => Math.abs(b - here) > 2 && !busy.has(b)).sort((a, b) => away(b) - away(a));
    for (const b of far.slice(0, excess)) {
      for (let c = b * BLOCK; c < Math.min(this.n, (b + 1) * BLOCK); c++) { this.have[c] = 0; this.part.delete(c); }
      this.blocks.delete(b);
    }
  }

  /* ---------- thumbnails ---------- */
  // Only with 12 seconds of film in hand, and never when the server has turned a connection away. A line that allows one
  // connection has to have nothing else open.
  calm(){
    if (this.dead || !this.have || this.turnedAway || (this.single && this.workers)) return false;
    for (const w of this.waiters.values()) if (w.some(x => x.reader.playback)) return false;
    return this.inHand() >= Math.min(this.secs ? Math.ceil(this.size / this.secs * 12 / CHUNK) : 32, this.ahead - RUN, this.n - this.focus);
  }
  // The bytes from pos to the end of its 256 KB piece. run: how many pieces in a row this reader has asked for.
  async peek(pos, run, gone){
    const k = Math.floor(pos / PEEK), at = pos - k * PEEK;
    const here = () => {
      if (this.have[Math.floor(pos / CHUNK)]) return this.readAt(pos, Math.min(PEEK - at, this.size - pos));
      const b = this.peeks.get(k); if (!b) return null;
      this.peeks.delete(k); this.peeks.set(k, b); return b.subarray(at);
    };
    const now = here(); if (now) return now;
    const mine = this.peekLine.then(async () => {   // one at a time
      for (let tries = 0; tries < 3;) {
        if (gone() || this.dead) return null;
        const got = here(); if (got) return got;
        if (this.turnedAway) return null;
        if (!this.calm()) { await new Promise(r => setTimeout(r, 60)); continue; }
        tries++;
        const ctl = this.peeking = new AbortController(), from = Date.now(), timer = setInterval(() => { if (gone() || Date.now() - from > 8000) ctl.abort(); }, 40);
        let end = k; while (end - k < Math.min(8, 2 ** run) && end * PEEK < this.size && !this.peeks.has(end)) end++;
        try {
          const a = k * PEEK, b = Math.min(this.size, end * PEEK), r = await this.req(this.final || this.url, a, b - 1, ctl.signal), range = this.range(r);
          if (!range || range.start !== a || range.end !== b - 1) { await r.body?.cancel(); if (r.status >= 400 && r.status !== 408) this.turnedAway = Date.now(); return null; }
          let buf = [], n = 0, i = k;
          for await (const part of r.body) {
            buf.push(part); n += part.length;
            while (n >= PEEK || (n && a + (i - k) * PEEK + n >= b)) { const all = Buffer.concat(buf); this.peeks.set(i++, Buffer.from(all.subarray(0, PEEK))); buf = all.length > PEEK ? [all.subarray(PEEK)] : []; n = Math.max(0, all.length - PEEK); }
          }
          while (this.peeks.size > PEEKS) this.peeks.delete(this.peeks.keys().next().value);
        } catch {} finally { clearInterval(timer); if (this.peeking === ctl) this.peeking = null; }
      }
      return here();
    });
    this.peekLine = mine.catch(() => {});
    return mine;
  }

  close(){
    this.dead = true; if (this.peeking) this.peeking.abort(); this.peeks.clear(); clearInterval(this.timer);
    this.initial.abort();
    for (const run of this.inflight.values()) run.ctl.abort();
    for (const [, list] of this.waiters) list.forEach(f => f.fail(new Error("closed"))); this.waiters.clear();
    this.blocks.clear();
  }
  stats(){ let got = 0; if (this.have) for (let c = 0; c < this.n; c++) got += this.have[c]; const next = this.have ? this.inHand() : 0;
    // full: everything it wants to read ahead is here, so the speed says nothing about the server
    return { size: this.size, cached: got * CHUNK, connections: this.workers, ahead: next * CHUNK, full: !!this.have && next >= Math.min(this.ahead, this.n - this.focus) - RUN, speed: Math.round(this.speed()) }; }
}

function create({ ua }){
  const streams = new Map(); let port = 0, seq = 0;
  const server = http.createServer(async (req, res) => {
    const m = /^\/s\/([a-z0-9]+)\//.exec(req.url || "");
    const st = m && streams.get(m[1]);
    if (!st) { res.writeHead(404); res.end(); return; }
    try { await st.ready; } catch { res.writeHead(502); res.end(); return; }
    const rg = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    let start = 0, end = st.size - 1;
    if (rg) { if (rg[1]) start = +rg[1]; if (rg[2]) end = Math.min(end, +rg[2]); if (!rg[1] && rg[2]) { start = Math.max(0, st.size - +rg[2]); end = st.size - 1; } }
    if (start >= st.size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); res.end(); return; }
    res.writeHead(rg ? 206 : 200, Object.assign({ "Content-Type": st.type, "Content-Length": end - start + 1, "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      rg ? { "Content-Range": `bytes ${start}-${end}/${st.size}` } : {}));
    if (req.method === "HEAD") { res.end(); return; }
    if (/[?&]preview=1$/.test(req.url || "")) {
      let p = start, run = 0, closed = false; res.once("close", () => { closed = true; });
      while (p <= end && !closed) {
        const buf = await st.peek(p, run++, () => closed).catch(() => null); if (!buf || !buf.length || closed) break;
        const part = buf.subarray(0, end + 1 - p); p += part.length;
        if (!res.write(part)) await new Promise(ok => { const done = () => { res.off("drain", done); res.off("close", done); ok(); }; if (closed) return ok(); res.once("drain", done); res.once("close", done); });
      }
      if (p > end) res.end(); else res.destroy();
      return;
    }
    const reader = { chunk: Math.floor(start / CHUNK), playback: (req.url || "").endsWith("?playback=1") };
    st.readers.add(reader);
    let closed = false;
    res.once("close", () => { closed = true; st.dropReader(reader); });
    try {
      let p = start;
      while (p <= end && !closed && !st.dead) {
        const c = Math.floor(p / CHUNK); reader.chunk = c;
        if (reader.playback) st.focus = c;
        if (!st.have[c]) await st.wait(c, reader);
        if (closed || st.dead) break;
        const buf = st.readAt(p, Math.min(end + 1, (c + 1) * CHUNK) - p);
        if (!buf.length) break;
        p += buf.length;
        if (!res.write(buf)) await new Promise(resolve => {
          const done = () => { res.off("drain", done); res.off("close", done); resolve(); };
          if (closed) return resolve();
          res.once("drain", done); res.once("close", done);
        });
        if (reader.playback && c !== Math.floor(p / CHUNK)) st.pump();
      }
    } catch {} finally { if (!closed) st.dropReader(reader); res.end(); }
  });
  const listening = new Promise(ok => server.listen(0, "127.0.0.1", () => { port = server.address().port; ok(); }));
  server.keepAliveTimeout = 30000;
  return {
    async open(url, headers = {}){
      await listening;
      for (const s of streams.values()) if (s.url === url && !s.dead) return { id: s.id, url: `http://127.0.0.1:${port}/s/${s.id}/${encodeURIComponent(path.basename(new URL(url).pathname) || "video")}` };
      const id = (Date.now().toString(36) + (seq++).toString(36)).replace(/[^a-z0-9]/g, "");
      const st = new Stream(id, url, ua, headers);
      streams.set(id, st);
      try { await st.ready; } catch (e) { st.close(); streams.delete(id); throw e; }
      return { id, url: `http://127.0.0.1:${port}/s/${id}/${encodeURIComponent(path.basename(new URL(url).pathname) || "video")}` };
    },
    close(id){ const s = streams.get(id); if (s) { s.close(); streams.delete(id); } },
    closeAll(except){ for (const [id, s] of streams) if (id !== except) { s.close(); streams.delete(id); } },
    // What the thumbnails need to know to stay out of the way: how long the film is, and whether the line allows one connection.
    about(id, { secs, single }){ const s = streams.get(id); if (s) { s.secs = secs || 0; s.single = !!single; } },
    stats(id){ const s = streams.get(id); return s ? s.stats() : null; },
    shutdown(){ for (const s of streams.values()) s.close(); streams.clear(); server.close(); server.closeAllConnections(); }
  };
}
module.exports = { create };
