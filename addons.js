// Movies and shows: talks to the add-ons the person adds (the Stremio add-on protocol) and to their own debrid account.
// Crave ships no sources of its own: only Cinemeta, Stremio's public catalogue of titles and pictures, is there from the start.
// Add-on links and debrid keys are logins. They stay in this process and in one encrypted file; the page never gets them,
// and no message or log may contain an address.
const fs = require("node:fs");
const path = require("node:path");
const S = require("./streams");

const CINEMETA = process.env.CRAVE_CINEMETA || "https://v3-cinemeta.strem.io";
const PICTURES = process.env.CRAVE_PICTURES || "https://images.metahub.space";
const LIBRARY = process.env.CRAVE_LIBRARY || "https://crave-live-tv.vercel.app/art/library.json"; // Crave's saved artwork; w lists the titles whose wide picture has the title written in it
const WEB = process.env.CRAVE_WEB || "https://crave-live-tv.vercel.app/watch";
const DEBRID = { rd: { name: "Real-Debrid", base: process.env.CRAVE_RD || "https://api.real-debrid.com/rest/1.0", check: "/user" }, tb: { name: "TorBox", base: process.env.CRAVE_TB || "https://api.torbox.app/v1/api", check: "/user/me" } };
const TB = [["torrents", "torrent_id"], ["usenet", "usenet_id"], ["webdl", "web_id"]];
const VIDEO = /\.(mkv|mp4|m4v|mov|avi|ts|m2ts|webm|wmv|mpg|mpeg|flv)$/i;
const DAY = 864e5, enc = encodeURIComponent;
const say = m => Object.assign(new Error(m), { say: m });
const text = (x, n = 300) => (typeof x === "string" || typeof x === "number" ? String(x).slice(0, n) : "");
const link = x => (/^https?:\/\//i.test(x || "") ? String(x) : "");
const list = x => (Array.isArray(x) ? x : []);

function create({ file, seal, unseal, onPart = () => {}, agent = "Crave" }){
  let data = null, seq = 0;
  /* ---------- the saved setup ---------- */
  function load(){
    if (data) return data;
    try { data = JSON.parse(unseal(fs.readFileSync(file))); } catch { data = null; }
    data = Object.assign({ addons: [], prefs: {}, debrid: {} }, data);
    if (!data.addons.some(a => a.base === CINEMETA)) data.addons.unshift({ id: "cinemeta", base: CINEMETA, on: true, at: 0, m: { name: "Cinemeta", description: "Titles, pictures and episode lists", types: ["movie", "series"], resources: [], catalogs: [] } });
    return data;
  }
  function save(){
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".new", seal(JSON.stringify(data)), { mode: 0o600 }); fs.renameSync(file + ".new", file);
  }

  /* ---------- asking ---------- */
  async function getJson(url, ms, options){
    let r; try { r = await fetch(url, { headers: { "User-Agent": agent, Accept: "application/json" }, signal: AbortSignal.timeout(ms), ...options }); } catch (e) { throw say(e.name === "TimeoutError" ? "It took too long to answer." : "It did not answer. Check your connection."); }
    if (!r.ok) { if (r.body) r.body.cancel().catch(() => {}); throw Object.assign(say(`It answered with error ${r.status}.`), { status: r.status }); }
    try { return await r.json(); } catch { throw say("It sent something Crave can't read."); }
  }
  const memo = new Map();
  function once(url, ms = 25000, keep = 30 * 60000){
    const had = memo.get(url); if (had && Date.now() - had.at < had.keep) return had.p;
    const p = getJson(url, ms); memo.set(url, { p, at: Date.now(), keep }); p.catch(() => memo.delete(url));
    if (memo.size > 400) memo.delete(memo.keys().next().value);
    return p;
  }

  /* ---------- add-ons ---------- */
  function slim(m){
    const res = list(m.resources).map(r => (typeof r === "string" ? { name: r } : r)).filter(r => r && r.name).map(r => ({ name: String(r.name), types: list(r.types || m.types).map(String), ids: list(r.idPrefixes || m.idPrefixes).map(String) }));
    const catalogs = list(m.catalogs).filter(c => c && c.id && c.type).map(c => {
      const extra = list(c.extra).length ? list(c.extra).filter(x => x && x.name) : list(c.extraSupported).map(name => ({ name, isRequired: list(c.extraRequired).includes(name), options: name === "genre" ? c.genres : undefined }));
      const get = n => extra.find(x => x.name === n), genre = get("genre"), must = extra.filter(x => x.isRequired).map(x => x.name);
      return { type: String(c.type), id: String(c.id), name: text(c.name, 80) || String(c.id), genres: list(genre && genre.options).map(String).slice(0, 200), needGenre: must.includes("genre"),
        search: !!get("search") && must.every(n => n === "search"), browse: must.every(n => n === "genre") && (!must.length || list(genre.options).length > 0), skip: !!get("skip") };
    });
    return { id: text(m.id, 120), name: text(m.name, 60) || "Add-on", description: text(m.description, 200), version: text(m.version, 20), logo: link(m.logo), types: list(m.types).map(String), resources: res, catalogs, setup: !!(m.behaviorHints && m.behaviorHints.configurationRequired) };
  }
  function baseOf(given){
    let s = String(given || "").trim().replace(/^stremio:\/\//i, "https://"); if (!s) throw say("Paste the add-on's link first.");
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    let u; try { u = new URL(s); } catch { throw say("That link isn't valid."); }
    return u.origin + u.pathname.replace(/\/(?:manifest\.json|configure)?\/*$/i, "");
  }
  async function manifest(base){
    let m; try { m = await getJson(base + "/manifest.json", 25000); } catch (e) { throw say(e.status ? `That add-on answered with error ${e.status}.` : "No add-on answered at that link. Copy the one that ends in manifest.json."); }
    if (!m || !m.id || !m.resources) throw say("That link isn't an add-on.");
    return slim(m);
  }
  async function add(given){
    const base = baseOf(given), m = await manifest(base), d = load();
    if (m.setup) throw say(`${m.name} has to be set up on its own page first. Then copy the link it gives you.`);
    const had = d.addons.find(a => a.base === base);
    if (had) Object.assign(had, { m, at: Date.now(), on: true }); else d.addons.push({ id: `a${Date.now().toString(36)}${(seq++).toString(36)}`, base, on: true, at: Date.now(), m });
    save(); return m.name;
  }
  const find = id => { const a = load().addons.find(x => x.id === id); if (!a) throw say("That add-on is no longer there."); return a; };
  function change(id, what){
    const d = load(), a = find(id), i = d.addons.indexOf(a);
    if (what === "remove") { if (a.base !== CINEMETA) d.addons.splice(i, 1); } else if (what === "on" || what === "off") a.on = what === "on";
    else if (what === "up" && i > 0) d.addons.splice(i - 1, 0, d.addons.splice(i, 1)[0]); else if (what === "down") d.addons.splice(i + 1, 0, d.addons.splice(i, 1)[0]);
    save(); return state();
  }
  // Add-ons change what they offer, so each one is asked again once a day (and Cinemeta the first time).
  let checking = null;
  function refresh(all){
    return checking = checking || Promise.all(load().addons.filter(a => a.on && (all || Date.now() - a.at > DAY)).map(a => manifest(a.base).then(m => { a.m = m; a.at = Date.now(); a.bad = ""; return true; }, e => { a.bad = e.say || "It did not answer."; return false; })))
      .then(r => { if (r.some(Boolean)) save(); return state(); }).finally(() => { checking = null; });
  }
  const active = () => load().addons.filter(a => a.on);
  const gives = (a, name, type, id) => a.m.resources.some(r => r.name === name && (!r.types.length || r.types.includes(type)) && (!r.ids.length || r.ids.some(p => id.startsWith(p))));
  function state(){
    const d = load();
    return {
      addons: d.addons.map(a => ({ id: a.id, name: a.m.name, host: new URL(a.base).host, description: a.m.description, version: a.m.version, logo: a.m.logo, on: a.on, builtin: a.base === CINEMETA, bad: a.bad || "", catalogs: a.m.catalogs.length, streams: a.m.resources.some(r => r.name === "stream") })),
      catalogs: active().flatMap(a => a.m.catalogs.map((c, n) => ({ ...c, key: `${a.id}|${n}`, from: a.m.name }))),
      prefs: { ...S.DEFAULTS, ...d.prefs }, debrid: Object.entries(DEBRID).map(([id, s]) => ({ id, name: s.name, linked: !!d.debrid[id] })), shared: !!d.pass, stale: d.addons.some(a => a.on && Date.now() - a.at > DAY)
    };
  }
  function prefs(patch){
    const d = load(), out = { ...d.prefs };
    for (const [k, v] of Object.entries(patch || {})) if (k in S.DEFAULTS && typeof v === typeof S.DEFAULTS[k]) out[k] = v;
    d.prefs = out; save(); return state();
  }

  /* ---------- titles ---------- */
  const imdb = id => /^tt\d+$/.test(id);
  const tile = m => ({ id: String(m.id), type: String(m.type || ""), name: text(m.name, 200), poster: link(m.poster) || (imdb(m.id) ? `${PICTURES}/poster/small/${m.id}/img` : ""), wide: m.posterShape === "landscape", year: text(m.releaseInfo, 20), rating: text(m.imdbRating, 5) });
  async function catalog(key, { genre, skip, search } = {}){
    const [id, n] = String(key).split("|"), a = find(id), c = a.m.catalogs[+n]; if (!c) throw say("That list is no longer there.");
    const g = genre || (c.needGenre && !search ? c.genres[0] : ""), extra = [g && `genre=${enc(g)}`, search && `search=${enc(search)}`, skip && c.skip && `skip=${+skip}`].filter(Boolean).join("&");
    if (skip && !c.skip) return [];
    const r = await once(`${a.base}/catalog/${enc(c.type)}/${enc(c.id)}${extra ? "/" + extra : ""}.json`);
    return list(r && r.metas).filter(m => m && m.id && m.name).map(m => ({ ...tile(m), type: String(m.type || c.type) }));
  }
  const ytId = x => (/^[\w-]{6,20}$/.test(x || "") ? x : "");
  async function meta(type, id){
    // Cinemeta knows ids that start with tt; anything else belongs to the add-on that listed it
    const from = active().filter(a => gives(a, "meta", type, id) || (a.base === CINEMETA && /^tt\d/.test(id))); let m = null, bad = null;
    from.sort((a, b) => (b.base === CINEMETA) - (a.base === CINEMETA));
    for (const a of from) { try { const r = await once(`${a.base}/meta/${enc(type)}/${enc(id)}.json`); if (r && r.meta && r.meta.name) { m = r.meta; break; } } catch (e) { bad = e; } }
    if (!m) throw say(bad ? "The details didn't load. " + bad.say : "None of your add-ons has details for this title.");
    const lib = imdb(id) ? await Promise.race([once(LIBRARY, 8000, DAY).catch(() => null), new Promise(r => setTimeout(r, 1500))]) : null;
    const names = x => list(x).map(y => text(y, 60)).filter(Boolean).slice(0, 6), hints = m.behaviorHints || {};
    return {
      ...tile(m), id, type, background: link(m.background) || (imdb(id) ? `${PICTURES}/background/medium/${id}/img` : ""), logo: link(m.logo) || (imdb(id) ? `${PICTURES}/logo/medium/${id}/img` : ""), titled: !!lib && list(lib.w).includes(id), runtime: text(m.runtime, 30), genres: names(m.genres || m.genre), about: text(m.description, 2000), cast: names(m.cast), director: names(m.director), play: text(hints.defaultVideoId, 200) || id,
      trailer: ytId((list(m.trailerStreams)[0] || {}).ytId || (list(m.trailers)[0] || {}).source),
      videos: list(m.videos).filter(v => v && v.id).map((v, i) => ({ id: String(v.id), season: Number.isFinite(+v.season) && v.season != null ? +v.season : 1, episode: +(v.episode || v.number) || i + 1, name: text(v.name || v.title, 200), at: Date.parse(v.released || v.firstAired) || 0, thumb: link(v.thumbnail), about: text(v.overview || v.description, 600) }))
        .sort((a, b) => a.season - b.season || a.episode - b.episode)
    };
  }

  /* ---------- streams: every add-on is asked at once and the list is put together again as each one answers ---------- */
  let last = null; // { type, raw, waiting, failed }
  function result(job){
    const c = S.combine(job.raw, load().prefs, job.type);
    const row = s => ({ url: s.url, headers: s.headers, name: s.name, about: s.about, file: s.file, from: s.from, res: s.res, source: s.source, hdr: s.hdr, codec: s.codec, audio: s.audio, langs: s.langs, multi: s.multi, size: s.size, seeds: s.seeds, cached: s.cached, service: s.service, group: s.group, binge: s.binge });
    return { rows: c.rows.map(s => ({ ...row(s), spares: s.spares.map(row) })), found: c.found, hidden: c.hidden, unusable: job.unusable, notes: job.notes, waiting: [...job.waiting], failed: job.failed, sources: job.sources };
  }
  async function streams(type, id, token, aside){   // aside: a download is asking, which must not disturb the list on the screen
    const from = active().filter(a => gives(a, "stream", type, id)), job = { type, raw: [], notes: [], unusable: 0, waiting: new Set(from.map(a => a.m.name)), failed: [], sources: from.length }; if (!aside) last = job;
    await Promise.all(from.map(async (a, n) => {
      try {
        const r = await once(`${a.base}/stream/${enc(type)}/${enc(id)}.json`, 60000, 5 * 60000);
        list(r && r.streams).forEach((s, i) => {
          const p = S.parse(s, a.m.name, n * 10000 + i); if (p) { job.raw.push(p); return; }
          if (s && (s.infoHash || s.ytId || s.nzbUrl)) job.unusable++;
          else if (s && (s.name || s.description || s.title)) job.notes.push({ from: a.m.name, text: [s.name === a.m.name ? "" : s.name, s.description || s.title].filter(Boolean).join(": ").replace(/\s+/g, " ").slice(0, 240) }); // an add-on's own message, such as an expired debrid account
        });
      } catch (e) { job.failed.push({ name: a.m.name, why: e.say || "It did not answer." }); }
      job.waiting.delete(a.m.name); if (token && last === job && job.waiting.size) onPart({ token, ...result(job) });
    }));
    return result(job);
  }
  const again = () => (last ? result(last) : null);   // after a setting changed: same results, sorted and filtered anew
  async function best(type, id, was){ const r = await streams(type, id); return { pick: S.alike(r.rows, was), found: r.found, failed: r.failed }; }

  /* ---------- the person's own debrid files ---------- */
  async function call(id, at, form, key = load().debrid[id]){
    const s = DEBRID[id]; if (!s || !key) throw say("Link your debrid account first.");
    try { return await getJson(s.base + at, 40000, { method: form ? "POST" : "GET", headers: { Authorization: `Bearer ${key}`, "User-Agent": agent }, body: form ? new URLSearchParams(form) : undefined }); }
    catch (e) { throw say(e.status === 401 || e.status === 403 ? `${s.name} refused this key.` : `${s.name}: ${e.say}`); }
  }
  async function debridLink(id, key){
    const k = String(key || "").trim(); if (!DEBRID[id] || !/^[\w.-]{8,200}$/.test(k)) throw say("That doesn't look like an API key.");
    await call(id, DEBRID[id].check, null, k); load().debrid[id] = k; save(); return state();
  }
  function debridUnlink(id){ delete load().debrid[id]; save(); return state(); }
  async function cloud(){
    const d = load().debrid, out = [], failed = [];
    const jobs = [
      d.rd && call("rd", "/torrents?limit=500").then(r => list(r).filter(t => t.status === "downloaded").forEach(t => out.push({ service: "rd", from: "Real-Debrid", id: String(t.id), n: 0, name: text(t.filename), size: +t.bytes || 0, at: Date.parse(t.added) || 0 }))),
      ...(d.tb ? TB.map(([k], n) => call("tb", `/${k}/mylist?limit=1000`).then(r => list(r && r.data).filter(t => t.download_finished !== false && list(t.files).length).forEach(t => out.push({ service: "tb", from: "TorBox", id: String(t.id), n, name: text(t.name), size: +t.size || 0, at: Date.parse(t.created_at) || 0 }))).catch(e => { if (!n) throw e; })) : []) // usenet and web downloads need a paid plan
    ];
    await Promise.all(jobs.filter(Boolean).map(j => j.catch(e => failed.push(e.say)))); 
    return { files: out.sort((a, b) => b.at - a.at), failed };
  }
  const leaf = p => String(p || "").split("/").pop();
  async function cloudFiles({ service, id, n }){
    let l;
    if (service === "rd") {
      const t = await call("rd", `/torrents/info/${enc(id)}`), on = list(t.files).filter(f => f.selected), links = list(t.links);
      // when the counts differ, Real-Debrid packed the files together and the names can't be matched to links
      l = on.length === links.length ? on.map((f, i) => ({ name: leaf(f.path), size: +f.bytes || 0, ref: links[i] })) : links.map((x, i) => ({ name: links.length > 1 ? `${t.filename} (part ${i + 1})` : text(t.filename), size: 0, ref: x, any: true }));
    } else {
      const r = await call("tb", `/${TB[n][0]}/mylist?id=${enc(id)}`), t = Array.isArray(r && r.data) ? r.data[0] : r && r.data;
      l = list(t && t.files).map(f => ({ name: f.short_name || leaf(f.name), size: +f.size || 0, ref: String(f.id) }));
    }
    return l.filter(f => f.any || VIDEO.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  async function cloudOpen({ service, id, n }, ref){
    if (service === "rd") { const r = await call("rd", "/unrestrict/link", { link: ref }); if (!link(r && r.download)) throw say("Real-Debrid did not send a link for this file."); return r.download; }
    const r = await call("tb", `/${TB[n][0]}/requestdl?token=${enc(load().debrid.tb)}&${TB[n][1]}=${enc(id)}&file_id=${enc(ref)}`);
    if (!link(r && r.data)) throw say("TorBox did not send a link for this file."); return r.data;
  }

  /* ---------- the setup saved by Crave on the web: its password brings over the same add-ons and debrid keys ---------- */
  async function fromWeb(code){
    const post = (at, body, cookie) => fetch(`${WEB}/api/${at}`, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }).catch(() => { throw say("Crave on the web did not answer. Try again in a minute."); });
    const c = String(code || "").trim(); if (!c) throw say("Enter your password first.");
    const r = await post("login", { code: c }); if (r.status === 401) throw say(await r.json().then(j => j.error).catch(() => "") || "That password isn't right."); if (!r.ok) throw say(r.status === 429 ? "Too many wrong tries. Wait a minute." : "Crave on the web did not answer. Try again in a minute.");
    const cookie = String(r.headers.get("set-cookie") || "").split(";")[0], s = await post("setup", {}, cookie).then(x => (x.ok ? x.json() : null)).catch(() => null);
    if (!s) throw say("Crave on the web didn't send your setup. Try again in a minute.");
    const val = k => s[k] && s[k].v, d = load(), names = [], failed = [];
    for (const a of list(val("addons"))) { try { names.push(await add(a.base)); } catch { failed.push(text(a.name, 60) || "An add-on"); } }
    for (const id of Object.keys(DEBRID)) { const k = val(`debrid.${id}`); if (typeof k === "string" && k) { d.debrid[id] = k; names.push(DEBRID[id].name); } }
    d.pass = cookie; save();
    if (!names.length) throw say(failed.length ? `${failed.join(", ")} did not answer.` : "There are no add-ons saved in Crave on the web yet.");
    return { names, failed };
  }

  /* ---------- where things were left, shared with the person's other devices ---------- */
  // Sends this device's notes and gives back everyone's, or null when this device was never given the password.
  async function places(mine, pass = load().pass){
    if (!pass) return null;
    const r = await fetch(`${WEB}/api/places`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: pass }, body: JSON.stringify(mine || {}), signal: AbortSignal.timeout(15000) }).catch(() => { throw say("Crave on the web did not answer."); });
    if (r.status === 401 && load().pass){ delete data.pass; save(); } if (!r.ok) throw say("Crave on the web did not answer.");
    const fresh = String(r.headers.get("set-cookie") || "").split(";")[0]; if (fresh && load().pass){ data.pass = fresh; save(); }
    return r.json();
  }

  const api = { places, state, add, change, refresh, prefs, catalog, meta, streams, again, best, debridLink, debridUnlink, cloud, cloudFiles, cloudOpen, fromWeb };
  // One door for the page. Errors come back as plain words, never with an address in them.
  return { async handle(name, ...args){ if (!Object.hasOwn(api, name)) return { error: "Unknown request." }; try { return { ok: await api[name](...args) }; } catch (e) { return { error: e.say || "Something went wrong. Try again." }; } } };
}
module.exports = { create };
