// Thumbnails while skipping: a picture over the timeline under the mouse, and a row of pictures that slides along with each skip.
// The pictures come from the film itself (previews.js in the app). While they show, a link is left playing where it is until the
// person has settled on a spot, so looking around costs the film nothing.
// What it may ask of the player is in window.CraveSkimHost (src/crave.html).
window.CraveSkim = (() => {
  const H = window.CraveSkimHost; if (!H) return null;
  const { N, S, v, seek, fmt, pathOf, playhead, renderTime, seekTo, poke } = H;
  const { Shelf, Strip, dress } = window.CraveFilmstrip, shelf = new Shelf(500);
  const box = document.createElement("div"); document.querySelector("#hud").prepend(box);
  const strip = new Strip(box, { shelf, fmt }), card = document.createElement("div"); card.className = "peek"; card.hidden = true; card.innerHTML = '<div class="fs-c mid"><img alt="" hidden></div>'; seek.append(card);
  let film = null, off = false, over = null, from = 0, holdT = 0, hideT = 0, lastSkip = 0, serial = 0, exactT = 0, sent = "";
  const link = () => !!(H.cur && H.cur.streamId);
  function source(){
    if (!H.cur || !isFinite(v.duration) || v.duration < 60 || S.skipThumbs === false || H.clipping) return null;
    const vt = H.cur.probe && H.cur.probe.video && H.cur.probe.video[0];
    if (vt && vt.dvProfile === 5) return null;   // Dolby Vision without a normal picture inside comes out purple and green
    const input = H.cur.streamId ? H.cur.playUrl : H.cur.kind === "file" && H.cur.file ? pathOf(H.cur.file) : null; if (!input) return null;
    if (!film || film.me !== H.cur) { film = { me: H.cur, id: "f" + ++serial }; }
    // HDR has to be known first, or its pictures come out grey
    if (off || (!H.cur.probe && H.cur.probing)) return null;
    return { id: film.id, input, stream: H.cur.streamId || "", secs: v.duration, single: !!H.cur.oneLine, hdr: !!(vt && /HDR10|HLG/.test(vt.hdr)) };
  }
  const ready = () => !!source();
  // What is wanted now: under the mouse, then the row, then (when there is nothing else to do) one more of an even spread over the film.
  function ask(exact, spare){
    const o = source(); if (!o) return; let l = [];
    if (over != null && !shelf.get(over)) l.push({ t: Math.round(over) });
    l.push(...strip.missing());
    if (exact != null && !l.length && !(shelf.get(exact) || {}).exact) l.push({ t: Math.round(exact), exact: true });
    if (!l.length && spare != null) l.push({ t: spare, spare: true });
    const key = o.id + JSON.stringify(l); if (key === sent) return; sent = key;
    N.previewWant(o, l);
  }
  // Once it rests on a spot, the picture is replaced by the very frame.
  function settle(t){ clearTimeout(exactT); exactT = setTimeout(() => ask(t), 280); }
  N.onPreview(m => {
    if (!film || m.id !== film.id) return; sent = "";
    if (m.off) { off = true; card.hidden = true; strip.hide(); return; }
    shelf.put(m.t, URL.createObjectURL(new Blob([m.jpg], { type: "image/jpeg" })), m.exact);
    if (over != null) { dress(card.firstChild, shelf, over, spread() * 1.2); } strip.paint(); ask();
    const at = over != null ? over : strip.open ? strip.t : null; if (at != null && !m.exact) settle(at);
  });
  const spread = () => Math.max(10, Math.ceil(v.duration / 100));
  setInterval(async () => {
    if (over != null || strip.open || holding || document.hidden || v.seeking || H.struggling || !ready()) return;
    if (link()) { const me = H.cur, s = await N.streamStats(me.streamId); if (H.cur !== me || !s || !(s.full || s.ahead > s.size / v.duration * 60) || over != null || strip.open) return; }
    const step = spread(), here = Math.floor(v.currentTime / step), n = Math.floor((v.duration - 1) / step);
    for (let d = 0; d <= n; d++) for (const i of d ? [here + d, here - d] : [here]) if (i >= 0 && i <= n && !shelf.get(i * step) && !(film.tried || (film.tried = new Set())).has(i)) { film.tried.add(i); ask(null, i * step); return; }
  }, 700);

  // the picture under the mouse
  function hover(t, x){
    if (!ready()) { leave(); return false; }
    over = Math.max(0, Math.min(v.duration - 1, t)); if (strip.open) hide();
    card.hidden = false; const w = card.offsetWidth / 2 || 120; card.style.left = Math.max(w, Math.min(seek.clientWidth - w, x)) + "px";
    dress(card.firstChild, shelf, over, spread() * 1.2); ask(); settle(over); return true;
  }
  function leave(){ over = null; card.hidden = true; clearTimeout(exactT); }
  function hide(){ clearTimeout(hideT); strip.hide(); }

  // Skipping. The first one goes at once. More in quick succession only move the row, and the film jumps when they stop.
  let holding = false;
  function go(){ clearTimeout(holdT); if (!holding) return; holding = false; seekTo(H.target != null ? H.target : v.currentTime); }
  function skip(sec){
    if (!ready()) return false;
    const now = performance.now(), again = strip.open && now - lastSkip < 900; lastSkip = now; leave();
    if (!again) from = playhead();
    const to = Math.max(0, Math.min(v.duration - .05, playhead() + sec));
    if (again && link()) { holding = true; H.target = to; renderTime(); clearTimeout(holdT); holdT = setTimeout(go, 320); } else seekTo(to);
    strip.show(to, { from, step: Math.abs(sec), dur: v.duration }); ask(); settle(to);
    clearTimeout(hideT); hideT = setTimeout(hide, 1500); poke(); return true;
  }
  v.addEventListener("emptied", () => { leave(); hide(); clearTimeout(holdT); holding = false; film = null; shelf.clear(); N.previewStop(); });
  return { ready, hover, leave, skip, get holding(){ return holding; }, get waits(){ return ready() && link(); } };
})();
