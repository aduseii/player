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
const I = { back: "M15 5l-7 7 7 7", play: "M7 4.5v15l12-7.5z", gear: "M4 7h9M17 7h3M4 17h3M11 17h9|M15 4.5v5M9 14.5v5", x: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", check: "M5 12.5l4.5 4.5L19 7.5", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7" };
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
const loading = text => h("p", { class: "dv-wait", role: "status" }, h("i", {}), text);

/* ---------------- what is remembered in this window's storage: my list and what was watched ---------------- */
let mine = C.store.get("mylist", []), watched = C.store.get("watched", {});
const inList = id => mine.some(m => m.id === id);
function toggleMine(m){ const had = inList(m.id); mine = had ? mine.filter(x => x.id !== m.id) : [{ id: m.id, type: m.type, name: m.name, poster: m.poster, year: m.year }, ...mine].slice(0, 500); C.store.set("mylist", mine); C.toast(had ? `${m.name} removed from My list` : `${m.name} added to My list`); }
function setWatched(id, on){ if (on) watched[id] = Date.now(); else delete watched[id]; C.store.set("watched", watched); }
const entryOf = video => C.entries().find(e => e.title.video === video);
const left = e => (e && !e.done && e.pos > 5 && e.dur ? e.pos / e.dur : 0);
// one card per title: where it was left, or the episode after the one that was finished
function resumeList(type){
  const seen = new Set(), out = [];
  for (const e of [...C.entries()].sort((a, b) => b.updated - a.updated)) {
    const t = e.title; if (!t.id || seen.has(t.id)) continue; seen.add(t.id);
    if (e.hide || (type && (type === "movie") !== !isShow(t.type))) continue;
    if (left(e)) out.push({ e, t, sub: t.season != null ? `S${t.season} E${t.episode}  ·  ${Math.max(1, Math.round((e.dur - e.pos) / 60))} min left` : `${Math.max(1, Math.round((e.dur - e.pos) / 60))} min left`, part: left(e) });
    else if (e.done && t.next && !(t.next.at > Date.now())) out.push({ e, t, next: t.next, sub: `Next: S${t.next.season} E${t.next.episode}`, part: 0 });
  }
  return out;
}

/* ---------------- pages: a stack with Back, each remembering how far down it was ---------------- */
let state = null, stack = [], mode = C.store.get("dvmode", "all");
const top = () => stack[stack.length - 1];
function draw(){ const p = top(); root.replaceChildren(p.el); scrollTo(0, p.y || 0); }
function open(p){ if (top()) top().y = scrollY; stack.push(p); draw(); if (p.enter) p.enter(); }
function back(){ if (stack.length < 2) return; const p = stack.pop(); if (p.leave) p.leave(); draw(); if (top().again) top().again(); }
const backBtn = () => h("button", { type: "button", class: "btn ghost dv-back", onclick: back }, icon(I.back), "Back");
root.addEventListener("keydown", e => { if (e.key === "Escape" && stack.length > 1 && !e.target.closest("input,select")) { e.stopPropagation(); back(); } });
async function refreshState(ask1){ state = await ask1; return state; }

/* ---------------- browsing ---------------- */
const card = (m, onclick, sub, part, drop) => h("div", { class: "dv-card" }, h("button", { type: "button", class: "dv-hit", onclick, title: m.name }, pic(m.poster, m.name, m.wide ? "wide" : ""), part ? h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(part * 100)}%` })) : null, h("span", { class: "n" }, m.name), h("span", { class: "s" }, sub != null ? sub : String(m.year || "").replace(/[-–]$/, ""))), drop || null);
const titleCard = m => card(m, () => open(titlePage(m)));
function shelf(name, more){
  const row = h("div", { class: "dv-row" }), go = d => () => row.scrollBy({ left: d * (row.clientWidth - 160), behavior: "smooth" }), prev = iconBtn(I.left, "Back", go(-1), { class: "dv-arrow prev" }), next = iconBtn(I.right, "More", go(1), { class: "dv-arrow next" });
  const ends = () => { prev.hidden = row.scrollLeft < 8; next.hidden = row.scrollLeft + row.clientWidth > row.scrollWidth - 8; }; row.addEventListener("scroll", ends, { passive: true }); new ResizeObserver(ends).observe(row); new MutationObserver(ends).observe(row, { childList: true });
  const el = h("section", { class: "dv-shelf" }, h("div", { class: "hs-head" }, h("h2", {}, name), more ? h("button", { type: "button", class: "linkbtn", onclick: more, "aria-label": `See all: ${name}` }, "See all") : null), h("div", { class: "dv-rail" }, row, prev, next));
  return { el, row };
}
function home(){
  let q = ""; const body = h("div", { class: "dv-body" });
  const seg = h("div", { class: "seg", role: "radiogroup", "aria-label": "What to show" }); let turn = 0;
  const TABS = [["all", "All"], ["movie", "Movies"], ["series", "Shows"], ["mine", "My list"], ["files", "My files"]];
  const el = h("div", { class: "dv" }, h("div", { class: "dv-bar" }, seg, h("span", { class: "grow" }), h("button", { type: "button", class: "btn", onclick: () => open(setupPage()) }, icon(I.gear), "Add-ons")), body);
  function tabs(){ seg.replaceChildren(...TABS.filter(t => t[0] !== "files" || (state && state.debrid.some(d => d.linked))).map(([id, n]) => h("button", { type: "button", role: "radio", "aria-checked": String(!q && id === mode), onclick: () => { mode = id; C.store.set("dvmode", id); q = ""; C.clearSearch(); render(); } }, n))); }
  const wants = t => mode === "all" || (mode === "movie") === (t === "movie");
  const resumeShelf = () => { const l = resumeList(mode === "all" ? "" : mode); if (!l.length) return null; const s = shelf("Continue watching");
    s.row.append(...l.slice(0, 20).map(x => card({ name: x.t.name, poster: x.t.poster }, () => (x.next ? playNext(x.t) : resume(x.e)), x.sub, x.part, iconBtn(I.x, `Remove ${x.t.name} from Continue watching`, () => { x.e.hide = true; C.changed(); render(true); }, { class: "dv-drop" })))); return s.el; };
  function render(quiet){
    if (!state) return; tabs(); const me = ++turn, text = q;
    if (text.length > 1) { search(text, me); return; }
    if (mode === "files") { cloud(me); return; }
    if (mode === "mine") { body.replaceChildren(mine.length ? h("div", { class: "dv-grid" }, mine.map(titleCard)) : h("div", { class: "blank" }, h("strong", {}, "Your list is empty"), "Open a movie or show and choose Add to My list.")); return; }
    if (quiet) { const old = body.querySelector("[data-resume]"), now = resumeShelf(); if (now) now.dataset.resume = "1"; if (old) old.replaceWith(now || ""); else if (now) body.prepend(now); return; }
    const first = resumeShelf(); if (first) first.dataset.resume = "1";
    const lists = state.catalogs.filter(c => c.browse && wants(c.type)), same = new Set(lists.filter((c, i) => lists.some((d, k) => k !== i && d.name === c.name)).map(c => c.key));
    // each list is only asked for when it is about to be seen
    const see = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { see.unobserve(e.target); e.target.load(); } }), { rootMargin: "500px" });
    const rows = lists.map(c => { const name = same.has(c.key) ? `${c.name} ${c.type === "movie" ? "movies" : c.type === "series" ? "shows" : c.type}` : c.name, s = shelf(name, () => open(listPage(c, name))); s.row.append(...Array.from({ length: 9 }, () => h("div", { class: "dv-card ghost" }, h("span", { class: "dv-pic" }))));
      s.el.load = () => ask("catalog", c.key, {}).then(l => { if (me !== turn) return; if (l.length) s.row.replaceChildren(...l.slice(0, 30).map(titleCard)); else s.el.remove(); }, e => { if (me === turn) s.row.replaceChildren(h("p", { class: "dv-note" }, `${c.from}: ${e.message}`), btn("Try again", () => s.el.load(), "sm")); });
      see.observe(s.el); return s.el; });
    body.replaceChildren(...[state.addons.some(a => a.on && a.streams) ? null : welcome(), first, ...rows].filter(Boolean));
    if (!lists.length) body.append(state.addons.some(a => a.bad) ? h("div", { class: "blank" }, h("strong", {}, "The catalogue didn't load"), "Check your connection. ", btn("Try again", () => reload(true), "sm")) : h("div", { class: "blank" }, h("strong", {}, "Nothing to browse"), "None of your add-ons that are switched on has lists. Switch Cinemeta on to get the popular ones."));
  }
  function search(text, me){
    const lists = state.catalogs.filter(c => c.search), wait = loading("Searching…"), seen = new Set(), sec = {}; let open1 = lists.length; body.replaceChildren(wait);
    if (!open1) wait.replaceWith(h("div", { class: "blank" }, h("strong", {}, "Nothing to search in"), "None of your add-ons can search."));
    lists.forEach(c => ask("catalog", c.key, { search: text }).catch(() => []).then(l => {
      if (me !== turn) return; const k = c.type === "movie" ? "Movies" : c.type === "series" ? "Shows" : c.type[0].toUpperCase() + c.type.slice(1), fresh = l.filter(m => !seen.has(m.type + m.id) && seen.add(m.type + m.id));
      if (fresh.length) { if (!sec[k]) { sec[k] = h("div", { class: "dv-grid" }); const s = h("section", { class: "dv-shelf" }, h("div", { class: "hs-head" }, h("h2", {}, k)), sec[k]); if (k === "Movies") body.prepend(s); else body.insertBefore(s, wait); } sec[k].append(...fresh.map(titleCard)); }
      if (!--open1) { wait.remove(); if (!seen.size) body.replaceChildren(h("div", { class: "blank" }, h("strong", {}, `Nothing found for “${text}”`), "Check the spelling, or try fewer words.")); }
    }));
  }
  async function cloud(me){
    body.replaceChildren(loading("Loading your files…")); let r; try { r = await ask("cloud"); } catch (e) { r = { files: [], failed: [e.message] }; } if (me !== turn) return;
    const box = h("div", { class: "dv-list" }), show = t => box.replaceChildren(...r.files.filter(f => f.name.toLowerCase().replace(/[._]/g, " ").includes(t)).slice(0, 300).map(f => fileRow(f.name, [f.from, size(f.size), f.at && day(f.at)], () => open(filesPage(f))))); show("");
    body.replaceChildren(...[...r.failed.map(f => h("p", { class: "dv-note bad" }, f)), r.files.length ? h("input", { class: "search", type: "search", placeholder: "Filter your files", "aria-label": "Filter your files", oninput: e => show(e.target.value.trim().toLowerCase()) }) : null, r.files.length ? box : r.failed.length ? null : h("div", { class: "blank" }, h("strong", {}, "No finished files"), "What you save in your debrid account shows up here.")].filter(Boolean));
  }
  return { el, again: () => { tabs(); if (!q && mode !== "files") render(mode !== "mine"); }, render, find: t => { q = t.trim(); render(); } };
}
const fileRow = (name, bits, onclick) => h("button", { type: "button", class: "dv-file", onclick }, h("b", {}, name), h("span", {}, bits.filter(Boolean).join("  ·  ")));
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
  return { play, el: h("div", { class: "dv" }, h("div", { class: "dv-bar" }, backBtn(), h("h1", {}, item.name)), box), enter: () => ask("cloudFiles", item).then(l => box.replaceChildren(...(l.length ? l.map(f => fileRow(f.name, [size(f.size)], () => play(f))) : [h("div", { class: "blank" }, "There is no video in here.")])), e => box.replaceChildren(h("p", { class: "dv-note bad" }, e.message))) };
}

/* ---------------- a title ---------------- */
function titlePage(m, at){
  const info = h("div", { class: "dv-info" }), box = h("div", {}, loading("Loading…")), art = h("div", { class: "dv-art" }), acts = h("div", { class: "hero-a" }); let M = null, season = null, src = null;
  const el = h("div", { class: "dv" }, h("div", { class: "dv-bar" }, backBtn()), h("div", { class: "dv-hero" }, art, h("div", { class: "dv-head" }, pic(m.poster, m.name, "dv-poster"), info)), box);
  const facts = () => [M.year.replace(/[-–]$/, " to now").replace(/-/, "–"), M.runtime, M.rating && `IMDb ${M.rating}`, M.genres.slice(0, 3).join(", ")].filter(Boolean).join("   ·   ");
  function head(){
    info.replaceChildren(h("h1", {}, M ? M.name : m.name), M ? h("p", { class: "dv-facts" }, facts()) : "", M && M.about ? h("p", { class: "dv-about" }, M.about) : "", M && M.cast.length ? h("p", { class: "dv-facts" }, "With " + M.cast.slice(0, 4).join(", ")) : "", acts);
    if (!M) return; const list = btn([icon(inList(M.id) ? I.check : I.plus), inList(M.id) ? "In My list" : "Add to My list"], () => { toggleMine(M); head(); }, "", { "aria-pressed": String(inList(M.id)) });
    let main = null;
    if (M.videos.length) { const v = upNext(); if (v) { const e = entryOf(v.id), p = left(e); main = btn([playIcon(), `${p ? "Resume" : "Play"} S${v.season} E${v.episode}`], () => (p ? resume(e) : playBest(M, v)), "primary"); } }
    else { const e = entryOf(M.play), p = left(e); main = btn([playIcon(), p ? `Resume at ${C.fmt(e.pos)}` : "Play"], () => (p ? resume(e) : src.first()), "primary"); }
    acts.replaceChildren(...[main, list].filter(Boolean));
  }
  // the episode in progress, else the one after the last one watched, else the first
  function upNext(){
    const out = M.videos.filter(v => !(v.at > Date.now())), real = out.filter(v => v.season > 0), l = real.length ? real : out;
    const half = l.filter(v => left(entryOf(v.id))).sort((a, b) => entryOf(b.id).updated - entryOf(a.id).updated)[0], lastAt = l.reduce((a, v) => Math.max(a, watched[v.id] || 0), 0), half1 = half && entryOf(half.id).updated >= lastAt ? half : null;
    if (half1) return half1; const i = l.findIndex(v => watched[v.id] === lastAt && lastAt); return l[i + 1] || l[0];
  }
  function episodes(){
    const seasons = [...new Set(M.videos.map(v => v.season))].sort((a, b) => (a || 999) - (b || 999)); if (season == null) { const v = upNext(); season = v ? v.season : seasons[0]; }
    const list = M.videos.filter(v => v.season === season), out = list.filter(v => !(v.at > Date.now())), all = out.length && out.every(v => watched[v.id]);
    box.replaceChildren(h("div", { class: "dv-bar" }, seasons.length > 1 ? h("select", { "aria-label": "Season", onchange: e => { season = +e.target.value; episodes(); } }, seasons.map(s => h("option", { value: s, selected: s === season }, s ? `Season ${s}` : "Specials"))) : h("h2", {}, "Episodes"), h("span", { class: "grow" }), out.length ? btn(all ? "Mark season as not watched" : "Mark season as watched", () => { out.forEach(v => setWatched(v.id, !all)); episodes(); head(); }, "sm ghost") : null),
      h("div", { class: "dv-eps" }, list.map(v => { const soon = v.at > Date.now(), p = left(entryOf(v.id)), seen = !!watched[v.id];
        return h("div", { class: `dv-ep${soon ? " soon" : ""}` }, h("button", { type: "button", class: "dv-hit", disabled: soon, onclick: () => open(episodePage(M, v)) }, h("span", { class: "dv-th" }, pic(v.thumb || M.background, String(v.episode), "wide"), p ? h("i", { class: "dv-part" }, h("b", { style: `width:${Math.round(p * 100)}%` })) : null),
          h("span", { class: "dv-et" }, h("b", {}, `${v.episode}. ${v.name || "Episode " + v.episode}`), h("span", {}, soon ? `Airs ${day(v.at)}` : [v.at && day(v.at), seen && "Watched"].filter(Boolean).join("  ·  ")), v.about ? h("em", {}, v.about) : null)),
          soon ? null : h("span", { class: "dv-ea" }, iconBtn(I.check, seen ? "Mark as not watched" : "Mark as watched", () => { setWatched(v.id, !seen); episodes(); head(); }, { "aria-pressed": String(seen) }), iconBtn("play", `Play episode ${v.episode} with the best source`, () => playBest(M, v)))); })));
  }
  async function enter(){
    head(); try { M = await ask("meta", m.type, m.id); } catch (e) { box.replaceChildren(h("p", { class: "dv-note bad" }, e.message), btn("Try again", enter, "sm")); return; }
    if (M.background) art.append(h("img", { alt: "", src: M.background })); if (!M.poster && m.poster) M.poster = m.poster;
    if (M.videos.length) { episodes(); head(); if (at) { const v = M.videos.find(x => x.id === at); at = null; if (v) open(episodePage(M, v)); } } else { src = sources(M, null); box.replaceChildren(src.el); head(); }
  }
  return { el, enter, again: () => { if (!M) return; head(); if (M.videos.length) episodes(); else if (src) src.back(); }, leave: () => src && src.end() };
}
function episodePage(M, v){
  const src = sources(M, v), acts = h("div", { class: "hero-a" });
  const head = () => { const e = entryOf(v.id), p = left(e); acts.replaceChildren(btn([playIcon(), p ? `Resume at ${C.fmt(e.pos)}` : "Play"], () => (p ? resume(e) : src.first()), "primary")); }; head();
  return { el: h("div", { class: "dv" }, h("div", { class: "dv-bar" }, backBtn()), h("div", { class: "dv-hero small" }, h("div", { class: "dv-art" }, v.thumb || M.background ? h("img", { alt: "", src: v.thumb || M.background }) : ""), h("div", { class: "dv-info" }, h("p", { class: "dv-facts" }, `${M.name}   ·   Season ${v.season}, episode ${v.episode}`), h("h1", {}, v.name || `Episode ${v.episode}`), v.about ? h("p", { class: "dv-about" }, v.about) : null, acts)), src.el), again: () => { head(); src.back(); }, leave: src.end };
}

/* ---------------- playing ---------------- */
function nextOf(M, v){ if (!v) return null; const l = M.videos.filter(x => x.season > 0), i = l.findIndex(x => x.id === v.id), n = i >= 0 ? l[i + 1] : null; return n ? { id: n.id, season: n.season, episode: n.episode, name: n.name, at: n.at } : null; }
function titleOf(M, v){ return { type: M.type, id: M.id, name: M.name, poster: M.poster, art: (v && v.thumb) || M.background, year: M.year, video: v ? v.id : M.play, ...(v ? { season: v.season, episode: v.episode, label: v.name, next: nextOf(M, v) } : {}) }; }
const nameOf = t => (t.season != null ? `${t.name} ${tag(t)}${t.label ? " " + t.label : ""}` : [t.name, /^\d{4}/.test(t.year || "") && `(${t.year.slice(0, 4)})`].filter(Boolean).join(" "));
let playing = null; // { video, others(): every other source in the order to try them, tried: links already used }
function start(t, s, others, at, tried = new Set()){
  playing = { video: t.video, others, tried: tried.add(s.url) }; const title = { ...t, was: { binge: s.binge, group: s.group, res: s.res, source: s.source } }, n = t.next && !(t.next.at > Date.now()) ? t.next : null;
  C.play({ id: "title:" + t.video, url: s.url, headers: s.headers, name: nameOf(t), release: s.file, title }, at, n && { name: nameOf({ ...t, season: n.season, episode: n.episode, label: n.name }), open: () => playNext(title), warm: () => ask("best", t.type, n.id, title.was).catch(() => {}) });
}
// a row's own spare copies first, then the rows below it, then the ones above
function order(rows, s){ const i = rows.findIndex(r => r.url === s.url), l = i < 0 ? rows : [rows[i], ...rows.slice(i + 1), ...rows.slice(0, i)]; return [...(s.spares || []), ...l.flatMap(r => [r, ...r.spares])]; }
let looking = 0;
async function findAndPlay(t, was, at){
  const me = ++looking; C.toast(`Finding ${t.season != null ? `S${t.season} E${t.episode}` : "a source"}…`);
  try {
    if (!state) await refreshState(ask("state")); if (!state.addons.some(a => a.on && a.streams)) { C.show(); C.toast("Add an add-on that finds sources first.", true); return; }
    const r = await ask("streams", t.type, t.video), pick = was ? (await ask("best", t.type, t.video, was)).pick : r.rows[0]; if (me !== looking) return;
    if (!pick) { C.toast(`No source found for ${nameOf(t)}.`, true); return; }
    const row = r.rows.find(x => x.url === pick.url) || r.rows[0]; start(t, row, () => order(r.rows, row), at);
  } catch (e) { if (me === looking) C.toast(e.message, true); }
}
const playBest = (M, v) => { const e = C.entries().filter(x => x.title.id === M.id && x.title.was).sort((a, b) => b.updated - a.updated)[0]; return findAndPlay(titleOf(M, v), e && e.title.was); };
async function playNext(t){
  if (!t.next) return; let M; try { M = await ask("meta", t.type, t.id); } catch (e) { C.toast(e.message, true); return; }
  const v = M.videos.find(x => x.id === t.next.id); if (v) findAndPlay(titleOf(M, v), t.was);
}
function resume(e, at){
  const t = e.title;
  if (t.type === "file") { ask("cloudOpen", t.item, t.ref).then(url => C.play({ id: e.id, url, name: e.name, release: t.name, title: t }, at), x => C.toast(x.message, true)); return; }
  findAndPlay(t, t.was, at);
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
function sources(M, v){
  const el = h("section", { class: "dv-src" }), t = titleOf(M, v); let r = null, only = null, wantFirst = false, token = 0, gone = false;
  const has = () => state.addons.some(a => a.on && a.streams);
  function go(s){ start(t, s, () => order(r ? r.rows : [], s)); }   // r keeps filling up while the first one already plays
  function row(s){
    const words = [s.source, ...s.hdr, s.codec, s.audio.join(" ")].filter(Boolean), from = [...new Set([s.from, ...s.spares.map(x => x.from)])], langs = s.langs.filter(l => l !== "en" || s.langs.length > 1).map(l => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(l); } catch { return l; } });
    return h("button", { type: "button", class: `dv-s${s.cached === false ? " wait" : ""}`, onclick: () => go(s), title: s.file || s.name }, h("b", { class: "dv-res" }, resName(s.res)), h("span", { class: "dv-sm" }, h("span", { class: "dv-st" }, words.length ? words.map(w => h("span", {}, w)) : s.name.replace(/\s+/g, " ") || "Video"), h("span", { class: "dv-sf" }, s.file || s.about.replace(/\s+/g, " ")), h("span", { class: "dv-sf" }, [from.join(" + "), s.service, langs.slice(0, 4).join(", "), s.spares.length && `${s.spares.length} spare ${s.spares.length > 1 ? "copies" : "copy"}`].filter(Boolean).join("  ·  "))), h("span", { class: "dv-sz" }, size(s.size), s.cached === false ? h("small", {}, "Not ready yet") : ""));
  }
  function show(x){
    if (gone) return; r = x; if (wantFirst && x.rows.length && x.rows[0].cached !== false) { wantFirst = false; go(x.rows[0]); }
    const all = x.rows, kinds = [...new Set(all.map(s => s.res))].sort((a, b) => b - a); if (only != null && !kinds.includes(only)) only = null; const rows = only == null ? all : all.filter(s => s.res === only);
    const gone1 = Object.entries(x.hidden), busy = x.waiting && x.waiting.length;
    el.replaceChildren(h("div", { class: "dv-bar" }, h("h2", {}, "Sources"), kinds.length > 1 ? h("div", { class: "seg", role: "radiogroup", "aria-label": "Resolution" }, [null, ...kinds].map(k => h("button", { type: "button", role: "radio", "aria-checked": String(k === only), onclick: () => { only = k; show(r); } }, k == null ? `All ${all.length}` : resName(k)))) : null, h("span", { class: "grow" }), h("select", { "aria-label": "Order", onchange: async e => { await refreshState(ask("prefs", { sort: e.target.value })); show(await ask("again")); } }, SORTS.map(([id, n]) => h("option", { value: id, selected: state.prefs.sort === id }, n))), iconBtn(I.gear, "Source settings", () => open(setupPage()))),
      ...x.notes.map(n => h("p", { class: "dv-note" }, h("b", {}, n.from + ": "), n.text)), ...x.failed.map(f => h("p", { class: "dv-note bad" }, h("b", {}, f.name + ": "), f.why)),
      rows.length ? h("div", { class: "dv-list" }, rows.slice(0, 150).map(row)) : busy ? "" : h("div", { class: "blank" }, h("strong", {}, x.found ? "Every source is hidden by your settings" : "No sources found"), x.found ? "Change what is shown under Source settings." : x.failed.length ? "" : "Your add-ons have nothing for this one yet."),
      busy ? loading(`Waiting for ${x.waiting.join(", ")}…`) : x.failed.length ? btn("Try again", load, "sm") : "",
      !busy && gone1.length ? h("p", { class: "dv-foot" }, `Hidden by your settings: ${gone1.map(([why, n]) => `${why} (${n})`).join(", ")}.`) : "", !busy && x.unusable ? h("p", { class: "dv-foot" }, `${x.unusable} more ${x.unusable > 1 ? "are" : "is"} torrent-only. Those need a debrid account set up inside the add-on.`) : "");
    if (wantFirst && !busy) { wantFirst = false; if (all.length) go(all[0]); else C.toast("No source found.", true); }
  }
  async function load(){
    if (!has()) { r = null; el.replaceChildren(welcome(() => load())); return; }
    live.delete(token); const me = token = ++tokens; el.replaceChildren(h("div", { class: "dv-bar" }, h("h2", {}, "Sources")), loading("Asking your add-ons…")); live.set(me, p => { if (token === me) show(p); });
    try { const x = await ask("streams", M.type, t.video, me); if (token === me) show(x); } catch (e) { if (token === me) el.replaceChildren(h("p", { class: "dv-note bad" }, e.message), btn("Try again", load, "sm")); } live.delete(me);
  }
  load();
  return { el, first: () => { if (!has()) { el.scrollIntoView({ block: "center" }); return; } if (r && r.rows.length) go(r.rows[0]); else if (r && !(r.waiting || []).length) C.toast("No source found.", true); else { wantFirst = true; C.toast("Finding the best source…"); } }, back: () => { load(); }, end: () => { gone = true; live.delete(token); token = -1; } };
}

/* ---------------- add-ons and settings ---------------- */
function form(label, attrs, button, submit){
  const i = h("input", { type: "text", spellcheck: "false", autocomplete: "off", ...attrs, "aria-label": label }), b = h("button", { type: "submit", class: "btn primary" }, button), err = h("p", { class: "dv-note bad", role: "alert", hidden: true });
  i.addEventListener("keydown", e => e.stopPropagation());
  return h("form", { class: "dv-form", onsubmit: async e => { e.preventDefault(); if (b.disabled) return; b.disabled = true; b.textContent = "Checking…"; err.hidden = true; try { await submit(i.value); i.value = ""; } catch (x) { err.textContent = x.message; err.hidden = false; } b.disabled = false; b.textContent = button; } }, h("label", {}, h("span", {}, label), i), b, err);
}
const webForm = done => form("Your Crave access code (the one for Crave on the web)", { type: "password" }, "Bring my setup over", async c => { const r = await ask("fromWeb", c); C.toast(`Added ${r.names.join(", ")}`); if (r.failed.length) C.toast(`${r.failed.join(", ")} did not answer.`, true); await reload(); done(); });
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
        h("div", { class: "dv-list" }, state.addons.map((a, i) => h("div", { class: `dv-addon${a.on ? "" : " off"}` }, pic(a.logo, a.name[0], "dv-logo"), h("span", { class: "dv-at" }, h("b", {}, a.name), h("small", {}, a.bad ? `Not answering: ${a.bad}` : [a.host, a.streams && "finds sources", a.catalogs && `${a.catalogs} list${a.catalogs > 1 ? "s" : ""}`].filter(Boolean).join("  ·  "))),
          iconBtn(I.up, `Move ${a.name} up`, act(a.id, "up"), { disabled: !i }), iconBtn(I.down, `Move ${a.name} down`, act(a.id, "down"), { disabled: i === n - 1 }), a.builtin ? null : iconBtn(I.x, `Remove ${a.name}`, act(a.id, "remove")), h("span", { class: "switch" }, h("input", { type: "checkbox", checked: a.on, "aria-label": `Use ${a.name}`, onchange: act(a.id, a.on ? "off" : "on") }), h("i", {}))))),
        h("div", { class: "dv-two" }, linkForm(done), webForm(done))),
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
async function reload(all){ await refreshState(ask("state")); if (all || state.stale) await refreshState(ask("refresh", !!all)); if (first) first.render(); }
async function shown(){
  if (opened) { if (top() && top().again) top().again(); return; } opened = true; first = home(); stack = [first]; draw(); first.el.lastChild.replaceChildren(loading("Loading…"));
  try { await refreshState(ask("state")); if (state.stale) { if (state.catalogs.length) first.render(); await refreshState(ask("refresh")); } first.render(); } catch (e) { opened = false; first.el.lastChild.replaceChildren(h("p", { class: "dv-note bad" }, e.message)); }
}
// Home shows the first lists of the catalogue; a title opens on the Movies & shows page
let listed = false;
async function lists(box){
  if (listed) return; listed = true;
  try { if (!state) await refreshState(ask("state")); if (state.stale) await refreshState(ask("refresh")); } catch { listed = false; return; }
  const l = state.catalogs.filter(c => c.browse).slice(0, 4), kind = c => (c.type === "movie" ? "movies" : c.type === "series" ? "shows" : c.type);
  box.replaceChildren(...l.map(c => { const s = shelf(l.some(d => d !== c && d.name === c.name) ? `${c.name} ${kind(c)}` : c.name); s.row.append(...Array.from({ length: 9 }, () => h("div", { class: "dv-card ghost" }, h("span", { class: "dv-pic" }))));
    ask("catalog", c.key, {}).then(m => { if (m.length) s.row.replaceChildren(...m.slice(0, 30).map(x => card(x, () => { C.show(); while (stack.length > 1) stack.pop(); open(titlePage(x)); }))); else s.el.remove(); }, () => { s.el.remove(); listed = false; }); return s.el; }));
}
C.attach({
  lists,
  shown, resume, another, lighter, finished: e => { if (e.title.id) setWatched(e.title.video, true); },
  search: async t => { while (stack.length > 1) back(); if (!state) await refreshState(ask("state")); if (first) first.find(t); },
  sources: t => { if (!t.id) return; const p = top(); if (p && p.video === t.video) return; while (stack.length > 1) stack.pop(); open(titlePage({ id: t.id, type: t.type, name: t.name, poster: t.poster }, t.season != null ? t.video : null)); }
});
})();
