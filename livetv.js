// Live TV on Windows. Keeps one connection to the provider, turns the channel into MP4 pieces the page can play
// (the picture is copied when possible, the sound becomes AAC), and records from the same connection.
// The screens are in live/ (built from aduseii/crave-live-tv, player/). Their side of this is player/src/desktop.js.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { spawn } = require("node:child_process");

const AGENT = "CraveLiveTV/1.0 (Windows)";
const KEEP_MS = 60000, KEEP_BYTES = 160e6;      // what stays in memory: lets a recording start at the moment on screen
const SILENT = 6000;                            // a channel this quiet is dialled again (longer when it always sends in big gulps)
const wait = ms => new Promise(r => setTimeout(r, ms));
const quiet = f => { try { return f(); } catch { return undefined; } };

// A GET that follows redirects and puts up with the untidy HTTP some providers send.
function get(url, { timeout = 12000, onReq, hops = 6 } = {}){
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch { return reject(new Error("bad address")); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error("bad address"));
    const req = (u.protocol === "https:" ? https : http).get(u, { headers: { "User-Agent": AGENT, Accept: "*/*" }, insecureHTTPParser: true, agent: false }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.destroy(); if (!hops) return reject(new Error("too many redirects"));
        let to; try { to = new URL(res.headers.location, u).href; } catch { return reject(new Error("bad redirect")); }
        return resolve(get(to, { timeout, onReq, hops: hops - 1 }));
      }
      resolve(res);
    });
    if (onReq) onReq(req);
    req.setTimeout(timeout, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

// Reads what FFmpeg says about a stream. Streams are named by their id, because their order can change between runs.
function readStreams(text){
  const video = [], audio = [], seen = new Set();
  for (const l of text.split(/\r?\n/)) {
    const m = l.match(/^\s*Stream #0:\d+\[(0x[\da-f]+)\](?:\(([^)]*)\))?: (Video|Audio): (\w+)(.*)$/i);
    if (!m || seen.has(m[1])) continue; seen.add(m[1]);
    if (m[3] === "Video") {
      if (/attached pic/.test(l)) continue;
      const size = m[5].match(/, (\d{2,5})x(\d{2,5})/);
      video.push({ id: m[1], codec: m[4], ok: !!size, plain: /yuvj?420p\b/.test(m[5]) && !/High (10|4)/.test(m[5]), ten: /yuv420p10/.test(m[5]) });
    } else audio.push({ id: m[1], codec: m[4], lang: (m[2] || "").split(",")[0], ok: !/, 0 channels/.test(m[5]) && /\d+ Hz/.test(m[5]) });
  }
  return { video: video.filter(x => x.ok)[0] || null, audio: audio.filter(x => x.ok), waiting: video.some(x => !x.ok) || audio.some(x => !x.ok) || (!video.length && !audio.length) };
}
const langs = quiet(() => new Intl.DisplayNames(["en"], { type: "language" }));
function langName(code, i){ let n = ""; if (code && code !== "und") n = quiet(() => langs.of(code)) || code; return n && n !== code ? n : n ? n.toUpperCase() : `Sound ${i + 1}`; }

function create({ ffmpeg, folder, tmp, encoder = async () => null, encoderArgs = {}, onRecorded = () => {}, onLogin = () => {} }){
  let hub = null, out = null, rec = null, turn = 0, ids = 0, closedAt = 0;
  const run = (args, stdio = ["pipe", "pipe", "pipe"]) => { const p = spawn(ffmpeg(), ["-hide_banner", ...args], { windowsHide: true, stdio }); p.on("error", () => {}); if (p.stdin) p.stdin.on("error", () => {}); return p; };

  /* ---- the one connection to the provider ---- */
  class Hub {
    constructor(urls){ this.id = ++ids; this.urls = urls; this.parts = []; this.bytes = 0; this.taps = new Set(); this.last = Date.now(); this.dead = false; this.ear = setInterval(() => this.listen(), 1000); }
    push(d){
      const at = Date.now(); if (this.up && this.last > this.up) this.gap = Math.max(this.gap || 0, at - this.last); this.last = at; this.parts.push({ at, d }); this.bytes += d.length;
      while (this.parts.length > 1 && (at - this.parts[0].at > KEEP_MS || this.bytes > KEEP_BYTES)) this.bytes -= this.parts.shift().d.length;
      for (const f of this.taps) f(d);
    }
    since(ms){ const t = Date.now() - ms; let i = this.parts.length; while (i > 0 && this.parts[i - 1].at >= t) i -= 1; return this.parts.slice(Math.max(0, i - 1)).map(x => x.d); }
    async open(){
      let err;
      for (let i = 0; i < this.urls.length && !this.dead; i += 1) {
        for (let again = 0; again < (i ? 1 : 2) && !this.dead; again += 1) {
          if (again) await wait(900);             // one-connection plans need a moment to notice that the last channel was closed
          try { await this.connect(this.urls[i]); this.at = i; return; } catch (e) { err = e; this.cut(); }
        }
      }
      throw err || new Error("closed");
    }
    // Resolves once the first bytes are here.
    async connect(url){
      const res = await get(url, { onReq: r => { this.req = r; } });
      if (this.dead) { res.destroy(); throw new Error("closed"); }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.destroy(); throw new Error(`HTTP ${res.statusCode}`); }
      if (/mpegurl/i.test(res.headers["content-type"] || "") || /\.m3u8(\?|$)/i.test(url)) { res.destroy(); await this.connectHls(url); return; }
      this.src = res; await this.flow(res, first => { if (/^\s*(#EXTM3U|<(!doctype|html))/i.test(first.subarray(0, 200).toString("latin1"))) throw new Error("not a video stream"); });
    }
    // HLS is read by FFmpeg and arrives here as an ordinary stream.
    async connectHls(url){
      this.hls = true;
      const p = this.proc = run(["-nostdin", "-loglevel", "error", "-user_agent", AGENT, "-rw_timeout", "15000000", "-i", url, "-map", "0:v:0?", "-map", "0:a?", "-c", "copy", "-f", "mpegts", "pipe:1"], ["ignore", "pipe", "ignore"]);
      await this.flow(p.stdout);
    }
    flow(s, check){
      return new Promise((resolve, reject) => {
        let started = false; const t = setTimeout(() => { s.destroy(); reject(new Error("no picture")); }, 14000);
        const end = () => { clearTimeout(t); if (!started) reject(new Error("no picture")); else if (this.current === s) this.again(); };
        s.on("data", d => {
          if (this.dead) return;
          if (!started) { try { if (check) check(d); } catch (e) { clearTimeout(t); s.destroy(); reject(e); return; } started = true; this.current = s; this.up = Date.now(); clearTimeout(t); resolve(); }
          if (this.seam) this.join(d); else this.push(d);
        });
        s.on("end", end); s.on("error", end); s.on("close", end);
      });
    }
    // After a redial many providers send the last few seconds again. Sent on as they are, the picture would jump back and
    // stutter, so the new stream is held for a moment until the place where the old one stopped turns up.
    join(d){
      const s = this.seam; if (d) { if (!s.size) { s.at = Date.now(); s.t = setTimeout(() => { if (this.seam === s && !this.dead) this.join(); }, 1600); } s.parts.push(d); s.size += d.length; }
      const all = Buffer.concat(s.parts), i = all.indexOf(s.tail); if (i < 0 && d && s.size < 12e6 && Date.now() - s.at < 1500) { s.parts = [all]; return; }
      this.seam = null; clearTimeout(s.t); this.push(i < 0 ? all : all.subarray(i + s.tail.length));
    }
    mark(){
      if (this.hls) return; const l = []; let n = 0; for (let i = this.parts.length - 1; i >= 0 && n < 4096; i -= 1) { l.unshift(this.parts[i].d); n += this.parts[i].d.length; }
      const tail = Buffer.concat(l).subarray(-4096); let pad = 0; for (const x of tail) if (x === 255) pad += 1; if (tail.length < 4096 || pad > 2048) return;   // filler would match anywhere
      this.seam = { tail: Buffer.from(tail), parts: [], size: 0, at: 0, t: 0 };
    }
    // Called once a second: a connection can stay open and send nothing.
    listen(){ if (!this.dead && !this.dialling && this.current && Date.now() - Math.max(this.last, this.up || 0) > Math.min(12000, Math.max(SILENT, 2 * (this.gap || 0)))) { this.cut(); this.again(); } }
    cut(){ if (this.seam) { clearTimeout(this.seam.t); this.seam = null; } this.current = null; if (this.req) this.req.destroy(); if (this.src) this.src.destroy(); if (this.proc) this.proc.kill(); this.req = this.src = this.proc = null; }
    // The provider hung up: dial again without disturbing a recording.
    async again(){
      if (this.dead || this.dialling) return; this.dialling = true; if (Date.now() - this.up > 20000) this.tries = 0;
      while (!this.dead && (this.tries = (this.tries || 0) + 1) <= 5) {
        this.cut(); await wait(300 * this.tries); if (this.dead) break;
        try { this.mark(); await this.connect(this.urls[this.at || 0]); this.dialling = false; return; } catch { /* next try */ }
      }
      this.dialling = false; this.close();
    }
    close(){ if (this.dead) return; this.dead = true; clearInterval(this.ear); this.cut(); closedAt = Date.now(); if (hub === this) hub = null; if (this.onclose) this.onclose(); }
  }

  /* ---- what is inside the stream ---- */
  async function look(h){
    if (h.streams) return h.streams;
    const began = Date.now(); let size = 400000, pause = 1200, res = null;
    for (;;) {
      while (!h.dead && h.bytes < size && Date.now() - began < pause) await wait(60);
      if (h.dead) throw new Error("closed");
      const data = Buffer.concat(h.parts.map(x => x.d));
      res = await new Promise(ok => {
        const p = run(["-f", "mpegts", "-probesize", "20000000", "-analyzeduration", "8000000", "-i", "pipe:0"], ["pipe", "ignore", "pipe"]); let t = "";
        p.stderr.on("data", d => { t += d; }); p.on("error", () => ok(null)); p.on("close", () => ok(readStreams(t))); p.stdin.end(data);
      });
      if (!res) throw new Error("the video tool did not start");
      if ((res.video || res.audio.length) && !res.waiting) break;
      if (Date.now() - began > 9000) { if (res.video || res.audio.length) break; throw new Error("no picture"); }
      size = h.bytes + 500000; pause = Date.now() - began + 700;
    }
    return (h.streams = res);
  }

  /* ---- what the page plays ---- */
  function closeOut(){ if (!out) return; const o = out; out = null; o.hub.taps.delete(o.feed); o.proc.kill(); quiet(() => o.ctl.close()); }
  async function start(h, { audio = 0, force = false, back = 0 }, me){
    const s = await look(h), hw = force || !s.video || !["h264", "hevc"].includes(s.video.codec) ? await encoder() : null;
    if (me !== turn || h.dead) throw new Error("closed");
    const copy = !!s.video && !force && ((s.video.codec === "h264" && s.video.plain) || (s.video.codec === "hevc" && (s.video.plain || s.video.ten)));
    const a = s.audio[Math.min(audio, s.audio.length - 1)];
    const args = ["-loglevel", "error", "-fflags", "+genpts+discardcorrupt", "-f", "mpegts", "-probesize", "3000000", "-analyzeduration", "2000000", "-i", "pipe:0"];
    if (s.video) args.push("-map", `0:i:${s.video.id}`, ...(copy ? ["-c:v", "copy", ...(s.video.codec === "hevc" ? ["-tag:v", "hvc1"] : [])]
      : ["-vf", "bwdif=mode=send_frame:deint=interlaced,scale='min(1920,iw)':-2", ...(encoderArgs[hw] || ["-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-crf", "20", "-pix_fmt", "yuv420p"]), "-bf", "0", "-g", "60", "-maxrate", "14M", "-bufsize", "14M"]));
    if (a) args.push("-map", `0:i:${a.id}`, "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000", "-af", "aresample=async=1000");
    args.push("-sn", "-dn", "-avoid_negative_ts", "make_zero", "-max_muxing_queue_size", "4096", "-f", "mp4", "-movflags", "+empty_moov+default_base_moof+frag_keyframe", "-frag_duration", "300000", "-flush_packets", "1", "pipe:1");
    const p = run(args, ["pipe", "pipe", "ignore"]), o = { hub: h, proc: p, ctl: null, feed: d => { if (p.stdin.writableLength > 60e6) p.kill(); else p.stdin.write(d); } };
    const body = new ReadableStream({ start(c){ o.ctl = c; }, cancel(){ if (out === o) closeOut(); } }, { highWaterMark: 64 });
    p.stdout.on("data", d => { quiet(() => o.ctl.enqueue(new Uint8Array(d))); });
    p.on("close", () => { if (out === o) closeOut(); }); p.on("error", () => { if (out === o) closeOut(); });
    closeOut(); out = o;
    for (const d of back ? h.since(back) : h.parts.map(x => x.d)) p.stdin.write(d);
    h.taps.add(o.feed); h.onclose = () => { quiet(() => p.stdin.end()); if (rec && rec.hub === h) recordStop(); };
    const names = s.audio.map((x, i) => langName(x.lang, i)), on = a ? s.audio.indexOf(a) : -1;
    const info = { id: h.id, audio: Math.max(0, on), copy, tracks: names.map((n, i) => ({ n: names.indexOf(n) !== i || names.lastIndexOf(n) !== i ? `${n} ${names.slice(0, i + 1).filter(x => x === n).length}` : n, on: i === on })) };
    return new Response(body, { headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store", "X-Live": encodeURIComponent(JSON.stringify(info)) } });
  }
  async function play({ urls, audio, force }){
    const me = ++turn; urls = (Array.isArray(urls) ? urls : []).filter(u => /^https?:\/\//i.test(u)).slice(0, 6); if (!urls.length) throw new Error("no address");
    // The same channel again (the page restarting itself): keep the connection, and any recording, if data is still arriving.
    if (hub && !hub.dead && hub.urls.join() === urls.join()) { if (Date.now() - hub.last > 8000) { hub.cut(); hub.up = 0; hub.again(); } }
    else {
      closeOut(); if (hub) { if (rec) recordStop(); hub.close(); }
      if (Date.now() - closedAt < 250) await wait(200); if (me !== turn) throw new Error("closed");
      const h = hub = new Hub(urls);
      try { await h.open(); } catch (e) { h.close(); throw e; }
    }
    if (me !== turn || !hub) throw new Error("closed");
    return start(hub, { audio, force, back: hub.streams ? 5000 : 0 }, me);
  }
  async function change({ id, audio, force }){ const me = ++turn; if (!hub || hub.dead || hub.id !== id) throw new Error("closed"); return start(hub, { audio, force, back: 5000 }, me); }
  function stop(){ turn += 1; closeOut(); if (rec) recordStop(); if (hub) hub.close(); }

  /* ---- recording ---- */
  const clean = s => String(s || "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90).replace(/[. ]+$/, "") || "Live TV";
  function freeName(base, ext){ const dir = folder(); fs.mkdirSync(dir, { recursive: true }); let f = path.join(dir, `${base}.${ext}`), n = 2; while (fs.existsSync(f)) f = path.join(dir, `${base} (${n++}).${ext}`); return f; }
  // Saved as it arrives, so a crash still leaves a playable file; turned into an MP4 at the end.
  function record({ id, name, from, behind }){
    if (rec) return { error: "Already recording." };
    if (!hub || hub.dead || hub.id !== id || !hub.streams) return { error: "Start a channel first." };
    const d = new Date(), z = n => String(n).padStart(2, "0"), base = `${clean(name)} ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}`;
    let raw, file; try { raw = freeName(`${base} (recording)`, "ts"); file = fs.createWriteStream(raw, { flags: "wx" }); } catch { return { error: "Crave can't save to the clips folder. Check it in Settings." }; }
    const r = rec = { hub, base, raw, file, from: String(from || name || ""), at: Date.now(), streams: hub.streams };
    r.tap = x => { if (!r.bad) file.write(x); };
    file.on("error", e => { r.bad = e; if (rec === r) recordStop(); });
    for (const x of hub.since(Math.min(50, Math.max(0, Number(behind) || 0)) * 1000)) r.tap(x);
    hub.taps.add(r.tap); return { ok: true };
  }
  const saving = new Set();
  function recordStop(){
    const r = rec; if (!r) return Promise.resolve(); rec = null; r.hub.taps.delete(r.tap);
    const job = finish(r).catch(e => ({ error: e.message })).then(x => { saving.delete(job); onRecorded({ ...x, from: r.from }); return x; });
    saving.add(job); return job;
  }
  async function finish(r){
    await new Promise(ok => { r.file.on("close", ok); if (r.bad) { r.file.destroy(); ok(); } else r.file.end(); });
    const size = quiet(() => fs.statSync(r.raw).size) || 0;
    if (size < 2000) { quiet(() => fs.unlinkSync(r.raw)); return { error: r.bad && r.bad.code === "ENOSPC" ? "The disk is full, so nothing was recorded." : "Nothing was recorded." }; }
    const v = r.streams.video, plain = v && ["h264", "hevc"].includes(v.codec), done = freeName(r.base, "mp4");
    const convert = (copyAudio, enc) => new Promise(ok => {
      const args = ["-nostdin", "-loglevel", "error", "-y", "-fflags", "+genpts+discardcorrupt", "-i", r.raw];
      if (v) args.push("-map", `0:i:${v.id}`, ...(plain ? ["-c:v", "copy", ...(v.codec === "hevc" ? ["-tag:v", "hvc1"] : [])] : ["-vf", "bwdif=mode=send_frame:deint=interlaced", ...(encoderArgs[enc] || ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p"])]));
      for (const a of r.streams.audio) args.push("-map", `0:i:${a.id}?`);
      args.push(...(copyAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k", "-ac", "2", "-af", "aresample=async=1000"]), "-sn", "-dn", "-max_muxing_queue_size", "4096", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", done);
      const p = run(args, ["ignore", "pipe", "ignore"]); let t = "", len = 0;
      p.stdout.on("data", d => { t = (t + d).slice(-3000); for (const m of t.matchAll(/out_time_(?:us|ms)=(\d+)/g)) len = Number(m[1]) / 1e6; });
      p.on("error", () => ok(0)); p.on("close", c => ok(c === 0 && len > 0.2 ? len : 0));
    });
    const aac = r.streams.audio.length > 0 && r.streams.audio.every(a => a.codec === "aac"), enc = v && !plain ? await encoder() : null;
    let len = await convert(aac, enc); if (!len && (aac || enc)) len = await convert(false, null);
    if (!len) { quiet(() => fs.unlinkSync(done)); return { path: r.raw, name: path.basename(r.raw), size, format: "ts", len: (Date.now() - r.at) / 1000 }; }
    quiet(() => fs.unlinkSync(r.raw));
    return { path: done, name: path.basename(done), size: fs.statSync(done).size, format: "mp4", len };
  }

  /* ---- requests from the page ---- */
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  async function handle(req){
    const u = new URL(req.url);
    if (u.pathname === "/proxy") {
      let r; try { r = await get(u.searchParams.get("u") || "", { timeout: 45000 }); } catch { return json({ error: "unreachable" }, 502); }
      const body = new ReadableStream({
        start(c){ r.on("data", d => { quiet(() => c.enqueue(new Uint8Array(d))); if (c.desiredSize < -200) r.pause(); }); r.on("end", () => quiet(() => c.close())); r.on("error", e => quiet(() => c.error(e))); r.on("aborted", () => quiet(() => c.error(new Error("cut off")))); },
        pull(){ r.resume(); }, cancel(){ r.destroy(); }
      });
      return new Response(body, { status: r.statusCode >= 200 && r.statusCode < 600 ? r.statusCode : 502, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    }
    if (req.method !== "POST") return json({}, 405);
    let b; try { b = JSON.parse(await req.text() || "{}"); } catch { return json({}, 400); }
    try {
      switch (u.pathname) {
        case "/live-api/play": return await play(b);
        case "/live-api/change": return await change(b);
        case "/live-api/stop": stop(); return json({ ok: true });
        case "/live-api/record": return json(record(b));
        case "/live-api/record-stop": recordStop(); return json({ ok: true });
        case "/live-api/tv-login": onLogin(String(b.u || ""), String(b.p || "")); return json({ ok: true });
        default: return json({}, 404);
      }
    } catch (e) { return json({ error: e.message }, 503); }
  }
  // Everything saved and closed; used before Crave quits or updates.
  async function shutdown(){ stop(); await Promise.all([...saving]); }
  return { handle, stop, shutdown, busy: () => !!rec || saving.size > 0, state: () => ({ hub, out, rec }) };
}
module.exports = { create, readStreams, get };
