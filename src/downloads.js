// Downloads: the Download line on a title, the window that asks which version and where to, and the list of what is saved.
// downloads.js (main process) does the saving; discover.js hands its helpers over and shows these.
window.CraveDownloads = kit => {
"use strict";
const N = window.craveNative; if (!N || !N.downloads) return null;
const { C, h, icon, I, btn, iconBtn, act, pic, size, resName, loading, ask, nameOf, goTitle, showPage, titleOf, hasAddons, setup, playSaved } = kit;
let all = []; const watchers = new Set();
async function call(name, ...args){ let r; try { r = await N.downloads(name, ...args); } catch { r = null; } if (!r || r.error) throw new Error((r && r.error) || "Something went wrong. Try again."); return r.ok; }
const go = (name, ...args) => call(name, ...args).catch(e => C.toast(e.message, true));

/* ---------------- words ---------------- */
const pct = d => `${Math.floor(d.part * 100)}%`, open = d => !["done", "missing"].includes(d.state);
const time = s => (s < 60 ? "under a minute left" : s < 3600 ? `${Math.round(s / 60)} min left` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min left`);
const ep = t => (t.season != null ? [`Season ${t.season}, Episode ${t.episode}`, t.label].filter(Boolean).join("  ") : "");
const quality = d => [d.res && resName(d.res), d.words].filter(Boolean).join(", ");
const amount = d => (d.exact ? `${d.got ? size(d.got) : "0 MB"} of ${size(d.size)}` : "");
function status(d){
  if (d.state === "active") return d.held === "hold" ? `Waiting while you watch, ${amount(d)}` : [amount(d) || "Finding the file…", d.speed ? `${size(d.speed)} a second` : "", d.held === "slow" ? "slower while you watch" : d.left ? time(d.left) : ""].filter(Boolean).join(", ");
  if (d.state === "waiting") return d.why || (d.got ? `Next in line, ${amount(d)}` : "Next in line");
  if (d.state === "paused") return `Paused${d.got ? ", " + amount(d) : ""}`;
  if (d.state === "failed") return d.why;
  if (d.state === "missing") return "The file isn't there any more. It was moved or deleted, or its drive isn't plugged in.";
  return [quality(d), size(d.size)].filter(Boolean).join(", ");
}
const of = video => all.find(d => d.video === video), saved = video => all.find(d => d.video === video && d.state === "done");

/* ---------------- the line on a title, and the small button on an episode ---------------- */
function action(M, v){
  const d = of(v ? v.id : M.play);
  if (!d || d.state === "missing") return act(I.dl, "Download", "", () => sheet(M, v));
  if (d.state === "done") return act(I.check, "Downloaded", size(d.size), showPage);
  return act(d.state === "failed" ? I.x : I.dl, { active: "Downloading", waiting: "Waiting to download", paused: "Download paused", failed: "Download stopped" }[d.state], d.got ? pct(d) : "", showPage);
}
const markOf = d => (!d || d.state === "missing" ? "Download" : d.state === "done" ? "Downloaded" : d.state === "failed" ? "Download stopped" : `Downloading, ${pct(d)}`);
function episode(M, v){ const b = iconBtn(I.dl, "", () => { const d = of(v.id); if (!d || d.state === "missing") sheet(M, v); else showPage(); }, { "data-dl": v.id }); mark(b); return b; }
function mark(b){ const d = of(b.dataset.dl), w = markOf(d); if (b.title !== w || !b.title) { b.title = w; b.setAttribute("aria-label", w); } b.setAttribute("aria-pressed", String(!!d && d.state === "done")); }
const marks = box => box.querySelectorAll("[data-dl]").forEach(mark);
function season(M, list, n){ return btn("Download season", () => { const rest = list.filter(v => !of(v.id) || of(v.id).state === "missing"); if (!rest.length) { showPage(); return; } sheet(M, rest[0], rest, n ? `Season ${n}` : "Specials"); }, "sm"); }
function cloudFile(item, f){
  const video = `cloud:${item.service}:${item.id}:${f.name}`, title = { type: "file", name: f.name, video, item: { service: item.service, id: item.id, n: item.n }, ref: f.ref };
  const b = iconBtn(I.dl, "", async () => { if (of(video)) { showPage(); return; } sheet(null, null, null, "", { title, size: f.size, item: { title, want: { file: f.name, size: f.size }, exact: true, cloud: { item: title.item, ref: f.ref } } }); }, { "data-dl": video }); mark(b); return b;
}

/* ---------------- which version, and where to ---------------- */
function sheet(M, v, many, label, cloud){
  const dlg = h("dialog", { class: "dls", "aria-labelledby": "dlsT" }), list = h("div", { class: "dls-list", role: "radiogroup", "aria-label": "Version" }), where = h("div", { class: "dls-where" }), foot = h("div", { class: "dls-foot" }), warn = h("p", { class: "dv-note bad", hidden: true });
  const t = cloud ? cloud.title : titleOf(M, v); let rows = [], pickd = null, more = false, room = null, gone = false;
  const need = () => (cloud ? cloud.size : pickd ? pickd.size * (many ? many.length : 1) : 0), close = () => { gone = true; dlg.close(); dlg.remove(); };
  dlg.addEventListener("cancel", close); dlg.addEventListener("click", e => { if (e.target === dlg) close(); }); dlg.addEventListener("keydown", e => e.stopPropagation());
  dlg.append(h("h3", { id: "dlsT" }, `Download ${cloud ? t.name : many ? `${M.name}, ${label}` : M.name}`), many ? h("p", { class: "dls-sub" }, `${many.length} episode${many.length > 1 ? "s" : ""}. Every episode takes the version you pick, or the nearest one there is.`) : v ? h("p", { class: "dls-sub" }, ep(t)) : "", cloud ? "" : list, where, warn, foot);
  document.body.append(dlg); dlg.showModal();
  function paint(){
    const l = more ? rows : rows.slice(0, 5);
    list.replaceChildren(...l.map(r => h("button", { type: "button", role: "radio", class: "dls-v", "aria-checked": String(r === pickd), title: r.file || r.name, onclick: () => { pickd = r; paint(); } }, h("i", {}), h("b", {}, resName(r.res)), h("span", {}, [...r.hdr, ...r.audio.slice(0, 2), r.source].filter(Boolean).join(", ") || r.name.replace(/\s+/g, " ")), h("em", {}, size(r.size)))), rows.length > 5 && !more ? h("button", { type: "button", class: "linkbtn", onclick: () => { more = true; paint(); } }, `Show ${rows.length - 5} more`) : "");
    tail();
  }
  function tail(){
    where.replaceChildren(...(room ? [icon(I.folder), h("div", {}, h("small", {}, "Save in"), h("b", { title: room.folder }, room.folder), room.free != null ? h("small", {}, `${size(room.free)} free`) : ""), btn("Change folder", async () => { if (await N.folderChoose("films")) { room = await call("room"); tail(); } }, "sm")] : [loading("Checking your folder…")]));
    const n = need(), tight = room && room.free != null && n && room.free < n; warn.hidden = !tight; if (tight) warn.textContent = `This needs ${many ? "about " : ""}${size(n)}. Choose another folder or a smaller version.`;
    foot.replaceChildren(btn("Cancel", close, "ghost"), btn(many ? `Download ${many.length} episode${many.length > 1 ? "s" : ""}${n ? `, about ${size(n)}` : ""}` : `Download${n ? " " + size(n) : ""}`, start, "primary", { disabled: !room || !(cloud || pickd) || !!tight }));
  }
  async function start(){
    const r = pickd, item = cloud ? null : { res: r.res, size: r.size, file: r.file, binge: r.binge, group: r.group, source: r.source }, words = r ? [...r.hdr, ...r.audio.slice(0, 2), r.source].filter(Boolean).join(", ") : "";
    const items = cloud ? [cloud.item] : (many || [v]).map((x, i) => (i ? { title: titleOf(M, x), want: { ...item, file: "" }, words: "" } : { title: t, want: item, words, exact: true, row: { url: r.url, headers: r.headers } }));
    try { const n = await call("add", items, room.folder); close(); C.toast(n > 1 ? `Downloading ${n} episodes` : `Downloading ${cloud ? t.name : nameOf(t)}`); } catch (e) { warn.hidden = false; warn.textContent = e.message; }
  }
  tail(); call("room").then(r => { room = r; if (!gone) tail(); }, () => {});
  if (cloud) return;
  if (!hasAddons()) { list.replaceChildren(h("p", { class: "dv-note" }, "Crave needs an add-on that finds sources before it can download."), btn("Open add-ons", () => { close(); setup(); }, "sm")); return; }
  list.append(loading("Asking your add-ons…"));
  ask("streams", M.type, t.video).then(x => { if (gone) return; rows = x.rows.filter(r => r.cached !== false && !/\.(m3u8|mpd)(\?|$)/i.test(r.url)); pickd = rows[0] || null; if (rows.length) paint(); else list.replaceChildren(h("p", { class: "dv-note" }, x.rows.length ? "Your debrid service still has to fetch every version of this one. Try again later." : "Your add-ons have nothing for this one yet.")); }, e => { if (!gone) list.replaceChildren(h("p", { class: "dv-note bad" }, e.message)); });
}
// The button in the player: the very version that is playing, without asking anything. It asks only when there is no room for it.
async function current(t, s){
  const d = of(t.video); if (d && d.state !== "missing") { if (document.fullscreenElement) await document.exitFullscreen().catch(() => {}); showPage(); return; }
  const file = t.type === "file", { was, ...title } = t, bytes = (!file && s.size) || 0, words = file ? "" : [...(s.hdr || []), ...(s.audio || []).slice(0, 2), s.source].filter(Boolean).join(", ");
  const item = file ? { title, want: { file: t.name, size: 0 }, exact: true, cloud: { item: t.item, ref: t.ref }, row: { url: s.url } } : { title, want: { res: s.res, size: s.size, file: s.file, binge: s.binge, group: s.group, source: s.source }, words, exact: true, row: { url: s.url, headers: s.headers } };
  try {
    const room = await call("room"); if (bytes && room.free != null && room.free < bytes) { if (document.fullscreenElement) await document.exitFullscreen().catch(() => {}); sheet(null, null, null, "", { title, size: bytes, item }); return; }
    await call("add", [item], room.folder); C.toast(`Downloading ${nameOf(title)}${bytes ? `, ${size(bytes)}` : ""}. It goes slower while you watch.`);
  } catch (e) { C.toast(e.message, true); }
}
// What that button says
function wordsFor(video){ const d = of(video); return !d || d.state === "missing" ? "Download" : d.state === "done" ? "Downloaded" : d.state === "failed" ? "Download stopped" : d.state === "paused" ? "Download paused" : `Downloading ${pct(d)}`; }
function sure(d, then){
  const dlg = h("dialog", { class: "dls small" }), name = nameOf(d.title), close = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener("cancel", close); dlg.addEventListener("keydown", e => e.stopPropagation());
  dlg.append(h("h3", {}, `Delete ${name}?`), h("p", { class: "dls-sub" }, `This frees ${size(d.size)}. The file goes to the Recycle Bin.`), h("div", { class: "dls-foot" }, btn("Keep it", close, "ghost"), btn("Delete file", () => { close(); then(); }, "primary"))); document.body.append(dlg); dlg.showModal();
}

/* ---------------- the list ---------------- */
const titlesOf = l => { const m = new Map(); for (const d of l) { const k = d.title.id || d.video; m.set(k, [...(m.get(k) || []), d]); } return [...m.values()]; };
const byEpisode = (a, b) => (a.title.season ?? 0) - (b.title.season ?? 0) || (a.title.episode ?? 0) - (b.title.episode ?? 0);
function buttons(d){
  const n = nameOf(d.title), b = [];
  if (d.state === "active" || d.state === "waiting") b.push(iconBtn(I.pause, `Pause ${n}`, () => go("pause", d.id)));
  if (d.state === "paused" || d.state === "failed") b.push(iconBtn(I.dl, d.state === "failed" ? `Try ${n} again` : `Carry on with ${n}`, () => go("resume", d.id)));
  if (d.state === "waiting") b.push(iconBtn(I.up, `Download ${n} first`, () => go("first", d.id)));
  if (d.state === "done") b.push(iconBtn(I.folder, `Show ${n} in its folder`, () => go("show", d.id)));
  b.push(iconBtn(I.x, d.state === "done" ? `Delete ${n}` : d.state === "missing" ? `Remove ${n} from this list` : `Cancel ${n}`, () => (d.state === "done" ? sure(d, () => go("remove", d.id, true)) : go("remove", d.id)))); return b;
}
const bar = d => (open(d) ? h("i", { class: "dl-bar" }, h("b", { style: `width:${d.part * 100}%` })) : null);
const press = d => (d.state === "done" ? playSaved(d) : d.title.id ? goTitle({ id: d.title.id, type: d.title.type, name: d.title.name, poster: d.title.poster }) : null);
function row(d){
  const e = ep(d.title); return h("div", { class: `dl-row ${d.state}`, "data-id": d.id }, h("button", { type: "button", class: "dl-hit", onclick: () => press(d), title: d.state === "done" ? `Play ${nameOf(d.title)}` : d.title.name }, pic(d.art, d.title.name, "wide"), h("span", { class: "dl-t" }, h("b", {}, d.title.name), e ? h("span", {}, e) : null, h("span", { class: "dl-s" }, status(d)), bar(d))), h("span", { class: "dl-b" }, buttons(d)));
}
const shown = d => (d.state === "failed" ? "Stopped" : d.state === "waiting" && !d.got ? "Next" : pct(d));
const fill = d => h("div", { class: `dl-fill ${d.state}` }, pic(d.poster, d.title.name), open(d) ? [h("i", { class: "dl-dark", style: `height:${100 - d.part * 100}%` }), h("b", { class: "dl-pct" }, shown(d))] : null);
// One poster for each title; the episodes of a show share it, and it fills for the one on its way.
function tile(l){
  const busy = l.find(d => d.state === "active") || l.find(open), d = busy || l[0], show = d.title.season != null, more = l.filter(open).length - 1;
  const words = () => { const x = all.find(y => y.id === d.id) || d, n = l.filter(y => y.state === "done").length;
    if (!busy) return x.state === "missing" && !show ? "File not found" : show ? `${n} episode${n === 1 ? "" : "s"}, ${size(sum(l))}` : size(x.size);
    const now = { active: x.held === "hold" ? "Waiting while you watch" : x.left ? time(x.left) : "Starting…", waiting: x.why ? "Trying again soon" : "Next in line", paused: "Paused", failed: x.why }[x.state]; return (show ? `S${x.title.season} E${x.title.episode}, ` : "") + now + (more > 0 ? `, ${more} more` : ""); };
  const el = h("div", { class: "dl-tile", "data-id": d.id }, h("button", { type: "button", class: "dv-hit", onclick: () => (show ? showEpisodes(d.title.id) : press(d)), title: open(d) || d.state === "missing" ? status(d) : d.title.name, "aria-label": [d.title.name, words()].join(", ") }, fill(d), h("span", { class: "n" }, d.title.name), h("span", { class: "s" }, words())), h("span", { class: "dl-b" }, show && l.length > 1 ? null : buttons(d)));
  el.words = words; return el;
}
function showEpisodes(id){ only = id; paint(); }
let only = "", box = null, room = null, sig = "";
const nothing = () => h("div", { class: "blank" }, h("strong", {}, "Nothing downloaded yet"), "Open a movie or an episode and choose Download. It then plays without a connection.");
function head(){
  const busy = all.some(d => ["active", "waiting"].includes(d.state)), paused = all.some(d => d.state === "paused"), used = sum(all.filter(d => d.state === "done"));
  return h("div", { class: "dl-head" }, h("span", { class: "dl-use" }, [used ? `${size(used)} downloaded` : "", room && room.free != null ? `${size(room.free)} free` : ""].filter(Boolean).join(", ")), h("span", { class: "dl-where", title: room ? room.folder : "" }, room ? room.folder : ""), h("button", { type: "button", class: "linkbtn", onclick: async () => { if (await N.folderChoose("films")) { room = await call("room"); paint(); } } }, "Change folder"), h("span", { class: "grow" }), busy ? btn("Pause all", () => go("pause"), "sm") : paused ? btn("Carry on with all", () => go("resume"), "sm") : null);
}
const sum = l => l.reduce((a, d) => a + d.size, 0);
// All titles as posters, what is still coming first; or the episodes of one show.
function body(){
  if (!all.length) return [head(), nothing()]; const l = only ? all.filter(d => d.title.id === only).sort(byEpisode) : [];
  if (l.length) return [h("button", { type: "button", class: "dv-back", onclick: () => showEpisodes("") }, icon(I.back), "All downloads"), h("section", { class: "dl-sec" }, h("h2", {}, l[0].title.name), h("div", { class: "dl-list" }, l.map(row)))];
  only = ""; return [head(), h("div", { class: "dv-grid" }, titlesOf([...all.filter(open), ...all.filter(d => !open(d)).sort((x, y) => y.ended - x.ended)]).map(tile))];
}
// Redraws only when something other than the numbers changed, so a button is never replaced under the mouse.
const shape = () => only + (room && room.folder) + all.map(d => d.id + d.state + d.why + d.held + !d.got).join();
function paint(force){
  if (!box) return; const s = shape(); if (s !== sig || force || !box.firstChild) { sig = s; const at = document.activeElement, name = box.contains(at) && at.getAttribute("aria-label"); box.replaceChildren(...body()); const b = name && [...box.querySelectorAll("button")].find(x => x.getAttribute("aria-label") === name); if (b) b.focus(); return; }
  const put = (el, w) => { if (el && el.textContent !== w) el.textContent = w; };
  for (const d of all) { const r = box.querySelector(`[data-id="${d.id}"]`); if (!r) continue; put(r.querySelector(".dl-s"), status(d)); put(r.querySelector(".s"), r.words ? r.words() : ""); put(r.querySelector(".dl-pct"), shown(d));
    const i = r.querySelector(".dl-bar b"), f = r.querySelector(".dl-dark"); if (i) i.style.width = `${d.part * 100}%`; if (f) f.style.height = `${100 - d.part * 100}%`; }
}
function page(){ box = h("div", { class: "dl" }); call("room").then(r => { room = r; paint(true); }, () => {}); setTimeout(() => paint(true)); return box; }

/* ---------------- the button at the top, there while something is being saved ---------------- */
const chip = h("button", { type: "button", class: "tab dl-chip", hidden: true, onclick: showPage }); { const r = document.querySelector(".top-r"); if (r) r.prepend(chip); }
function top(){
  const d = all.find(x => x.state === "active"), n = all.filter(open).length; chip.hidden = !n; if (chip.hidden) return;
  const stuck = !d && all.some(x => x.state === "failed"), w = d ? pct(d) : stuck ? "Stopped" : "Paused"; if (!chip.firstChild) chip.append(icon(I.dl), h("span", {})); chip.lastChild.textContent = w; chip.title = d ? `Downloading ${nameOf(d.title)}${n > 1 ? ` and ${n - 1} more` : ""}` : "Downloads"; chip.setAttribute("aria-label", `${chip.title}, ${w}`);
}

function got(l){ all = l || []; top(); paint(); watchers.forEach(f => f(all)); }
N.onDownloads(got); call("list").then(got, () => {});
return { current, wordsFor, action, episode, season, cloudFile, marks, page, saved, byId: id => all.find(d => d.id === id && d.state === "done"), watch: f => watchers.add(f),
  // for the row on Home: one card for each title that is ready
  titles: type => titlesOf(all.filter(d => d.state === "done" && d.title.id && (!type || (type === "movie") === (d.title.type === "movie")))).map(l => { const d = l.sort(byEpisode)[0], t = d.title, n = l.length; return { key: d.id + n, name: t.name, poster: d.poster, art: d.art, sub: t.season != null ? `${n} episode${n > 1 ? "s" : ""}` : size(d.size), line: t.name, go: () => (t.season != null ? showPage() : playSaved(d)) }; }) };
};
