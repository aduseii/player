// Movies and shows: browsing, title pages, sources and their settings. addons.js (main process) talks to the add-ons;
// this file draws, and hands what was picked to the player through window.CraveTitles (see src/crave.html).
(() => {
"use strict";
const C = window.CraveTitles; if (!C) return;
const root = document.getElementById("view-discover");

/* ---------------- small helpers ---------------- */
function h(tag, props, ...kids){
  const el = document.createElement(tag);
  for (const [k, x] of Object.entries(props || {})) { if (x == null || x === false) continue; if (k.startsWith("on")) el.addEventListener(k.slice(2), x); else if (k === "value") el.value = x; else el.setAttribute(k, x === true ? "" : x); }
  el.append(...kids.flat(9).filter(x => x != null && x !== false && x !== "")); return el;
}
function icon(d){ const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("class", "i"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); for (const x of d.split("|")) { const p = document.createElementNS(s.namespaceURI, "path"); p.setAttribute("d", x); s.append(p); } return s; }
const I = { back: "M15 5l-7 7 7 7", play: "M7 4.5v15l12-7.5z", again: "M4 12a8 8 0 1 0 2.6-5.9L4 8.5|M4 4v4.5h4.5", gear: "M4 7h9M17 7h3M4 17h3M11 17h9|M15 4.5v5M9 14.5v5", x: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", check: "M5 12.5l4.5 4.5L19 7.5", dl: "M12 4v11M7 10l5 5 5-5M5 20h14", pause: "M8 5v14M16 5v14", folder: "M3 6h6l2 2h10v11H3z", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7" };
const playIcon = () => { const s = icon(I.play); s.firstChild.setAttribute("fill", "currentColor"); return s; };
const btn = (label, onclick, cls = "", more = {}) => h("button", { type: "button", class: `btn ${cls}`.trim(), onclick, ...more }, label);
const iconBtn = (d, label, onclick, more = {}) => h("button", { type: "button", class: "iconbtn", title: label, "aria-label": label, onclick, ...more }, d === "play" ? playIcon() : icon(d));
async function ask(name, ...args){ let r; try { r = await C.ask(name, ...args); } catch { r = null; } if (!r || r.error) throw new Error((r && r.error) || "Something went wrong. Try again."); return r.ok; }
const GB = 1024 ** 3, size = b => (!b ? "" : b >= GB ? `${(b / GB).toFixed(b >= 100 * GB ? 0 : 1)} GB` : `${Math.round(b / 1048576)} MB`);
const resName = r => (!r ? "Other" : r === 2160 ? "4K" : `${r}p`);
const two = n => String(n).padStart(2, "0"), tag = v => `S${two(v.season)}E${two(v.episode)}`;
const day = t => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
const isShow = t => t !== "movie";
// a picture that shows the title's name while it loads, or for good if it never does
function pic(src, name, cls){ const box = h("span", { class: `dv-pic ${cls || ""}` }, h("span", { class: "dv-noart", "aria-hidden": "true" }, name)); if (src) { const i = h("img", { alt: "", loading: "lazy", src }); i.onload = () => box.classList.add("ok"); i.onerror = () => i.remove(); box.append(i); } return box; }
/* ---------------- artwork: logos and the page colour ---------------- */
// a small copy of a picture to read its pixels from; null when it can't be read
const readable = new Map();
// images.metahub.space only points on to live.metahub.space, and a browser may not read a picture through that detour.
function pixels(src, w, h1){
  const key = src + w; if (readable.has(key)) return readable.get(key);
  const p = new Promise(ok => { const i = new Image(); i.crossOrigin = "anonymous"; i.onerror = () => ok(null);
    i.onload = () => { try { const c = document.createElement("canvas"); c.width = w; c.height = h1; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0, w, h1); const d = x.getImageData(0, 0, w, h1).data; d.shape = i.naturalWidth / i.naturalHeight; ok(d); } catch { ok(null); } }; i.src = src.replace("//images.metahub.space/", "//live.metahub.space/"); });
  readable.set(key, p); return p;
}
// Pictures with their own title painted in, where the logo would say it twice.
const over = (M, name) => M && M.titled ? "" : logo(M && M.logo, name);
// The title's own logo without its empty edges, and white if it is too dark to read on black. Every logo covers about the same
// area, so a square one is not much bigger than a long thin one. Its name in our font when there is none.
function logo(src, name){
  const box = h("span", { class: "dv-logoart" }, h("span", { class: "dv-name" }, name)); if (!src) return box;
  const i = h("img", { alt: name }); let shape = 800 / 310;
  i.onload = () => { box.replaceChildren(i); const A = box.clientHeight ? box.clientWidth / box.clientHeight : 2.9, f = Math.min(1, Math.sqrt(.55 / Math.min(A / shape, shape / A))); i.style.width = i.style.height = `${f * 100}%`; };
  pixels(src, 200, 78).then(d => {
    if (d) { let l = 200, r = 0, t = 78, b = 0, light = 0, n = 0, any = 0;
      for (let y = 0; y < 78; y++) for (let x = 0; x < 200; x++) { const k = (y * 200 + x) * 4; if (d[k + 3] < 60) continue; any++; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); if (d[k + 3] > 120) { n++; if (Math.max(.3 * d[k] + .59 * d[k + 1] + .11 * d[k + 2], d[k] * .55) > 80) light++; } }
      if (!any) return; shape = (r - l + 1) / 200 * d.shape / ((b - t + 1) / 78); i.style.objectViewBox = `inset(${t / .78}% ${(199 - r) / 2}% ${(77 - b) / .78}% ${l / 2}%)`; if (light < n * .3) i.style.filter = "brightness(0) invert(1)"; }
    i.src = src; });
  return box;
}
// The page behind Home and a title takes the colour of its picture.
let tintNow = "";
async function tint(src, full){ // full: a title page, where the page goes on below the picture and stays in colour
  tintNow = src || ""; const st = document.documentElement.style; if (!src) { st.removeProperty("--c1"); st.removeProperty("--c2"); return; }
  const d = await pixels(src, 32, 18); if (tintNow !== src || !d) return;
  let R = 0, G = 0, B = 0, W = 0; for (let k = 0; k < d.length; k += 4) { const a = Math.max(d[k], d[k + 1], d[k + 2]), z = Math.min(d[k], d[k + 1], d[k + 2]), w = .05 + (a ? (a - z) / a : 0) * (a / 255); R += d[k] * w; G += d[k + 1] * w; B += d[k + 2] * w; W += w; }
  R /= W * 255; G /= W * 255; B /= W * 255; const a = Math.max(R, G, B), z = Math.min(R, G, B), m = a - z; let u = 0; if (m) u = a === R ? ((G - B) / m) % 6 : a === G ? (B - R) / m + 2 : (R - G) / m + 4;
  const hue = Math.round((u * 60 + 360) % 360), sat = Math.round(Math.min(.5, (full ? 2 : 1) * m / (1 - Math.abs(a + z - 1) || 1)) * 100);
  st.setProperty("--c1", `hsl(${hue} ${sat}% ${full ? 26 : 23}%)`); st.setProperty("--c2", full ? `hsl(${hue} ${sat}% 11%)` : `hsl(${hue} ${Math.round(sat * .7)}% 4%)`);
}
// How much shade white words need on a picture that fills the window, so a dark one is not made darker still: --sl for the left
// side, --sb for the bottom.
async function shade(el, src){
  const d = await pixels(src, 32, 18); if (!d) return;
  const need = (x1, y0, y1) => { const l = []; for (let y = y0; y < y1; y++) for (let x = 0; x < x1; x++) { const k = (y * 32 + x) * 4; l.push(.3 * d[k] + .59 * d[k + 1] + .11 * d[k + 2]); } l.sort((a, b) => a - b); return Math.max(.2, 1 - 68 / Math.max(1, l[Math.floor(l.length * .95)])).toFixed(2); };
  el.style.setProperty("--sl", need(16, 0, 11)); el.style.setProperty("--sb", need(32, 11, 18));
}
const known = new Map();
function details(m){ const k = m.type + m.id; if (!known.has(k)) { const p = ask("meta", m.type, m.id); known.set(k, p); p.catch(() => known.delete(k)); } return known.get(k); }

const loading = text => h("p", { class: "dv-wait", role: "status" }, h("i", {}), text);

// saved files: the screens are src/downloads.js
const DL = window.CraveDownloads ? window.CraveDownloads({ C, h, icon, I, btn, iconBtn, act: (...a) => act(...a), pic, size, resName, loading, ask, details, nameOf: t => nameOf(t), open: p => open(p), goTitle: (...a) => goTitle(...a), showPage: () => browse("downloads"), titleOf: (...a) => titleOf(...a), hasAddons: () => !!state && state.addons.some(a => a.on && a.streams), setup: () => open(setupPage()), playSaved: (d, at) => playSaved(d, at) }) : null;
const saved = video => (DL ? DL.saved(video) : null);

/* ---------------- what is remembered in this window's storage: my list and what was watched ---------------- */
let mine = C.store.get("mylist", []), watched = C.store.get("watched", {});
const inList = id => mine.some(m => m.id === id);
function toggleMine(m){ const had = inList(m.id); mine = had ? mine.filter(x => x.id !== m.id) : [{ id: m.id, type: m.type, name: m.name, poster: m.poster, year: m.year }, ...mine].slice(0, 500); C.store.set("mylist", mine); C.toast(had ? `${m.name} removed from My list` : `${m.name} added to My list`); }
function setWatched(id, on){ if (on) watched[id] = Date.now(); else delete watched[id]; C.store.set("watched", watched); }
/* ---------------- where things were left, the same on every device that uses the password ---------------- */
// Notes: { video id: { at, t, d (seconds), done or gone, m } }; t is 0 for an episode that is only next in line. The newest one wins.
let sharing = false, shareMore = false, shareAt = 0, sharedOn = true;
function myPlaces(){
  const out = {}, put = (id, p) => { if (id && !(out[id] && out[id].at >= p.at)) out[id] = p; };
  for (const e of C.entries()) {
    const t = e.title, at = e.updated; if (!t.id || !t.video || !at) continue;
    const m = { type: t.type, id: t.id, name: t.name, poster: t.poster, season: t.season, episode: t.episode };
    if (e.hide) { put(t.video, { at, gone: true }); if (e.done && t.next) put(t.next.id, { at: at + 1, gone: true }); }
    else if (e.done) { put(t.video, { at, done: true, m }); if (t.next && !(t.next.at > Date.now())) put(t.next.id, { at: at + 1, t: 0, d: 0, m: { ...m, season: t.next.season, episode: t.next.episode } }); }
    else if (e.pos > 5 && e.dur || e.queued) put(t.video, { at, t: e.queued ? 0 : e.pos, d: e.dur || 0, m });
  }
  return out;
}
function takePlaces(all){
  let news = false;
  for (const [video, p] of Object.entries(all || {}).sort((a, b) => a[1].at - b[1].at)) {
    let e = entryOf(video); if (e ? e.updated >= p.at : p.gone || !p.m) continue;
    // what this PC worked out itself: the episode after one that was finished here
    if (!e && !p.t && !p.done && C.entries().some(x => x.done && !x.hide && x.title.next && x.title.next.id === video && x.updated + 1 >= p.at)) continue;
    if (!e) { const m = p.m; e = { id: "title:" + video, url: null, kind: "title", name: nameOf({ ...m, year: "" }), pos: 0, dur: 0, marks: [], title: { type: m.type, id: m.id, name: m.name, poster: m.poster, art: "", video, ...(m.episode != null ? { season: m.season, episode: m.episode } : {}) } }; C.keep(e); }
    news = true; e.updated = p.at; e.queued = false;
    if (p.gone) e.hide = true;
    else if (p.done) { e.done = true; e.pos = 0; watched[video] = p.at; }
    else { e.hide = e.done = false; e.pos = p.t || 0; if (p.d) e.dur = p.d; e.queued = !p.t; }
  }
  if (news) { C.store.set("watched", watched); C.sorted(); }
  return news;
}
// wait: not again within so many milliseconds
async function share(wait = 0){
  if (!sharedOn || Date.now() - shareAt < wait) return; if (sharing) { shareMore = true; return; } sharing = true; shareAt = Date.now();
  try { const all = await ask("places", myPlaces()); if (!all) sharedOn = false; else if (takePlaces(all)) { if (homeRows) homeRows.draw(); const p = top(); if (p && !root.closest(".view").hidden && p.again) p.again(); } } catch {}
  sharing = false; if (shareMore) { shareMore = false; share(); }
}
addEventListener("focus", () => share(5000));
const entryOf = video => C.entries().find(e => e.title.video === video);
const left = e => (e && !e.done && e.pos > 5 && e.dur ? e.pos / e.dur : 0);
// one card per title: where it was left, or the episode after the one that was finished
function resumeList(type){
  const seen = new Set(), out = [];
  for (const e of [...C.entries()].sort((a, b) => b.updated - a.updated)) {
    const t = e.title; if (!t.id || seen.has(t.id)) continue; if (e.done && !e.hide && t.season != null && t.next === undefined) continue; seen.add(t.id); // finished on another device: that one also says what is next
    if (e.hide || (type && (type === "movie") !== !isShow(t.type))) continue;
    if (left(e)) out.push({ e, t, sub: t.season != null ? `S${t.season} E${t.episode}  ·  ${Math.max(1, Math.round((e.dur - e.pos) / 60))} min left` : `${Math.max(1, Math.round((e.dur - e.pos) / 60))} min left`, part: left(e) });
    else if (e.queued) out.push({ e, t, next: { id: t.video, season: t.season, episode: t.episode }, queued: true, part: 0 });
    else if (e.done && t.next && !(t.next.at > Date.now())) out.push({ e, t, next: t.next, sub: `Next: S${t.next.season} E${t.next.episode}`, part: 0 });
  }
  return out;
}

/* ---------------- pages: a stack with Back, each remembering how far down it was ---------------- */
let state = null, stack = [], mode = C.store.get("dvmode", "series"); if (mode === "all") mode = "series";
const top = () => stack[stack.length - 1];
function draw(){ const p = top(); root.replaceChildren(p.el); C.mark(p.kind || mode); tint(p.art || "", p.full); scrollTo(0, p.y || 0); }
function open(p){ if (top()) top().y = scrollY; stack.push(p); draw(); if (p.enter) p.enter(); }
function back(){ if (stack.length < 2) return; const p = stack.pop(); if (p.leave) p.leave(); draw(); if (p.home) { C.goHome(); return; } if (top().again) top().again(); }
const backBtn = () => h("button", { type: "button", class: "dv-back", onclick: back }, icon(I.back), "Back");
root.addEventListener("keydown", e => { if (e.key === "Escape" && stack.length > 1 && !e.target.closest("input,select")) { e.stopPropagation(); back(); } });
async function refreshState(ask1){ state = await ask1; return state; }

/* ---------------- browsing ---------------- */
const card = (m, onclick, sub, part, drop) => h("div", { class: "dv-card" }, h("button", { type: "button", class: "dv-hit", onclick, title: m.name }, pic(m.poster, m.name, m.wide ? "wide" : ""), part ? h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(part * 100)}%` })) : null, h("span", { class: "n" }, m.name), h("span", { class: "s" }, sub != null ? sub : String(m.year || "").replace(/[-–]$/, ""))), drop || null);
const titleCard = m => card(m, () => goTitle(m));
// Posters side by side; the one pointed at opens into its wide picture. Nothing is ever cropped: posters stay 2:3, pictures 16:9.
// items: { m, name, poster, art, line, sub, part, go, acts }. big: one is always open, its words are below it and it colours the page.
function openRow(name, items, { big, more, hide } = {}){
  let on = -1, t = 0, cells = []; const track = h("div", { class: "or-track" }), cap = big ? h("div", { class: "or-cap" }) : null;
  // rows stop with a whole poster at the left edge, never a cut one
  const H = () => track.clientHeight - 8, step = () => H() * 2 / 3 + 14, at = i => i * step() + (on >= 0 && i > on ? H() * 10 / 9 : 0);
  const slide = x => { let i = 0; while (i < cells.length - 1 && at(i) < x - 1) i++; track.scrollTo({ left: at(i), behavior: "smooth" }); };
  const go = d => () => slide(track.scrollLeft + d * step() * Math.max(1, Math.floor(track.clientWidth * .8 / step()))), prev = iconBtn(I.left, "Back", go(-1), { class: "dv-arrow prev" }), next = iconBtn(I.right, "More", go(1), { class: "dv-arrow next" });
  const ends = () => { prev.hidden = track.scrollLeft < 8; next.hidden = track.scrollLeft + track.clientWidth > track.scrollWidth - 8; }; track.addEventListener("scroll", ends, { passive: true }); new ResizeObserver(ends).observe(track);
  const el = h("section", { class: `or${big ? " big" : ""}` }, h("div", { class: "hs-head" }, h("h2", {}, name), more ? h("button", { type: "button", class: "linkbtn", onclick: more, "aria-label": `See all: ${name}` }, "See all") : null, hide ? h("button", { type: "button", class: "linkbtn", onclick: hide, "aria-label": `Hide: ${name}` }, "Hide") : null), h("div", { class: "dv-rail" }, track, prev, next), cap);
  function fill(list){ items = list; on = -1; cells = items.map(cell); track.replaceChildren(...cells); requestAnimationFrame(ends); if (big && items.length) show(0, true); }
  function cell(x, i){
    const wide = h("span", { class: "oc-w" });
    const b = h("button", { type: "button", class: `oc${x.poster ? "" : " file"}`, "aria-label": [x.name, x.sub].filter(Boolean).join(", "), onclick: () => x.go() },
      h("span", { class: "oc-p" }, x.poster ? pic(x.poster, x.name) : [pic(x.art, "", "wide"), h("b", {}, x.name), x.sub ? h("small", {}, x.sub) : null], x.part ? h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(x.part * 100)}%` })) : null), wide);
    b.addEventListener("pointermove", () => { if (on === i || t) return; t = setTimeout(() => { t = 0; if (b.matches(":hover")) show(i); }, 160); });
    b.addEventListener("pointerleave", () => { clearTimeout(t); t = 0; if (!big && on === i) shut(); });
    b.addEventListener("focus", () => { if (b.matches(":focus-visible")) show(i); }); b.addEventListener("blur", () => { if (!big && on === i) shut(); });
    b.wide = wide; return b;
  }
  function shut(){ if (cells[on]) cells[on].classList.remove("on"); on = -1; }
  async function show(i, quiet){
    shut(); on = i; const b = cells[i], x = items[i]; b.classList.add("on");
    let M = null; if (big) caption(x, null);
    if (x.m) try { M = await details(x.m); } catch {}
    if (!b.isConnected && !quiet) return; const art = (M && M.background) || x.art;
    if (!b.wide.firstChild) { const im = h("img", { class: "oc-a", alt: "" }); im.onload = () => b.classList.add("ready"); im.onerror = () => b.classList.add("bare"); if (art) im.src = art; else b.classList.add("bare");
      b.wide.append(im, h("i", { class: "oc-s" }), over(M, x.name)); if (x.part) b.wide.append(h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(x.part * 100)}%` }))); }
    if (on !== i) return; if (big) { caption(x, M); el.art = art; if (el.offsetParent) tint(art); }
    if (!quiet) { const see = () => { if (on !== i) return; const o = at(i), end = o + H() * 16 / 9 + (cells[0].offsetLeft - track.offsetLeft) * 2 - track.clientWidth; if (end > track.scrollLeft + 1) slide(end); else if (o < track.scrollLeft - 1) slide(o); }; see(); setTimeout(see, 500); }
  }
  function caption(x, M){
    const v = M && x.video ? M.videos.find(y => y.id === x.video) : null, about = (v && v.about) || (M && M.about) || "";
    cap.replaceChildren(h("div", {}, h("strong", {}, x.line || x.name), h("p", {}, [x.sub && x.sub + ".", about].filter(Boolean).join(" ") || " ")), x.acts ? h("div", { class: "or-acts" }, x.main ? act("play", x.main, "", x.go, { class: "ta main" }) : null, x.over ? act(I.again, "Start again", "", x.over) : null, x.acts.map(([n, f]) => h("button", { type: "button", class: "linkbtn", onclick: f }, n))) : "");
  }
  // a picture that arrives after the row was drawn
  function art(i, src){
    const x = items[i], b = cells[i]; if (!x || !b) return; x.art = src; const old = b.querySelector(".oc-p > .dv-pic"); if (old && !x.poster) old.replaceWith(pic(src, "", "wide"));
    if (b.wide.firstChild) { b.wide.replaceChildren(); b.classList.remove("ready", "bare"); if (on === i) show(i, true); }
  }
  fill(items || []); return { el, fill, art, recolour: () => { if (big && el.art) tint(el.art); } };
}
// Videos from this PC. Their pictures are read from the disk or made with ffmpeg, so most arrive a moment later.
function ownRow(name, files, opts){
  const r = openRow(name, files.map((e, i) => ({ name: C.label(e), poster: "", art: C.thumb(e, u => r.art(i, u)), sub: e.done ? "Watched" : "", go: () => C.playEntry(e) })), opts);
  return r;
}
const ghostRow = (name, big, more) => { const r = openRow(name, [], { big, more }); r.el.querySelector(".or-track").append(...Array.from({ length: 9 }, () => h("span", { class: "oc ghost" }, h("span", { class: "oc-p" }, h("span", { class: "dv-pic" }))))); return r; };
const asItem = (m, go) => ({ m, name: m.name, poster: m.wide ? "" : m.poster, art: m.wide ? m.poster : "", line: [m.name, m.year && m.year.replace(/[-–]$/, " to now")].filter(Boolean).join("  "), go: () => go(m) });
const minsLeft = e => `${Math.max(1, Math.round((e.dur - e.pos) / 60))} min left`;
// What was started and not finished, on this PC and from the add-ons, newest first
function continueItems(type, again){
  const drop = e => () => { for (const x of e.title ? C.entries().filter(y => y.title.id === e.title.id) : [e]) if (x.pos > 5 || x.done || x.queued) { x.hide = true; if (x.title) x.updated = Date.now(); } share(); C.changed(); again(); }, openT = t => goTitle({ id: t.id, type: t.type, name: t.name, poster: t.poster }), out = [];
  for (const x of resumeList(type || "")) { const n = x.next || x.t, sh = n.season != null;
    out.push({ at: x.e.updated, key: x.e.id, m: { type: x.t.type, id: x.t.id }, video: x.next ? x.next.id : x.t.video, name: x.t.name, poster: x.t.poster, art: x.t.art, part: x.part, line: sh ? `Season ${n.season}, Episode ${n.episode}${n.label || n.name && n !== x.t ? "  " + (n.label || n.name) : ""}` : x.t.name,
      sub: x.next ? "Next episode" : minsLeft(x.e), main: x.next ? `Play S${n.season} E${n.episode}` : "Resume", over: x.next ? null : () => resume(x.e, 0), go: () => (x.next && !x.queued ? playNext(x.t) : resume(x.e)), acts: [[sh ? "All episodes" : "Details", () => openT(x.t)], ["Remove", drop(x.e)]] }); }
  if (!type) for (const e of C.library()) if (!e.title && !e.hide && !e.done && e.pos > 5 && (!e.dur || e.pos < e.dur - 30))
    out.push({ at: e.updated || 0, key: e.id, name: C.label(e), poster: "", art: C.thumb(e), part: e.dur ? e.pos / e.dur : 0, line: C.label(e), sub: e.dur ? minsLeft(e) : "", main: "Resume", over: () => C.playEntry(e, 0), go: () => C.playEntry(e, e.pos), acts: [["Remove", drop(e)]] });
  return out.sort((a, b) => b.at - a.at).slice(0, 20);
}
function goTitle(m, video){ C.closeSearch(); const fromHome = root.closest(".view").hidden; if (fromHome) C.show(); if (fromHome) while (stack.length > 1) stack.pop(); const p = titlePage(m, video); p.home = fromHome; open(p); }
// The rows of Home, Shows and Movies: what you are in the middle of, then the lists of the catalogues
function rows(box, type){
  const cont = h("div", { class: "or-cont" }), rest = h("div", { class: "or-rest" }), kept = h("div", { class: "or-cont" }); let keptSig = ""; box.replaceChildren(cont, kept, rest); let sig = "", contRow = null, built = "", firstBig = null;
  const wants = c => c.browse && (!type || (type === "movie") === (c.type === "movie"));
  function top1(){
    const l = continueItems(type, () => { sig = ""; draw1(); }), s = JSON.stringify(l.map(x => [x.key, x.sub, x.art && x.art.length])); if (s === sig) { if (contRow) contRow.recolour(); else if (firstBig) firstBig.recolour(); return; } sig = s;
    contRow = l.length ? openRow("Continue watching", l, { big: true }) : null; cont.replaceChildren(...(contRow ? [contRow.el] : [])); if (contRow && contRow.el.offsetParent) contRow.recolour();
  }
  function lists(){
    if (!state) return; const all = state.catalogs.filter(wants), key = all.map(c => c.key).join() + !!contRow; if (key === built) return; built = key; firstBig = null;
    const l = type ? all : all.slice(0, 6), same = c => l.some(d => d !== c && d.name === c.name), kind = c => (c.type === "movie" ? "movies" : c.type === "series" ? "shows" : c.type);
    const see = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { see.unobserve(e.target); e.target.load(); } }), { rootMargin: "500px" });
    const out = l.map((c, i) => { const name = same(c) ? `${c.name} ${kind(c)}` : c.name, big = !contRow && !i, r = ghostRow(name, big, () => { if (!type) { C.show(); while (stack.length > 1) stack.pop(); } const p = listPage(c, name); p.home = !type; open(p); }); if (big) firstBig = r;
      r.el.load = () => ask("catalog", c.key, {}).then(x => { if (x.length) r.fill(x.slice(0, 30).map(m => asItem(m, goTitle))); else r.el.remove(); }, () => { r.el.remove(); built = ""; if (!rest.querySelector(".or")) rest.append(nothing()); }); see.observe(r.el); return r.el; });
    rest.replaceChildren(...out); if (!l.length) rest.append(nothing());
    filesSig = ""; files();
  }
  // the videos opened from this PC, under the first list; off unless asked for in Settings
  let filesRow = null, filesSig = "";
  function files(){
    const l = type || !C.filesOnHome() ? [] : C.library().filter(e => !e.title && !e.hide && (e.done || !(e.pos > 5))).slice(0, 12), s = l.map(e => e.id + !!e.done).join(); if (s === filesSig) return; filesSig = s;
    if (filesRow) filesRow.remove(); filesRow = l.length ? ownRow("Opened on this PC", l, { hide: C.hideFiles }).el : null; if (!filesRow) return;
    if (rest.children[1]) rest.children[1].before(filesRow); else rest.append(filesRow);
  }
  const nothing = () => h("div", { class: "blank" }, h("strong", {}, "The catalogue didn't load"), "Check your connection. You can still open files from this PC. ", h("p", {}, btn("Try again", () => { built = ""; reload(true).then(lists); })));
  // what is saved on this PC, which is all there is without a connection
  function keep(){ const l = DL ? DL.titles(type) : [], s = l.map(d => d.key + d.sub).join(); if (s === keptSig) return; keptSig = s; kept.replaceChildren(...(l.length ? [openRow("Downloaded", l, { more: () => browse("downloads") }).el] : [])); }
  function draw1(){ top1(); keep(); lists(); files(); }
  return { draw: draw1 };
}
function libTabs(el, now){
  const l = [["library", "Played"], ["mine", "My list"], ...(DL ? [["downloads", "Downloads"]] : []), ...(state && state.debrid.some(d => d.linked) ? [["files", "Debrid files"]] : [])]; el.hidden = false;
  el.replaceChildren(...l.map(([id, n]) => h("button", { type: "button", role: "radio", "aria-checked": String(id === now), onclick: () => (id === "library" ? C.showLibrary() : browse(id)) }, n)));
}
function browse(kind){ mode = kind; C.store.set("dvmode", kind); while (stack.length > 1) { const p = stack.pop(); if (p.leave) p.leave(); } if (first) first.clear(); C.show(); if (first && state) { draw(); first.render(); } }
function home(){
  let q = "", turn = 0, r = null, rType = ""; const body = h("div", { class: "dv-body" }), bar = h("div", { class: "dv-bar" }), el = h("div", { class: "dv" }, bar, body);
  const addons = () => h("button", { type: "button", class: "btn", onclick: () => open(setupPage()) }, icon(I.gear), "Add-ons");
  function render(){
    if (!state) return; if (top() !== page) return; const me = ++turn, text = q; C.mark(text ? "" : mode);
    if (text.length > 1) { r = null; tint(""); bar.replaceChildren(h("h1", {}, `Results for “${text}”`)); search(text, me); return; }
    if (mode === "mine" || mode === "files" || mode === "downloads") { r = null; tint(""); const seg = h("div", { class: "seg", role: "radiogroup", "aria-label": "What to show" }); libTabs(seg, mode); bar.replaceChildren(h("h1", {}, "Library"), seg); if (mode === "files") cloud(me); else if (mode === "downloads") body.replaceChildren(DL.page());
      else body.replaceChildren(mine.length ? h("div", { class: "dv-grid" }, mine.map(titleCard)) : h("div", { class: "blank" }, h("strong", {}, "Your list is empty"), "Open a movie or show and choose Add to my list.")); return; }
    bar.replaceChildren(h("h1", {}, mode === "movie" ? "Movies" : "Shows"), h("span", { class: "grow" }), addons());
    if (!r || rType !== mode) { const box = h("div", { class: "dv-rows" }); body.replaceChildren(...[state.addons.some(a => a.on && a.streams) ? null : welcome(() => { r = null; render(); }), box].filter(Boolean)); r = rows(box, mode); rType = mode; } r.draw();
  }
  function search(text, me){
    const lists = state.catalogs.filter(c => c.search), wait = loading("Searching…"), seen = new Set(), sec = {}; let open1 = lists.length; body.replaceChildren(wait);
    const own = C.library().filter(e => !e.title && C.label(e).toLowerCase().includes(text.toLowerCase())).slice(0, 12); if (own.length) body.prepend(ownRow("On this PC", own).el);
    if (!open1) wait.replaceWith(h("div", { class: "blank" }, h("strong", {}, "Nothing to search in"), "None of your add-ons can search."));
    lists.forEach(c => ask("catalog", c.key, { search: text }).catch(() => []).then(l => {
      if (me !== turn) return; const k = c.type === "movie" ? "Movies" : c.type === "series" ? "Shows" : c.type[0].toUpperCase() + c.type.slice(1), fresh = l.filter(m => !seen.has(m.type + m.id) && seen.add(m.type + m.id));
      if (fresh.length) { if (!sec[k]) { sec[k] = h("div", { class: "dv-grid" }); const s = h("section", { class: "dv-shelf" }, h("div", { class: "hs-head" }, h("h2", {}, k)), sec[k]); body.insertBefore(s, k === "Movies" && sec.Shows ? sec.Shows.parentNode : wait); } sec[k].append(...fresh.map(titleCard)); }
      if (!--open1) { wait.remove(); if (!seen.size && !own.length) body.replaceChildren(h("div", { class: "blank" }, h("strong", {}, `Nothing found for “${text}”`), "Check the spelling, or try fewer words.")); }
    }));
  }
  async function cloud(me){
    body.replaceChildren(loading("Loading your files…")); let r; try { r = await ask("cloud"); } catch (e) { r = { files: [], failed: [e.message] }; } if (me !== turn) return;
    const box = h("div", { class: "dv-list" }), show = t => box.replaceChildren(...r.files.filter(f => f.name.toLowerCase().replace(/[._]/g, " ").includes(t)).slice(0, 300).map(f => fileRow(f.name, [f.from, size(f.size), f.at && day(f.at)], () => open(filesPage(f))))); show("");
    body.replaceChildren(...[...r.failed.map(f => h("p", { class: "dv-note bad" }, f)), r.files.length ? h("input", { class: "search", type: "search", placeholder: "Filter your files", "aria-label": "Filter your files", oninput: e => show(e.target.value.trim().toLowerCase()) }) : null, r.files.length ? box : r.failed.length ? null : h("div", { class: "blank" }, h("strong", {}, "No finished files"), "What you save in your debrid account shows up here.")].filter(Boolean));
  }
  const page = { el, again: () => { if (!q && mode !== "files" && mode !== "downloads") render(); }, render, clear: () => { q = ""; }, find: t => { q = t.trim(); render(); } }; return page;
}
const fileRow = (name, bits, onclick, more) => { const b = h("button", { type: "button", class: "dv-file", onclick }, h("b", {}, name), h("span", {}, bits.filter(Boolean).join(", "))); return more ? h("div", { class: "dv-filex" }, b, more) : b; };
function listPage(c, name){
  const grid = h("div", { class: "dv-grid" }), end = h("div", { class: "dv-end" }), genre = c.genres.length ? h("select", { "aria-label": "Genre", onchange: () => start() }, c.needGenre ? null : h("option", { value: "" }, "All genres"), c.genres.map(g => h("option", { value: g }, g))) : null;
  let skip = 0, busy = false, done = false, turn = 0; const seen = new Set();
  const see = new IntersectionObserver(e => { if (e[0].isIntersecting) more(); }, { rootMargin: "900px" });
  function start(){ turn++; skip = 0; busy = done = false; seen.clear(); grid.replaceChildren(); more(); }
  async function more(){
    if (busy || done) return; busy = true; const me = turn; end.replaceChildren(loading("Loading…"));
    try { const l = await ask("catalog", c.key, { genre: genre ? genre.value : "", skip }); if (me !== turn) return; const fresh = l.filter(m => !seen.has(m.id) && seen.add(m.id)); grid.append(...fresh.map(titleCard)); skip += l.length; done = !fresh.length; end.replaceChildren(seen.size ? "" : h("div", { class: "blank" }, "Nothing here.")); }
    catch (e) { if (me !== turn) return; done = true; end.replaceChildren(h("p", { class: "dv-note" }, e.message), btn("Try again", () => { done = false; more(); }, "sm")); }
    busy = false; if (!done) { see.unobserve(end); see.observe(end); }
  }
  return { el: h("div", { class: "dv" }, h("div", { class: "dv-bar" }, backBtn(), h("h1", {}, name), h("span", { class: "grow" }), genre), grid, end), enter: () => { see.observe(end); more(); }, leave: () => see.disconnect() };
}
function filesPage(item){
  const box = h("div", { class: "dv-list" }, loading("Loading…"));
  async function play(f, at){
    try { const url = await ask("cloudOpen", item, f.ref), id = `cloud:${item.service}:${item.id}:${f.name}`; C.play({ id, url, name: f.name, release: f.name, title: { type: "file", name: f.name, video: id, item: { service: item.service, id: item.id, n: item.n }, ref: f.ref } }, at); } catch (e) { C.toast(e.message, true); }
  }
  return { play, el: h("div", { class: "dv" }, h("div", { class: "dv-bar" }, backBtn(), h("h1", {}, item.name)), box), enter: () => ask("cloudFiles", item).then(l => box.replaceChildren(...(l.length ? l.map(f => fileRow(f.name, [size(f.size)], () => play(f), DL && DL.cloudFile(item, f))) : [h("div", { class: "blank" }, "There is no video in here.")])), e => box.replaceChildren(h("p", { class: "dv-note bad" }, e.message))) };
}

/* ---------------- a title ---------------- */
const act = (d, label, note, onclick, more = {}) => h("button", { type: "button", class: "ta", onclick, ...more }, d === "play" ? playIcon() : icon(d), h("span", {}, label), note ? h("em", {}, note) : null);
const bestOf = r => { const s = r && r.rows[0]; return s ? [resName(s.res), s.audio.find(a => /atmos/i.test(a)) || s.hdr[0] || s.audio[0]].filter(Boolean).join(", ") : ""; };
const startAgain = e => act(I.again, "Start again", "", () => resume(e, 0));
const versions = r => (r && r.rows.length ? `${r.rows.length} version${r.rows.length > 1 ? "s" : ""}${r.waiting && r.waiting.length ? " so far" : ""}` : r && !(r.waiting || []).length ? "None found" : "Looking…");
const facts = M => h("p", { class: "dv-facts" }, [M.year.replace(/[-–]$/, " to now").replace(/-/, "–"), M.runtime.replace(/^(\d+) min$/, (x, n) => (n >= 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : x)), M.genres.slice(0, 2).join(", "), M.rating && `IMDb ${M.rating}`].filter(Boolean).map(x => h("span", {}, x)));
const short = t => { const s = String(t || "").replace(/&amp;/g, "&"); if (s.length < 320) return s; const c = s.slice(0, 320), i = c.lastIndexOf(". "); return i > 120 ? c.slice(0, i + 1) : c.replace(/\s\S*$/, "") + "…"; };
// The picture fills the window, whole; the words lie on its left and `low` is the strip along the bottom of the first screen
function heroOf(info, low){
  const art = h("div", { class: "dv-art" }), el = h("div", { class: `dv-hero${low ? "" : " low"}` }, art, h("div", { class: "dv-info" }, backBtn(), info), low || null);
  return { el, set: src => { if (!src) { el.classList.add("low"); return; } const i = h("img", { alt: "" }); i.onload = () => i.classList.add("ok"); i.onerror = () => { i.remove(); el.classList.add("low"); }; i.src = src; art.replaceChildren(i); shade(art, src); } };
}
// cards side by side, with an arrow at each end while there is more
function strip(cells){
  const track = h("div", { class: "st-track" }, cells), w = () => (cells[1] ? cells[1].offsetLeft - cells[0].offsetLeft : 1), go = d => () => track.scrollTo({ left: (Math.round(track.scrollLeft / w()) + d * Math.max(1, Math.floor(track.clientWidth * .85 / w()))) * w(), behavior: "smooth" });
  const prev = iconBtn(I.left, "Back", go(-1), { class: "dv-arrow prev" }), next = iconBtn(I.right, "More", go(1), { class: "dv-arrow next" }), ends = () => { prev.hidden = track.scrollLeft < 8; next.hidden = track.scrollLeft + track.clientWidth > track.scrollWidth - 8; };
  track.addEventListener("scroll", ends, { passive: true }); new ResizeObserver(ends).observe(track);
  return { el: h("div", { class: "dv-rail" }, track, prev, next), at: i => { track.scrollLeft = i * w(); }, get x(){ return track.scrollLeft; }, set x(v){ track.scrollLeft = v; } };
}
function titlePage(m, at){
  const name = h("div", { class: "dv-title" }), words = h("div", { class: "dv-words" }), acts = h("div", { class: "dv-acts" }), box = h("div", { class: "dv-below" }, loading("Loading…")), alike = h("div", { class: "dv-below" }), low = h("div", { class: "dv-low" }, box), hero = heroOf([name, words, acts], low), under = h("div", { class: "dv-under" }, alike);
  let M = null, season = null, src = null, shown1 = false, eps = null, epsOf = null, upId = ""; const page = { full: true, kind: m.type === "movie" ? "movie" : "series", el: h("div", { class: "dv dv-tp" }, hero.el, under) };
  name.append(logo("", m.name));
  function head(){
    if (!M) return; words.replaceChildren(facts(M), M.about ? h("p", { class: "dv-about" }, short(M.about)) : "", M.cast.length ? h("p", { class: "dv-cast" }, "With " + M.cast.slice(0, 3).join(", ")) : "");
    const kept = inList(M.id), list = [];
    if (M.videos.length) { const v = upNext(); if (v) { const e = entryOf(v.id), p = left(e); list.push(act("play", `${p ? "Resume" : "Play"} S${v.season} E${v.episode}`, p ? minsLeft(e) : "", () => (p ? resume(e) : playBest(M, v)), { class: "ta main" }), p && startAgain(e), act(I.down, "Picture quality", "", () => open(episodePage(M, v)))); } }
    else { const e = entryOf(M.play), p = left(e), r = src && src.now(); list.push(act("play", p ? `Resume at ${C.fmt(e.pos)}` : "Play", p ? minsLeft(e) : saved(M.play) ? "Saved on this PC" : bestOf(r), () => (p ? resume(e) : saved(M.play) ? playSaved(saved(M.play)) : src.first()), { class: "ta main" }), p && startAgain(e), DL && DL.action(M, null), act(I.down, "Picture quality", versions(r), () => { shown1 = !shown1; src.el.hidden = !shown1; head(); if (shown1) src.el.scrollIntoView({ block: "start", behavior: "smooth" }); }, { "aria-expanded": String(shown1) })); }
    list.push(act(kept ? I.check : I.plus, kept ? "In my list" : "Add to my list", "", () => { toggleMine(M); head(); }, { "aria-pressed": String(kept) })); if (M.trailer) list.push(act("play", "Trailer", "Opens YouTube", () => C.openLink("https://www.youtube.com/watch?v=" + M.trailer)));
    const f = acts.contains(document.activeElement) ? [...acts.children].indexOf(document.activeElement) : -1; acts.replaceChildren(...list.filter(Boolean)); if (f >= 0 && acts.children[f]) acts.children[f].focus({ preventScroll: true });
  }
  // the episode in progress, else the one after the last one watched, else the first
  function upNext(){
    const out = M.videos.filter(v => !(v.at > Date.now())), real = out.filter(v => v.season > 0), l = real.length ? real : out;
    const half = l.filter(v => left(entryOf(v.id))).sort((a, b) => entryOf(b.id).updated - entryOf(a.id).updated)[0], lastAt = l.reduce((a, v) => Math.max(a, watched[v.id] || 0), 0), half1 = half && entryOf(half.id).updated >= lastAt ? half : null;
    if (half1) return half1; const i = l.findIndex(v => watched[v.id] === lastAt && lastAt); return l[i + 1] || l[0];
  }
  function episodes(fresh){
    const seasons = [...new Set(M.videos.map(v => v.season))].sort((a, b) => (a || 999) - (b || 999)), nextUp = upNext(); if (season == null) season = nextUp ? nextUp.season : seasons[0];
    const list = M.videos.filter(v => v.season === season), out = list.filter(v => !(v.at > Date.now())), all = out.length && out.every(v => watched[v.id]), x = eps && epsOf === season && !fresh ? eps.x : null;
    eps = strip(list.map(epCard)); epsOf = season; upId = nextUp ? nextUp.id : "";
    box.replaceChildren(h("div", { class: "dv-bar" }, seasons.length > 1 ? h("select", { "aria-label": "Season", onchange: e => { season = +e.target.value; episodes(); } }, seasons.map(s => h("option", { value: s, selected: s === season }, s ? `Season ${s}` : "Specials"))) : h("h2", {}, "Episodes"), h("span", { class: "dv-count" }, `${list.length} episode${list.length === 1 ? "" : "s"}`), h("span", { class: "grow" }), out.length ? btn(all ? "Mark season as not watched" : "Mark season as watched", () => { out.forEach(v => setWatched(v.id, !all)); episodes(); head(); }, "sm ghost") : null, DL && out.length ? DL.season(M, out, season) : null),
      eps.el);
    if (x != null) eps.x = x; else eps.at(Math.max(0, list.indexOf(nextUp)));
  }
  function epCard(v){
    const soon = v.at > Date.now(), p = left(entryOf(v.id)), seen = !!watched[v.id];
    return h("div", { class: `dv-ep${soon ? " soon" : ""}` }, h("button", { type: "button", class: "dv-hit", disabled: soon, onclick: () => open(episodePage(M, v)) }, h("span", { class: "dv-th" }, pic(v.thumb || M.background, String(v.episode), "wide"), p ? h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(p * 100)}%` })) : null),
      h("span", { class: "dv-et" }, h("b", {}, `${v.episode}. ${v.name || "Episode " + v.episode}`), h("span", {}, soon ? `Airs ${day(v.at)}` : [seen ? "Watched" : p ? minsLeft(entryOf(v.id)) : "", v.at && day(v.at)].filter(Boolean).join(", ")), v.about ? h("em", {}, v.about) : null)),
      soon ? null : h("span", { class: "dv-ea" }, iconBtn(I.check, seen ? "Mark as not watched" : "Mark as watched", () => { setWatched(v.id, !seen); episodes(); head(); }, { "aria-pressed": String(seen) }), iconBtn("play", `Play episode ${v.episode} with the best source`, () => playBest(M, v)), DL ? DL.episode(M, v) : null));
  }
  async function more(){
    const l0 = ((state && state.catalogs) || []).filter(c => c.type === M.type && c.browse), g = M.genres.find(g => l0.some(c => c.genres.includes(g))) || "", c = g ? l0.find(c => c.genres.includes(g)) : l0[0]; if (!c) return;
    let l; try { l = (await ask("catalog", c.key, { genre: g })).filter(x => x.id !== M.id).slice(0, 16); } catch { return; } if (l.length < 3) return;
    alike.replaceChildren(h("section", { class: "dv-alike" }, h("h2", {}, g ? "More like this" : isShow(M.type) ? "More shows" : "More movies"), strip(l.map(x => { const b = h("button", { type: "button", class: "wt", onclick: () => open(titlePage(x)), "aria-label": x.name }, h("span", { class: "dv-noart" }, x.name));
      details(x).then(X => { if (!X.background) return; const i = h("img", { alt: "", src: X.background }); i.onload = () => b.replaceChildren(i, h("i", { class: "oc-s" }), over(X, x.name)); }).catch(() => {}); return b; })).el));
  }
  async function enter(){
    try { M = await details(m); } catch (e) { box.replaceChildren(h("p", { class: "dv-note bad" }, e.message), btn("Try again", enter, "sm")); return; }
    page.art = M.background; hero.set(M.background); if (top() === page) tint(M.background, true); name.replaceChildren(logo(M.logo, M.name)); if (!M.poster && m.poster) M.poster = m.poster;
    if (M.videos.length) { episodes(); head(); if (at) { const v = M.videos.find(x => x.id === at); at = null; if (v) open(episodePage(M, v)); } }
    else { if (!state) try { await refreshState(ask("state")); } catch {} src = sources(M, null, head); shown1 = !src.has(); src.el.hidden = !shown1; box.replaceChildren(src.el); low.replaceChildren(alike); under.replaceChildren(box); head(); } more();
  }
  return Object.assign(page, { enter, again: () => { if (!M) return; head(); if (M.videos.length) { const v = upNext(), moved = v && v.id !== upId; if (moved) season = null; episodes(moved); } else if (src) src.back(); }, head: () => { if (M) { head(); if (M.videos.length) DL.marks(box); } }, leave: () => src && src.end() });
}
function episodePage(M, v){
  const acts = h("div", { class: "dv-acts" }), src = sources(M, v, () => head()), art = M.background || v.thumb;
  const head = () => { const e = entryOf(v.id), p = left(e); acts.replaceChildren(act("play", p ? `Resume at ${C.fmt(e.pos)}` : "Play", p ? minsLeft(e) : saved(v.id) ? "Saved on this PC" : bestOf(src.now()), () => (p ? resume(e) : saved(v.id) ? playSaved(saved(v.id)) : src.first()), { class: "ta main" }), ...(p ? [startAgain(e)] : []), ...(DL ? [DL.action(M, v)] : [])); };
  const hero = heroOf([h("div", { class: "dv-title small" }, logo(M.logo, M.name)), h("div", { class: "dv-words" }, h("h1", {}, v.name || `Episode ${v.episode}`), h("p", { class: "dv-facts" }, h("span", {}, `Season ${v.season}, Episode ${v.episode}`), v.at ? h("span", {}, day(v.at)) : null), v.about ? h("p", { class: "dv-about" }, short(v.about)) : null), acts]); hero.set(art); head();
  return { kind: "series", full: true, art, video: v.id, el: h("div", { class: "dv dv-tp" }, hero.el, h("div", { class: "dv-below" }, src.el)), again: () => { head(); src.back(); }, head, leave: src.end };
}

/* ---------------- playing ---------------- */
function nextOf(M, v){ if (!v) return null; const l = M.videos.filter(x => x.season > 0), i = l.findIndex(x => x.id === v.id), n = i >= 0 ? l[i + 1] : null; return n ? { id: n.id, season: n.season, episode: n.episode, name: n.name, at: n.at } : null; }
function titleOf(M, v){ return { type: M.type, id: M.id, name: M.name, poster: M.poster, art: (v && v.thumb) || M.background, year: M.year, video: v ? v.id : M.play, ...(v ? { season: v.season, episode: v.episode, label: v.name, next: nextOf(M, v) } : {}) }; }
const nameOf = t => (t.season != null ? `${t.name} ${tag(t)}${t.label ? " " + t.label : ""}` : [t.name, /^\d{4}/.test(t.year || "") && `(${t.year.slice(0, 4)})`].filter(Boolean).join(" "));
let playing = null; // { video, others(): every other source in the order to try them, tried: links already used }
function start(t, s, others, at, tried = new Set()){
  if (front) front.sent = true; playing = { video: t.video, s, others, tried: tried.add(s.url) }; const title = { ...t, was: { binge: s.binge, group: s.group, res: s.res, source: s.source } }, n = t.next && !(t.next.at > Date.now()) ? t.next : null;
  C.play({ id: "title:" + t.video, url: s.url, headers: s.headers, name: nameOf(t), release: s.file, title }, at, n && { name: nameOf({ ...t, season: n.season, episode: n.episode, label: n.name }), open: () => playNext(title), warm: () => ask("best", t.type, n.id, title.was).catch(() => {}) });
}
// a row's own spare copies first, then the rows below it, then the ones above
function order(rows, s){ const i = rows.findIndex(r => r.url === s.url), l = i < 0 ? rows : [rows[i], ...rows.slice(i + 1), ...rows.slice(0, i)]; return [...(s.spares || []), ...l.flatMap(r => [r, ...r.spares])]; }
let looking = 0;
// Stands in front from the button until the film moves: the title's page (or its picture, from Home), with a line under the name.
let front = null;
function cover(t, at){
  if (front || !t || t.type === "file") return; const v = document.querySelector("#stage video"), p = top(), here = p && p.full && !root.closest(".view").hidden, note = [t.season != null && `S${t.season} E${t.episode}`, at > 5 ? `From ${C.fmt(at)}` : "Starting"].filter(Boolean).join(" · ");
  let hero; if (here) { hero = p.el.querySelector(".dv-hero").cloneNode(true); hero.querySelectorAll(".dv-low,.dv-words,.dv-acts").forEach(x => x.remove()); hero.querySelector(".dv-back")?.style.setProperty("visibility", "hidden"); }
  else { hero = heroOf([h("div", { class: "dv-title" }, logo("", t.name))]).el; hero.querySelector(".dv-back")?.style.setProperty("visibility", "hidden"); if (t.art) hero.querySelector(".dv-art").append(h("img", { alt: "", class: "ok", src: t.art })); }
  hero.querySelector(".dv-info").append(h("div", { class: "dv-start", role: "status" }, h("p", {}, note), h("div", { class: "run" }, h("i"))));
  const el = h("div", { class: "dv-cover" }, hero), from = Date.now(), old = v.currentSrc, shot = v.currentTime; if (here) el.style.setProperty("--y", `${-scrollY}px`);
  const f = front = { el, off(){ if (front !== f) return; front = null; clearInterval(f.i); removeEventListener("keydown", f.key, true); document.body.classList.remove("covered"); el.classList.add("gone"); setTimeout(() => el.remove(), 450); }, key: e => { if (e.key === "Escape") { looking++; f.off(); } } };
  // the film counts once it is the new one, at its spot, and not waiting for sound; a failure or 20 seconds takes this away too
  let ready = 0; f.i = setInterval(() => { const stage = document.getElementById("stage"), on = f.sent && v.readyState >= 3 && !v.seeking && !stage.classList.contains("sound-wait"); ready = on ? ready || Date.now() : 0;
    if ((ready && !v.paused && v.currentTime > (f.t || 0)) || (ready && Date.now() - ready > 1200) || !document.getElementById("errbox").hidden || Date.now() - from > (f.sent ? 20000 : 45000)) f.off(); else if (ready && !f.t) f.t = v.currentTime; }, 80);
  addEventListener("keydown", f.key, true); document.body.classList.add("covered"); (document.fullscreenElement || document.body).append(el);
}
const uncover = () => { if (front) front.off(); };
const spotOf = (t, at) => { if (at != null) return at; const e = entryOf(t.video); return e && left(e) ? e.pos : 0; };
// A saved file plays under the same name as the stream would, so the place it was left at and the next episode carry over.
function playSaved(d, at){
  looking++; playing = null; const t = d.title; cover(t, spotOf(t, at)); if (front) front.sent = true; const n = t.next && !(t.next.at > Date.now()) ? t.next : null;
  C.play({ id: t.type === "file" ? t.video : "title:" + t.video, path: d.path, name: nameOf(t), release: d.file, title: t }, at, n && { name: nameOf({ ...t, season: n.season, episode: n.episode, label: n.name }), open: () => playNext(t), warm: () => {} });
}
async function findAndPlay(t, was, at){
  if (saved(t.video)) return playSaved(saved(t.video), at);
  const me = ++looking; cover(t, spotOf(t, at)); if (!front) C.toast(`Finding ${t.season != null ? `S${t.season} E${t.episode}` : "a source"}…`);
  try {
    if (!state) await refreshState(ask("state")); if (!state.addons.some(a => a.on && a.streams)) { uncover(); C.show(); C.toast("Add an add-on that finds sources first.", true); return; }
    const r = await ask("streams", t.type, t.video), pick = was ? (await ask("best", t.type, t.video, was)).pick : r.rows[0]; if (me !== looking) return;
    if (!pick) { uncover(); C.toast(`No source found for ${nameOf(t)}.`, true); return; }
    const row = r.rows.find(x => x.url === pick.url) || r.rows[0]; start(t, row, () => order(r.rows, row), at);
  } catch (e) { if (me === looking) { uncover(); C.toast(e.message, true); } }
}
const playBest = (M, v) => { const e = C.entries().filter(x => x.title.id === M.id && x.title.was).sort((a, b) => b.updated - a.updated)[0]; return findAndPlay(titleOf(M, v), e && e.title.was); };
async function playNext(t){
  if (!t.next) return; if (saved(t.next.id)) return playSaved(saved(t.next.id)); cover({ ...t, ...t.next }, 0); let M; try { M = await ask("meta", t.type, t.id); } catch (e) { uncover(); C.toast(e.message, true); return; }
  const v = M.videos.find(x => x.id === t.next.id); if (v && front) findAndPlay(titleOf(M, v), t.was); else uncover();
}
async function resume(e, at){
  let t = e.title; if (saved(t.video)) return playSaved(saved(t.video), at);
  if (t.type === "file") { ask("cloudOpen", t.item, t.ref).then(url => C.play({ id: e.id, url, name: e.name, release: t.name, title: t }, at), x => C.toast(x.message, true)); return; }
  cover(t, spotOf(t, at)); const me = front;
  // left off on another device: fill in what only the title's own page says
  if (t.season != null && t.next === undefined) try { const M = await ask("meta", t.type, t.id), v = M.videos.find(x => x.id === t.video); if (v) t = { ...titleOf(M, v), was: t.was }; } catch {}
  if (front === me) findAndPlay(t, t.was, at);
}
// The next source for what is playing. With look, only says whether there is one.
function another(t, look){ const p = playing && playing.video === t.video ? playing : null, s = p && p.others().find(x => !p.tried.has(x.url)); if (look) return !!s; if (s) start(t, s, p.others, undefined, p.tried); }
// The best source not used yet that is no bigger than this and ready to play, from the same spot. Says what it is, or null.
function lighter(t, most, at){
  const p = playing && playing.video === t.video ? playing : null, s = p && p.tried.size < 5 && p.others().find(x => !p.tried.has(x.url) && x.size && x.size <= most && x.cached !== false); if (!s) return null;
  start(t, s, p.others, at, p.tried); return [s.res ? resName(s.res) : "another one", size(s.size)].join(", ");
}

/* ---------------- the list of sources ---------------- */
let tokens = 0; const live = new Map();
if (C.onPart) C.onPart(p => { const f = live.get(p.token); if (f) f(p); });
const SORTS = [["best", "Best first"], ["big", "Largest first"], ["small", "Smallest first"], ["addon", "Add-on's own order"]];
function sources(M, v, told = () => {}){
  const el = h("section", { class: "dv-src" }), t = titleOf(M, v); let r = null, only = null, files = C.store.get("dvfiles", false), wantFirst = false, token = 0, gone = false;
  const has = () => state.addons.some(a => a.on && a.streams);
  function go(s){ cover(t, spotOf(t)); start(t, s, () => order(r ? r.rows : [], s)); }   // r keeps filling up while the first one already plays
  function row(s){
    const words = [...s.hdr, ...s.audio.slice(0, 2), s.source].filter(Boolean), from = [...new Set([s.from, ...s.spares.map(x => x.from)])], langs = s.langs.filter(l => l !== "en" || s.langs.length > 1).map(l => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(l); } catch { return l; } });
    return h("button", { type: "button", class: `dv-s${s.cached === false ? " wait" : ""}`, onclick: () => go(s), title: s.file || s.name }, h("b", { class: "dv-res" }, resName(s.res)), h("span", { class: "dv-sm" }, h("span", { class: "dv-st" }, words.length ? words.join(", ") : s.name.replace(/\s+/g, " ") || "Video"), h("span", { class: "dv-sf" }, [`From ${from.join(" and ")}`, langs.slice(0, 4).join(", "), files && s.codec, s.spares.length && `${s.spares.length} spare ${s.spares.length > 1 ? "copies" : "copy"}`].filter(Boolean).join(", ")), files ? h("span", { class: "dv-sf" }, s.file || s.about.replace(/\s+/g, " ")) : null), h("span", { class: "dv-sz" }, size(s.size), s.cached === false ? h("small", {}, "Not ready yet") : ""));
  }
  function show(x){
    if (gone) return; r = x; told(); if (wantFirst && !front) wantFirst = false; if (wantFirst && x.rows.length && x.rows[0].cached !== false) { wantFirst = false; go(x.rows[0]); }
    const all = x.rows, kinds = [...new Set(all.map(s => s.res))].sort((a, b) => b - a); if (only != null && !kinds.includes(only)) only = null; const rows = only == null ? all : all.filter(s => s.res === only);
    const gone1 = Object.entries(x.hidden), busy = x.waiting && x.waiting.length;
    el.replaceChildren(h("div", { class: "dv-bar" }, h("h2", {}, "Picture quality"), kinds.length > 1 ? h("div", { class: "seg", role: "radiogroup", "aria-label": "Resolution" }, [null, ...kinds].map(k => h("button", { type: "button", role: "radio", "aria-checked": String(k === only), onclick: () => { only = k; show(r); } }, k == null ? `All ${all.length}` : resName(k)))) : null, h("span", { class: "grow" }), h("button", { type: "button", class: "linkbtn", onclick: () => { files = !files; C.store.set("dvfiles", files); show(r); } }, files ? "Hide file names" : "Show file names"), h("select", { "aria-label": "Order", onchange: async e => { await refreshState(ask("prefs", { sort: e.target.value })); show(await ask("again")); } }, SORTS.map(([id, n]) => h("option", { value: id, selected: state.prefs.sort === id }, n))), iconBtn(I.gear, "Source settings", () => open(setupPage()))),
      ...x.notes.map(n => h("p", { class: "dv-note" }, h("b", {}, n.from + ": "), n.text)), ...x.failed.map(f => h("p", { class: "dv-note bad" }, h("b", {}, f.name + ": "), f.why)),
      rows.length ? h("div", { class: "dv-list" }, rows.slice(0, 150).map(row)) : busy ? "" : h("div", { class: "blank" }, h("strong", {}, x.found ? "Every source is hidden by your settings" : "No sources found"), x.found ? "Change what is shown under Source settings." : x.failed.length ? "" : "Your add-ons have nothing for this one yet."),
      busy ? loading(`Waiting for ${x.waiting.join(", ")}…`) : x.failed.length ? btn("Try again", load, "sm") : "",
      !busy && gone1.length ? h("p", { class: "dv-foot" }, `Hidden by your settings: ${gone1.map(([why, n]) => `${why} (${n})`).join(", ")}.`) : "", !busy && x.unusable ? h("p", { class: "dv-foot" }, `${x.unusable} more ${x.unusable > 1 ? "are" : "is"} torrent-only. Those need a debrid account set up inside the add-on.`) : "");
    if (wantFirst && !busy) { wantFirst = false; if (all.length) go(all[0]); else { uncover(); C.toast("No source found.", true); } }
  }
  async function load(){
    if (!has()) { r = null; el.replaceChildren(welcome(() => load())); return; }
    live.delete(token); const me = token = ++tokens; el.replaceChildren(h("div", { class: "dv-bar" }, h("h2", {}, "Picture quality")), loading("Asking your add-ons…")); live.set(me, p => { if (token === me) show(p); });
    try { const x = await ask("streams", M.type, t.video, me); if (token === me) show(x); } catch (e) { if (token === me) el.replaceChildren(h("p", { class: "dv-note bad" }, e.message), btn("Try again", load, "sm")); } live.delete(me);
  }
  load();
  return { el, has, now: () => r, first: () => { if (!has()) { el.hidden = false; el.scrollIntoView({ block: "center" }); return; } if (r && r.rows.length) go(r.rows[0]); else if (r && !(r.waiting || []).length) C.toast("No source found.", true); else { wantFirst = true; cover(t, spotOf(t)); } }, back: () => { load(); }, end: () => { gone = true; live.delete(token); token = -1; } };
}

/* ---------------- add-ons and settings ---------------- */
function form(label, attrs, button, submit){
  const i = h("input", { type: "text", spellcheck: "false", autocomplete: "off", ...attrs, "aria-label": label }), b = h("button", { type: "submit", class: "btn primary" }, button), err = h("p", { class: "dv-note bad", role: "alert", hidden: true });
  i.addEventListener("keydown", e => e.stopPropagation());
  return h("form", { class: "dv-form", onsubmit: async e => { e.preventDefault(); if (b.disabled) return; b.disabled = true; b.textContent = "Checking…"; err.hidden = true; try { await submit(i.value); i.value = ""; } catch (x) { err.textContent = x.message; err.hidden = false; } b.disabled = false; b.textContent = button; } }, h("label", {}, h("span", {}, label), i), b, err);
}
const webForm = done => form("Your Crave password", { type: "password" }, "Bring my setup over", async c => { const r = await ask("fromWeb", c); C.toast(`Added ${r.names.join(", ")}`); if (r.failed.length) C.toast(`${r.failed.join(", ")} did not answer.`, true); sharedOn = true; share(); await reload(); done(); });
const linkForm = done => form("Add-on link (ends in manifest.json)", { type: "password", placeholder: "https://…/manifest.json" }, "Add", async l => { const n = await ask("add", l); C.toast(`${n} added`); await reload(); done(); });
function welcome(done = () => {}){
  return h("div", { class: "dv-setup dv-welcome" }, h("h2", {}, "Connect your add-ons to start watching"), h("p", {}, "You can browse and search already. To play something, Crave needs an add-on that finds sources, such as your own AIOStreams link with your debrid account in it."), h("div", { class: "dv-two" }, webForm(done), linkForm(done)));
}
function setupPage(){
  const el = h("div", { class: "dv" }), change = async p => { await refreshState(ask("prefs", p)); }, done = () => paint();
  const sw = (label, hint, key, flip) => h("label", { class: "dv-opt" }, h("span", {}, h("b", {}, label), hint ? h("small", {}, hint) : null), h("span", { class: "switch" }, h("input", { type: "checkbox", checked: flip ? !state.prefs[key] : state.prefs[key], onchange: e => change({ [key]: flip ? !e.target.checked : e.target.checked }) }), h("i", {})));
  const pick = (label, hint, key, opts, num) => h("label", { class: "dv-opt" }, h("span", {}, h("b", {}, label), hint ? h("small", {}, hint) : null), h("select", { onchange: e => change({ [key]: num ? +e.target.value : e.target.value }) }, opts.map(([x, n]) => h("option", { value: x, selected: state.prefs[key] === x }, n))));
  const GBS = [0, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 80].map(n => [n, n ? `${n} GB` : "No limit"]), LANGS = ["", "en", "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "tr", "ar", "hi", "ta", "te", "ja", "ko", "zh", "sv", "da", "no", "fi", "cs", "hu", "ro", "el", "he", "uk", "th", "vi"].map(c => [c, c ? new Intl.DisplayNames(["en"], { type: "language" }).of(c) : "No preference"]);
  function paint(){
    const act = (id, what) => async () => { await refreshState(ask("change", id, what)); paint(); }, n = state.addons.length;
    const exc = h("input", { type: "text", spellcheck: "false", value: state.prefs.exclude, placeholder: "e.g. 3D, HDTS, sample", onchange: e => change({ exclude: e.target.value }) }); exc.addEventListener("keydown", e => e.stopPropagation());
    el.replaceChildren(h("div", { class: "dv-bar" }, backBtn(), h("h1", {}, "Add-ons and sources")),
      h("section", { class: "dv-setup" }, h("h2", {}, "Your add-ons"), h("p", {}, "Crave asks every add-on that is switched on and puts what they find into one list. When two have the same file, the one higher up is used first."),
        h("div", { class: "dv-list" }, state.addons.map((a, i) => h("div", { class: `dv-addon${a.on ? "" : " off"}` }, pic(a.logo, a.name[0], "dv-logo"), h("span", { class: "dv-at" }, h("b", {}, a.name), h("small", {}, a.bad ? `Not answering: ${a.bad}` : [a.host, a.streams && "finds sources", a.catalogs && `${a.catalogs} list${a.catalogs > 1 ? "s" : ""}`].filter(Boolean).join(", "))),
          iconBtn(I.up, `Move ${a.name} up`, act(a.id, "up"), { disabled: !i }), iconBtn(I.down, `Move ${a.name} down`, act(a.id, "down"), { disabled: i === n - 1 }), a.builtin ? null : iconBtn(I.x, `Remove ${a.name}`, act(a.id, "remove")), h("span", { class: "switch" }, h("input", { type: "checkbox", checked: a.on, "aria-label": `Use ${a.name}`, onchange: act(a.id, a.on ? "off" : "on") }), h("i", {}))))),
        h("div", { class: "dv-two" }, linkForm(done), webForm(done)), h("p", { class: "dv-note" }, state.shared ? "Where you left off is shared with your other devices." : "Enter your password here to share where you left off with your Fire TV and phone.")),
      h("section", { class: "dv-setup" }, h("h2", {}, "How sources are sorted"), h("div", { class: "dv-opts" },
        pick("Order", "", "sort", SORTS), pick("Preferred resolution", "This comes first, then the ones below it", "prefer", [[2160, "4K"], [1080, "1080p"], [720, "720p"]], true), pick("Preferred language", "Files that name other languages go down the list", "lang", LANGS), pick("Not ready yet", "Files your debrid service would still have to download", "uncached", [["last", "Put at the end"], ["hide", "Hide"], ["show", "Mix in"]]),
        sw("Merge copies of the same file", "The others are kept as spares in case one fails", "merge"))),
      h("section", { class: "dv-setup" }, h("h2", {}, "What is hidden"), h("div", { class: "dv-opts" },
        sw("Hide cinema recordings", "CAM, telesync and screeners", "cam", true), sw("Hide Dolby Vision", "If those files show wrong colours on your screen", "dolby", true), sw("Hide other languages", "Only files in your preferred language, or that don't say", "langOnly"),
        h("div", { class: "dv-opt" }, h("span", {}, h("b", {}, "Resolutions")), h("span", { class: "dv-checks" }, [2160, 1440, 1080, 720, 480, 0].map(x => h("label", {}, h("input", { type: "checkbox", checked: !state.prefs.hideRes.includes(x), onchange: e => change({ hideRes: e.target.checked ? state.prefs.hideRes.filter(y => y !== x) : [...state.prefs.hideRes, x] }) }), x === 480 ? "480p" : x ? resName(x) : "Unknown")))),
        pick("Largest movie", "", "maxMovie", GBS, true), pick("Largest episode", "", "maxEpisode", GBS, true), pick("Most per resolution", "", "perRes", [0, 3, 5, 10, 20].map(x => [x, x ? String(x) : "Show all"]), true),
        h("label", { class: "dv-opt" }, h("span", {}, h("b", {}, "Hide files with these words"), h("small", {}, "Separate them with commas")), exc))),
      h("section", { class: "dv-setup" }, h("h2", {}, "Your debrid files"), h("p", {}, "Optional. Link an account to see the files already saved in it under My files. Your add-ons don't need this."), h("div", { class: "dv-two" }, state.debrid.map(d => (d.linked ? h("div", { class: "dv-addon" }, h("span", { class: "dv-at" }, h("b", {}, d.name), h("small", {}, "Linked")), btn("Unlink", async () => { await refreshState(ask("debridUnlink", d.id)); paint(); }, "sm")) : form(`${d.name} API key (${d.id === "rd" ? "real-debrid.com/apitoken" : "torbox.app, Settings, API"})`, { type: "password" }, `Link ${d.name}`, async k => { await refreshState(ask("debridLink", d.id, k)); C.toast(`${d.name} linked`); paint(); }))))));
  }
  paint(); return { el };
}

/* ---------------- start ---------------- */
let first = null, opened = false;
if (DL) DL.watch(() => { const p = top(); if (p && p.head && p.el.isConnected) p.head(); });
async function reload(all){ await refreshState(ask("state")); if (all || state.stale) await refreshState(ask("refresh", !!all)); if (first) first.render(); }
async function shown(){
  share(5000);
  if (opened) { if (top()) { C.mark(top().kind || mode); tint(top().art || "", top().full); if (top().again) top().again(); } return; } opened = true; first = home(); stack = [first]; draw(); first.el.lastChild.replaceChildren(loading("Loading…")); libTabs(C.libSeg, "library");
  try { await refreshState(ask("state")); if (state.stale) { if (state.catalogs.length) first.render(); await refreshState(ask("refresh")); } first.render(); } catch (e) { opened = false; first.el.lastChild.replaceChildren(h("p", { class: "dv-note bad" }, e.message)); }
}
// Home draws in the player's own page
let homeRows = null, homeBusy = null;
async function drawHome(box){
  share(5000);
  if (!homeRows) homeRows = rows(box, ""); homeRows.draw(); if (state && !state.stale || homeBusy) return;
  homeBusy = (async () => { try { if (!state) await refreshState(ask("state")); homeRows.draw(); if (state.stale) await refreshState(ask("refresh")); } catch {} homeRows.draw(); })(); await homeBusy; homeBusy = null; libTabs(C.libSeg, "library");
}
// The player's Download button, for what is playing: what it says and what it does, or null when this can't be saved.
function saving(t, url){
  if (!DL || !t || !t.video) return null; const file = t.type === "file", s = file ? { url } : playing && playing.video === t.video ? playing.s : null, there = !!saved(t.video);
  if (!there && (!s || !/^https?:/i.test(s.url || "") || /\.(m3u8|mpd)(\?|$)/i.test(s.url))) return null;
  return { label: DL.wordsFor(t.video), done: there, go: () => DL.current(t, s) };
}
if (DL && C.saved) DL.watch(C.saved);
C.attach({
  saving,
  home: drawHome, browse,
  shown, resume, another, lighter, saved: now => share(now ? 0 : 30000), playSaved: id => { const d = DL && DL.byId(id); if (d) playSaved(d); }, finished: e => { if (e.title.id) setWatched(e.title.video, true); },
  search: async t => { while (stack.length > 1) { const p = stack.pop(); if (p.leave) p.leave(); } if (first) draw(); if (!state) await refreshState(ask("state")); if (first) first.find(t); },
  sources: t => { if (!t.id) return; const p = top(); if (p && p.video === t.video) return; while (stack.length > 1) stack.pop(); goTitle({ id: t.id, type: t.type, name: t.name, poster: t.poster }, t.season != null ? t.video : null); }
});
})();
