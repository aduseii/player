// Downloads: saves films and episodes the person picked to a folder of theirs, one at a time, and plays no part in finding them.
//  - reads with several connections, and carries on where it stopped after a pause, a lost connection or a restart,
//  - gives way to what is being watched: pace() says when to hold still and when to go slowly,
//  - links run out and hold a login, so they are never written down. relink() finds the same file again when one is needed,
//  - a file is only given its real name once every byte is there. Until then it ends in .part.
"use strict";
const fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");

const MB = 1 << 20, PIECE = 16 * MB, WORKERS = 4, SPARE = 200 * MB, QUIET = 20000;
const VIDEO = /\.(mkv|mp4|m4v|mov|avi|ts|m2ts|webm|wmv|mpg|mpeg|flv)$/i;
const say = (m, more) => Object.assign(new Error(m), { say: m, ...more });
const GB = 1024 ** 3, size = b => (b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(b / MB))} MB`);

/* ---------- names Windows accepts ---------- */
const clean = (s, n = 120) => { const t = String(s || "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n).replace(/[. ]+$/, ""); return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) ? t + "_" : t; };
const two = n => String(n).padStart(2, "0");
// Where a file goes inside the folder: a film on its own, episodes under the show and its season. Only video endings are ever used.
function placeOf(t, file, url = ""){
  let leaf = ""; try { leaf = decodeURIComponent(new URL(url).pathname); } catch {}
  const ext = ((VIDEO.exec(file || "") || VIDEO.exec(leaf) || [])[0] || ".mkv").toLowerCase(), name = clean(t.name) || "Video";
  if (t.season != null) { const ep = t.label ? " " + clean(t.label, 80) : ""; return [name, t.season ? `Season ${t.season}` : "Specials", clean(`${name} S${two(t.season)}E${two(t.episode)}${ep}`, 180) + ext]; }
  const y = /^\d{4}/.exec(t.year || ""); return [(t.type === "file" ? name.replace(VIDEO, "") : name + (y ? ` (${y[0]})` : "")) + ext];
}
/* ---------- which of the sources found to save ---------- */
const alikeSize = (a, b) => Math.abs(a.size - b.size) <= a.size * .02;
const same = (a, b) => (a.file && b.file ? a.file === b.file && (!a.size || !b.size || alikeSize(a, b)) : !a.file && !b.file && !!a.size && !!b.size && a.res === b.res && alikeSize(a, b));
// want: the version picked, for this video or for another episode of the show. strict: part of the file is here already, so only that very file will do.
function pick(rows, want, strict){
  const all = rows.flatMap(r => [r, ...(r.spares || [])]), l = all.filter(r => r.cached !== false);
  const it = l.find(r => same(r, want)); if (it || strict) return it || null;
  const near = x => [...x].sort((a, b) => Math.abs((a.size || 0) - (want.size || 0)) - Math.abs((b.size || 0) - (want.size || 0)))[0];
  return (want.binge && l.find(r => r.binge === want.binge)) || (want.group && l.find(r => r.group === want.group && r.res === want.res && r.source === want.source))
    || near(l.filter(r => r.res === want.res)) || l.filter(r => r.res && r.res < want.res).sort((a, b) => b.res - a.res)[0] || near(l) || null;
}

function create({ file, seal, unseal, pictures, relink, agent, pace = () => "", onChange = () => {}, onDone = () => {}, awake = () => {}, trash }){
  let list = null, now = null, saveT = 0, tellT = 0, timer = null, closed = false;
  const links = new Map();   // id -> { url, headers }: only ever in memory

  /* ---------- what is remembered ---------- */
  function load(){
    if (list) return list;
    try { list = JSON.parse(unseal(fs.readFileSync(file))); } catch { list = []; }
    for (const d of list) if (d.state === "active") d.state = "waiting";   // Crave closed while it was busy: it carries on
    return list;
  }
  function save(){ clearTimeout(saveT); saveT = 0; if (!list) return; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".new", seal(JSON.stringify(list)), { mode: 0o600 }); fs.renameSync(file + ".new", file); } catch {} }
  const find = id => load().find(d => d.id === id);
  const got = d => (d.state === "done" ? d.size : (d.parts || []).reduce((a, b) => a + b, 0));
  const pictureOf = (d, k) => { const f = d.pics && d.pics[k]; return f && fs.existsSync(path.join(pictures, f)) ? pathToFileURL(path.join(pictures, f)).href : ""; };
  function view(d){
    const missing = d.state === "done" && !fs.existsSync(d.path), n = got(d), run = now && now.d === d ? now : null, speed = run ? run.speed() : 0, total = d.size || d.want.size || 0;
    return { id: d.id, video: d.title.video, title: d.title, poster: pictureOf(d, "poster") || d.title.poster || "", art: pictureOf(d, "art") || d.title.art || "", res: d.want.res || 0, words: d.words || "", file: d.file || "", state: missing ? "missing" : d.state, why: d.why || "", held: run ? run.held : "", got: n, size: total, exact: !!d.size, part: total ? Math.min(1, n / total) : 0, speed, left: speed && total ? Math.round((total - n) / speed) : 0, path: d.path || "", folder: d.root, at: d.at, ended: d.ended || 0 };
  }
  const views = () => load().map(view);
  function tell(soon){ if (soon) { clearTimeout(tellT); tellT = 0; onChange(views()); return; } if (!tellT) tellT = setTimeout(() => { tellT = 0; onChange(views()); }, 500); }
  function set(d, state, why = ""){ d.state = state; d.why = why; save(); tell(true); }

  /* ---------- pictures, so the list looks right without a connection ---------- */
  async function keepPictures(d){
    d.pics = {};
    for (const k of ["poster", "art"]) { const u = d.title[k]; if (!/^https?:/i.test(u || "")) continue;
      try { const r = await fetch(u, { headers: { "User-Agent": agent }, signal: AbortSignal.timeout(20000) }), t = /^image\/(jpeg|png|webp|svg\+xml)/.exec(r.headers.get("content-type") || ""); if (!r.ok || !t) { if (r.body) await r.body.cancel(); continue; }
        const b = Buffer.from(await r.arrayBuffer()); if (b.length > 8 * MB) continue; const f = `${d.id}-${k}.${{ jpeg: "jpg", "svg+xml": "svg" }[t[1]] || t[1]}`; fs.mkdirSync(pictures, { recursive: true }); await fs.promises.writeFile(path.join(pictures, f), b); d.pics[k] = f; } catch {} }
    if (find(d.id)) save(); else dropPictures(d);
  }
  function dropPictures(d){ for (const f of Object.values(d.pics || {})) fs.rm(path.join(pictures, f), { force: true }, () => {}); }

  /* ---------- the queue: one at a time ---------- */
  function next(){
    if (closed) return; clearTimeout(timer); timer = null; if (now) return;
    const t = Date.now(), wait = load().filter(d => d.state === "waiting"), d = wait.find(x => !(x.later > t)); awake(!!d);
    if (!d) { if (wait.length) timer = setTimeout(next, Math.max(1000, Math.min(...wait.map(x => x.later)) - t)); return; }
    now = job(d); set(d, "active");
    now.done.then(() => "", e => e).then(e => {
      const j = now; now = null; if (closed) return; clearTimeout(j.saver);
      if (!e && d.state === "removed") fs.rm(d.path, { force: true }, () => {});
      else if (!e) { d.ended = Date.now(); delete d.parts; links.delete(d.id); set(d, "done"); onDone(view(d)); }
      else if (e.stopped) save();                                       // paused or removed: its state is already set
      else if (e.later) { d.later = Date.now() + e.later; set(d, "waiting", e.say); }
      else set(d, "failed", e.say || wordsFor(e, d));
      next();
    });
  }
  function wordsFor(e, d){
    if (e.code === "ENOSPC") return `There is no room left in ${d.root}.`;
    if (["EFBIG", "EINVAL"].includes(e.code)) return "This drive can't hold a file this big. Drives set up as FAT32 stop at 4 GB. Choose another folder or a smaller version.";
    if (["ENOENT", "ENXIO", "EIO", "ENODEV", "ENOTDIR"].includes(e.code)) return `Crave can't reach ${d.root}. Is the drive plugged in?`;
    if (["EACCES", "EPERM", "EROFS"].includes(e.code)) return `Windows doesn't let Crave save in ${d.root}. Choose another folder.`;
    return "It stopped. Try again.";
  }

  /* ---------- one download ---------- */
  function job(d){
    const stop = new AbortController(), meter = [], j = { d, held: "", saver: 0, stop: () => stop.abort() };
    const speed = () => { const t = Date.now(), m = meter.filter(x => t - x.t < 5000); return m.length > 1 ? Math.round(m.reduce((a, x) => a + x.n, 0) / Math.max(.5, (t - m[0].t) / 1000)) : 0; };
    const count = n => { const t = Date.now(), l = meter[meter.length - 1]; if (l && t - l.t < 250) l.n += n; else { meter.push({ t, n }); if (meter.length > 40) meter.shift(); } };
    const nap = ms => new Promise(r => { const t = setTimeout(done, ms); function done(){ clearTimeout(t); stop.signal.removeEventListener("abort", done); r(); } stop.signal.addEventListener("abort", done); });
    const halt = () => { if (stop.signal.aborted) throw Object.assign(new Error("stopped"), { stopped: true }); };
    j.speed = speed;
    let link = links.get(d.id) || null, relinks = 0, asking = null, fh = null, most = WORKERS, misses = 0, top = 0, single = false;
    // One look-up at a time, however many connections found the link dead.
    function fresh(dead){
      if (link && link !== dead) return link;
      return asking = asking || (async () => {
        if (relinks++ > 3) throw say("The link keeps being refused. Choose another version.");
        const r = await relink({ title: d.title, cloud: d.cloud, want: d.want, strict: got(d) > 0 || !!d.exact }); halt();
        if (!r || !r.url) throw say((r && r.why) || "This version isn't offered any more. Choose another one.", r && r.later ? { later: r.later } : {});
        if (r.row && !d.exact) { d.want = { ...d.want, res: r.row.res, size: r.row.size, file: r.row.file }; d.words = r.row.words || d.words; d.file = r.row.file; }
        link = { url: r.url, headers: r.headers || null }; links.set(d.id, link); return link;
      })().finally(() => { asking = null; });
    }
    async function ask(a, b, signal){
      const l = await fresh(null), r = await fetch(l.url, { headers: { ...(l.headers || {}), "User-Agent": agent, Range: `bytes=${a}-${b}`, "Accept-Encoding": "identity" }, redirect: "follow", signal });
      if ([401, 403, 404, 410].includes(r.status)) { if (r.body) await r.body.cancel(); if (link === l) { link = null; links.delete(d.id); } await fresh(l); throw say("refused", { again: true }); }
      if (r.status === 429 || r.status === 503) { if (r.body) await r.body.cancel(); most = Math.max(1, most - 1); throw say("busy", { again: true, wait: 3000 }); }
      if (r.status !== 206 && r.status !== 200) { if (r.body) await r.body.cancel(); throw say(`error ${r.status}`, { again: true }); }
      return r;
    }
    // Asks for the first byte to learn how big the file is, and that it is a video at all.
    async function measure(){
      for (let i = 0; ; i++) { halt();
        try {
          const r = await ask(0, 0, AbortSignal.any([stop.signal, AbortSignal.timeout(60000)])), type = r.headers.get("content-type") || "", m = /\/(\d+)$/.exec(r.headers.get("content-range") || "");
          const n = r.status === 206 && m ? +m[1] : +r.headers.get("content-length") || 0; if (r.body) await r.body.cancel(); single = r.status !== 206;
          if (/^(text\/|application\/(json|xml))/i.test(type) || /mpegurl|dash\+xml/i.test(type)) throw say(/mpegurl|dash/i.test(type) ? "This version is a stream in pieces, which can't be saved. Choose another one." : "The link led to a page, not a video. Choose another version.");
          if (!n) throw say("The server doesn't say how big this file is, so it can't be saved safely. Choose another version.");
          // debrid services answer with a short notice instead of the film while they are still fetching it
          if (n < 60 * MB && n < d.want.size * .2) throw say("Your debrid service isn't ready with this file yet. Try again later, or choose another version.");
          return n;
        } catch (e) { halt(); if (e.say && !e.again) throw e; if (i >= 4) throw say("No answer from the server. Crave tries again by itself.", { later: 60000 }); await nap(e.wait || 1000 * 2 ** i); }
      }
    }
    async function room(need){
      let s; try { s = await fs.promises.statfs(d.root); } catch { return; }
      const free = s.bavail * s.bsize; if (free < need + SPARE) throw say(`Not enough room in ${d.root}. This needs ${size(need)} and ${size(free)} is free.`);
    }
    async function piece(i){
      const from = i * PIECE + d.parts[i], end = Math.min(d.size, (i + 1) * PIECE), ctl = new AbortController(), signal = AbortSignal.any([stop.signal, ctl.signal]); let last = Date.now(), buf = [], n = 0;
      const guard = setInterval(() => { if (Date.now() - last > QUIET || pace() === "hold") ctl.abort(); }, 500);
      const flush = async () => { if (!n) return; const b = Buffer.concat(buf, n); buf = []; n = 0; let w = 0; while (w < b.length) w += (await fh.write(b, w, b.length - w, i * PIECE + d.parts[i] + w)).bytesWritten; d.parts[i] += b.length; tell(); };
      try {
        const r = await ask(from, end - 1, signal), m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get("content-range") || "");
        if (!m || +m[1] !== from || +m[3] !== d.size) { await r.body.cancel(); throw m && +m[3] !== d.size ? say("The file changed while it was being saved. Remove it and start again.") : say("range", { again: true }); }
        for await (const part of r.body) { last = Date.now(); count(part.length); if (from + part.length > end) throw say("too much", { again: true }); buf.push(part); n += part.length; if (n >= MB) await flush();
          if (d.parts[i] + n > end - i * PIECE) throw say("The server sent more than it said. Choose another version.");
          if (j.held === "slow") { const s = speed(); top = Math.max(top, s); if (s > top * .4) await nap(120); last = Date.now(); } else top = Math.max(top, speed()); }
        await flush(); misses = 0;
      } catch (e) { if (n) { await flush(); misses = 0; } throw e; } finally { clearInterval(guard); }
    }
    async function worker(k){
      for (;;) { halt(); if (k >= most) return;
        j.held = pace(); if (j.held === "hold" || (j.held && k)) { tell(); await nap(1000); if (busy.size === 0 && d.parts.every((p, i) => full(i))) return; continue; }
        const i = d.parts.findIndex((p, x) => !busy.has(x) && !full(x)); if (i < 0) return; busy.add(i);
        let bad = null; try { await piece(i); } catch (e) { bad = e; } busy.delete(i); if (!bad) continue; const e = bad;
        halt(); if (e.code && /^E(NOSPC|FBIG|INVAL|NOENT|NXIO|IO|NODEV|ACCES|PERM|ROFS|BADF)$/.test(e.code)) throw e; if (e.say && !e.again) throw e; if (pace() === "hold") continue; if (++misses > 12) throw say("The connection was lost. Crave tries again by itself.", { later: 60000 }); await nap(e.wait || Math.min(8000, 400 * 2 ** Math.min(5, misses))); }
    }
    const busy = new Set(), full = i => d.parts[i] >= Math.min(PIECE, d.size - i * PIECE);
    // A server that can't send a part of a file: read from start to end in one go. A pause then starts over.
    async function straight(){
      const l = await fresh(null), r = await fetch(l.url, { headers: { ...(l.headers || {}), "User-Agent": agent, "Accept-Encoding": "identity" }, signal: stop.signal }); if (!r.ok) throw say("The server refused. Try again later.");
      d.parts = d.parts.map(() => 0); let at = 0;
      try { for await (const part of r.body) { while (pace() === "hold") { j.held = "hold"; tell(); await nap(1000); halt(); } j.held = ""; if (at + part.length > d.size) throw say("The server sent more than it said. Choose another version."); let w = 0; while (w < part.length) { const i = Math.floor(at / PIECE), n = Math.min(part.length - w, (i + 1) * PIECE - at); await fh.write(part, w, n, at); d.parts[i] += n; at += n; w += n; } count(part.length); tell(); } }
      catch (e) { halt(); if (e.say || e.code) throw e; throw say("The connection was lost. Crave tries again by itself.", { later: 60000 }); }
    }
    j.done = (async () => {
      fs.mkdirSync(d.root, { recursive: true }); const n = await measure();
      if (d.size && d.size !== n) { if (got(d)) d.parts = null; }                         // a different copy: begin again
      d.size = n; if (!d.path) { const p = path.join(d.root, ...placeOf(d.title, d.file, link && link.url)); d.path = free(p, d); }
      const part = d.path + ".part"; fs.mkdirSync(path.dirname(part), { recursive: true });
      if (!Array.isArray(d.parts) || d.parts.length !== Math.ceil(n / PIECE) || !fs.existsSync(part)) d.parts = Array(Math.ceil(n / PIECE)).fill(0);
      await room(n - got(d)); fh = await fs.promises.open(part, fs.existsSync(part) ? "r+" : "w+");
      // what is written down may never be ahead of what is on the disk
      const keep = async () => { const was = [...d.parts]; try { await fh.datasync(); const live = d.parts; d.parts = was; save(); d.parts = live; } catch {} if (!stop.signal.aborted && fh) j.saver = setTimeout(keep, 5000); }; j.saver = setTimeout(keep, 5000); tell(true);
      try {
        if (single) await straight(); else { const r = await Promise.allSettled(Array.from({ length: WORKERS }, (_, k) => worker(k).catch(e => { if (!stop.signal.aborted) { j.bad = j.bad || e; stop.abort(); } throw e; }))); if (j.bad) throw j.bad; const e = r.find(x => x.status === "rejected"); if (e) throw e.reason; }
        halt(); if (got(d) !== n) throw say("The connection was lost. Crave tries again by itself.", { later: 5000 });
        await fh.sync();
      } finally { clearTimeout(j.saver); const h = fh; fh = null; if (h) { try { await h.datasync(); } catch {} try { await h.close(); } catch {} } }
      if (fs.statSync(part).size !== n) throw say("The saved file isn't complete. Remove it and start again.");
      if (fs.existsSync(d.path)) d.path = free(d.path, d); await fs.promises.rename(part, d.path);
    })();
    return j;
  }
  // The same name again gets (2), so nothing of the person's is ever written over.
  function free(p, d){ const e = path.extname(p), b = p.slice(0, -e.length); let f = p, n = 2; while (fs.existsSync(f) || fs.existsSync(f + ".part") || load().some(x => x !== d && x.path === f)) f = `${b} (${n++})${e}`; return f; }

  /* ---------- what the page can ask ---------- */
  let seq = 0;
  // items: { title, want: { res, size, file, binge, group, source }, words, row: { url, headers } or null, exact, cloud }
  function add(items, root){
    if (!path.isAbsolute(String(root || ""))) throw say("Choose a folder first."); let n = 0;
    for (const x of items.slice(0, 200)) { if (!x || !x.title || !x.title.video) continue; const had = load().find(d => d.title.video === x.title.video);
      if (had) { if (had.state !== "failed" && !(had.state === "done" && !fs.existsSync(had.path))) continue; dropFile(had, false); list.splice(list.indexOf(had), 1); dropPictures(had); }
      const d = { id: `d${Date.now().toString(36)}${(seq++).toString(36)}`, title: x.title, want: x.want || {}, words: String(x.words || ""), file: String((x.exact && x.want && x.want.file) || ""), exact: !!x.exact, cloud: x.cloud || null, root: String(root), state: "waiting", at: Date.now() };
      if (x.row && /^https?:\/\//i.test(x.row.url || "")) links.set(d.id, { url: x.row.url, headers: x.row.headers || null }); list.push(d); n++; keepPictures(d); }
    save(); tell(true); next(); return n;
  }
  function pause(id){ for (const d of load()) if ((!id || d.id === id) && (d.state === "active" || d.state === "waiting")) { const run = now && now.d === d; d.later = 0; set(d, "paused"); if (run) now.stop(); } }
  function resume(id){ for (const d of load()) if ((!id && d.state === "paused") || (d.id === id && ["paused", "failed", "waiting"].includes(d.state))) { d.later = 0; set(d, "waiting"); } next(); }
  function first(id){ const d = find(id); if (!d || d.state === "done") return; list.splice(list.indexOf(d), 1); list.unshift(d); d.later = 0; const n = now && now.d; if (n && n !== d) { n.state = "waiting"; now.stop(); } if (d.state !== "active") set(d, "waiting"); next(); }
  function dropFile(d, finished){ if (d.path && d.state !== "done") { try { fs.rmSync(d.path + ".part", { force: true }); } catch {} } if (finished || d.state !== "done") for (let p = path.dirname(d.path || d.root), i = 0; i < 2 && p.length > d.root.length && p.startsWith(d.root); i++, p = path.dirname(p)) { try { fs.rmdirSync(p); } catch { break; } } }
  // Takes it off the list. A finished file stays on the disk unless del is set, and then goes to the Recycle Bin.
  async function remove(id, del){
    const d = find(id); if (!d) return;
    if (d.state === "done") { if (del && fs.existsSync(d.path)) await trash(d.path); }
    else { const j = now && now.d === d ? now : null; d.state = "removed"; if (j) { j.stop(); await j.done.catch(() => {}); } }
    const i = list.indexOf(d); if (i >= 0) list.splice(i, 1); links.delete(id); if (d.state !== "done" || del) dropFile(d, del); dropPictures(d); save(); tell(true); next();
  }
  return {
    list: views, add, pause, resume, first, remove, start: () => { load(); next(); }, path: id => { const d = find(id); return d && d.state === "done" ? d.path : d && d.path ? d.path + ".part" : ""; },
    busy: () => !!now, close(){ closed = true; clearTimeout(timer); clearTimeout(tellT); if (now) { now.d.state = "waiting"; clearTimeout(now.saver); now.stop(); } save(); }
  };
}
module.exports = { create, pick, placeOf };
