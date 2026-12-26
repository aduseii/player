// Stream cache: plays links through a small local server that
//  - downloads with several connections at once (debrid servers often cap each connection),
//  - keeps reading ahead of where you are, so forward skips land on data that is already here,
//  - keeps what it fetched, so backward skips never re-download,
//  - remembers where the link redirects to, so seeks skip the slow "resolve the link" step,
//  - serves the picture, Crave's sound decoder, subtitles and clip export from one download.
"use strict";
const http = require("http"), path = require("path");

const CHUNK = 1 << 20;            // 1 MB pieces
const BLOCK = 16;                 // pieces per in-memory block (16 MB)
const RUN = 4;                    // pieces per request
const WORKERS = 4;                // parallel connections
const AHEAD = 128 * CHUNK;        // read this far ahead of where you're watching
const KEEP = 256 * CHUNK;         // cache budget in RAM, including recent backward skips

class Stream {
  constructor(id, url, ua, headers = {}){
    Object.assign(this, { id, url, ua, headers, final: null, size: 0, type: "application/octet-stream", n: 0, have: null,
      inflight: new Map(), waiters: new Map(), readers: new Set(), workers: 0, errors: 0, dead: false, focus: 0, blocks: new Map(), initial: new AbortController() });
    this.ready = this.init();
  }
  async init(){
    for (let attempt = 0; ; attempt++) {
      try {
        const signal = AbortSignal.any([this.initial.signal, AbortSignal.timeout(6500)]);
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
    let pos = start, idle;
    const arm = () => { if (run) { clearTimeout(idle); idle = setTimeout(() => run.ctl.abort(new Error("Media server stopped sending data")), 12000); } };
    arm();
    try {
      for await (const part of r.body) {
        if (this.dead) break;
        arm();
        const buf = Buffer.from(part);
        if (pos + buf.length > end) throw new Error("Media server sent more bytes than requested");
        this.writeAt(pos, buf);
        const before = Math.floor(pos / CHUNK); pos += buf.length;
        const done = pos >= this.size ? this.n : Math.floor(pos / CHUNK);
        for (let c = before; c < done; c++) if (!this.have[c]) { this.have[c] = 1; this.wake(c); }

      }
      if (!this.dead && pos !== end) throw new Error("Media server interrupted a range response");
    } finally { clearTimeout(idle); }
  }
  wake(c){ const w = this.waiters.get(c); if (w) { this.waiters.delete(c); w.forEach(f => f.ok()); } }
  wait(c, reader){
    if (this.have[c]) return Promise.resolve();
    return new Promise((ok, fail) => {
      const list = this.waiters.get(c) || [];
      list.push({ ok, fail, reader });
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
    const lo = this.focus;
    const ahead = Math.min(this.n, lo + AHEAD / CHUNK);
    // Reclaim idle read-ahead connections after a jump. Keep one slot
    // available for the next picture request while background readers work.
    const missingPicture = urgent.some(c => !this.isInflight(c));
    for (const [s, run] of this.inflight) {
      const wantedRun = wanted.some(c => c >= s && c < run.end);
      if (!wantedRun && (missingPicture || run.end <= lo || s >= ahead)) run.ctl.abort("superseded");
    }
    while (this.workers < WORKERS) {
      let s = wanted.find(c => !this.have[c] && !this.isInflight(c)) ?? -1;
      if (s < 0) {
        if (this.workers >= WORKERS - 1) break;
        for (let c = lo; c < ahead; c++) if (!this.have[c] && !this.isInflight(c)) { s = c; break; }
      }
      if (s < 0) break;
      let e = s + 1;
      while (e < this.n && e - s < RUN && !this.have[e] && !this.isInflight(e)) e++;
      this.fetchRun(s, e);
    }
    this.trim(lo);
  }
  isInflight(c){ for (const [s, run] of this.inflight) if (c >= s && c < run.end) return true; return false; }
  async fetchRun(s, e){
    const run = { end: e, ctl: new AbortController() };
    this.inflight.set(s, run); this.workers++;
    try {
      const start = s * CHUNK, end = Math.min(this.size, e * CHUNK);
      const request = async url => {
        const timer = setTimeout(() => run.ctl.abort(new Error("Media server did not answer")), 9000);
        try { return await this.req(url, start, end - 1, run.ctl.signal); }
        finally { clearTimeout(timer); }
      };
      const target = this.final || this.url;
      let r = await request(target);
      if (target !== this.url && [401, 403, 404, 410].includes(r.status)) {
        await r.body?.cancel();
        if (this.final === target) this.final = null;
        r = await request(this.url);
      }
      const range = this.range(r);
      if (!range || range.start !== start || range.end !== end - 1 || range.size !== this.size) {
        await r.body?.cancel();
        throw new Error("Media server rejected the requested range");
      }
      if (r.url) this.final = r.url;
      await this.consume(r, start, end, run);
      this.errors = 0;
    } catch (err) {
      const retry = !this.dead && run.ctl.signal.reason !== "superseded";
      if (retry && ++this.errors >= 8) {    // keep failing: let readers retry instead of hanging
        for (const [c, list] of this.waiters) list.forEach(f => f.fail(err)); this.waiters.clear(); this.errors = 0;
      }
      if (retry) await new Promise(r => setTimeout(r, Math.min(4000, 300 * this.errors)));
    } finally {
      this.inflight.delete(s); this.workers--;
      if (!this.dead) setImmediate(() => this.pump());
    }
  }
  // Drop memory blocks furthest from the picture first.
  trim(lo){
    const excess = this.blocks.size - Math.floor(KEEP / (BLOCK * CHUNK));
    if (excess <= 0) return;
    const here = Math.floor(lo / BLOCK);
    const busy = new Set([...this.readers].map(r => Math.floor(r.chunk / BLOCK)));
    for (const [s, run] of this.inflight) {
      for (let b = Math.floor(s / BLOCK); b <= Math.floor((run.end - 1) / BLOCK); b++) busy.add(b);
    }
    const far = [...this.blocks.keys()].filter(b => Math.abs(b - here) > 2 && !busy.has(b))
      .sort((a, b) => Math.abs(b - here) - Math.abs(a - here));
    for (const b of far.slice(0, excess)) {
      for (let c = b * BLOCK; c < Math.min(this.n, (b + 1) * BLOCK); c++) this.have[c] = 0;
      this.blocks.delete(b);
    }
  }

  close(){
    this.dead = true;
    this.initial.abort();
    for (const run of this.inflight.values()) run.ctl.abort();
    for (const [, list] of this.waiters) list.forEach(f => f.fail(new Error("closed"))); this.waiters.clear();
    this.blocks.clear();
  }
  stats(){ let got = 0; if (this.have) for (let c = 0; c < this.n; c++) got += this.have[c]; return { size: this.size, cached: got * CHUNK, connections: this.workers }; }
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
    stats(id){ const s = streams.get(id); return s ? s.stats() : null; },
    shutdown(){ for (const s of streams.values()) s.close(); streams.clear(); server.close(); server.closeAllConnections(); }
  };
}
module.exports = { create };
