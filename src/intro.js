// The Skip intro button: over the picture while an episode's opening titles are on. When they are on comes from intros.js.
window.CraveIntro = (() => {
  const H = window.CraveSkimHost, T = window.CraveIntros; if (!H || !T) return null;
  const { v, S, playhead, seekTo, poke } = H, stage = document.getElementById("stage");
  const b = document.createElement("button"); b.type = "button"; b.className = "introbtn"; b.hidden = true; b.title = "Skip intro (I)";
  b.innerHTML = '<i></i><span>Skip intro</span><svg class="i" aria-hidden="true"><use href="#i-next"/></svg>'; stage.append(b);
  const fill = b.firstChild; let me = null, dur = 0, probe = null, list = null, x = null;
  function look(){
    const cur = H.cur, id = cur && cur.title && T.episodeOf(cur.title.video);
    if (cur !== me) { me = cur; list = null; x = null; dur = 0; probe = null; if (id) T.times(cur.title.video).then(l => { if (me === cur) { list = l; dur = 0; look(); } }); }
    if (!id || S.skipIntro === false || H.clipping || !isFinite(v.duration)) { b.hidden = true; return; }
    // worked out again when the length or the file's own chapters become known
    if (dur !== v.duration || probe !== cur.probe) { dur = v.duration; probe = cur.probe; x = T.fromChapters(probe && probe.chapters, dur) || T.choose(list, dur); }
    const t = playhead(), on = T.during(x, t); if (on === b.hidden) b.hidden = !on; if (on) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, (t - x.a) / (x.b - x.a)))})`;
  }
  function skip(){ if (b.hidden || !x) return false; seekTo(x.b); b.hidden = true; poke(); return true; }
  b.addEventListener("click", e => { e.stopPropagation(); skip(); stage.focus({ preventScroll: true }); }); b.addEventListener("dblclick", e => e.stopPropagation());
  for (const n of ["timeupdate", "durationchange", "seeking", "emptied"]) v.addEventListener(n, look);
  return { skip, get at(){ return x; } };
})();
