// Skip intro: when an episode's opening titles are on, for the button in the player. The Fire TV and web players use copies of
// this file (engine.sh in crave-live-tv). Times come from the video file's own chapters when they are named, because those always
// fit, and otherwise from Crave's site (lib/intros.js there): a saved library first, then the open databases.
// Another release of the same episode can be cut differently, so a time is checked against the length of the file that plays.
(root => {
  const SITE = "https://crave-live-tv.vercel.app/intros";
  const NAMED = /^(?:the )?(?:intro(?:duction)?|opening(?: (?:credits?|titles?|theme|song|sequence))?|(?:main |opening )?titles?(?: (?:sequence|card|theme))?|(?:main )?theme(?: song)?|title sequence|op ?\d*)$/i;
  const NEAR = 30;   // seconds of difference in length that still count as the same cut
  const fits = (a, b, dur) => a >= 0 && b - a >= 5 && b - a <= 240 && (!dur || (b < dur * .6 && b < dur - 60));

  // { id, season, episode } from an episode's id in an add-on, "tt0903747:1:2"; null for a film, a special or anything else
  function episodeOf(id){ const m = /(?:^|:)(tt\d{5,10}):(\d{1,4}):(\d{1,4})$/.exec(String(id || "")); return m && +m[2] > 0 && +m[3] > 0 ? { id: m[1], season: +m[2], episode: +m[3] } : null; }

  // chapters: [{ start, end, title }] in seconds. The first one that is named as the opening.
  function fromChapters(chapters, dur){
    for (const c of chapters || []) { const name = String(c.title || "").replace(/^[\s\d.:-]+/, "").replace(/[\s.:-]+$/, "").trim(); if (NAMED.test(name) && fits(c.start, c.end, dur)) return { a: c.start, b: c.end, from: "file" }; }
    return null;
  }

  // list: [[start, end, length of the file it was timed on or 0], ...], best first. dur: length of the file that plays.
  // When the file is shorter than the timed one, its opening may start that much earlier, so the jump lands earlier too: at worst
  // a few seconds of titles are left, and never a piece of the story gone.
  function choose(list, dur){
    if (!(dur > 0)) return null; let near = null, loose = null;
    for (const [a, b, d] of list || []) {
      if (!d) { if (!loose && fits(a, b, dur)) loose = { a, b, from: "undated" }; continue; }
      const off = dur - d; if (Math.abs(off) <= 3) { if (fits(a, b, dur)) return { a, b, from: "same" }; continue; }
      // European discs run 25 pictures a second in place of 24, so everything comes 4% sooner (or later, the other way round)
      const k = dur / d, pal = [.96, .959, 1 / .96, 1 / .959].some(x => Math.abs(k - x) < .0012); let c = null;
      if (pal) c = { a: a * k, b: b * k, gap: 1, from: "speed" };
      else if (Math.abs(off) <= NEAR) { const by = Math.min(0, off); c = { a: Math.max(0, a + by), b: b + by, gap: Math.abs(off), from: "near" }; }
      if (c && fits(c.a, c.b, dur) && (!near || c.gap < near.gap)) near = c;
    }
    // Timed on other cuts only: a time without a length would be a guess against what is known.
    return near || (!(list || []).some(x => x[2]) ? loose : null);
  }

  const known = new Map();
  // Asks the site once for each episode; [] when nobody has timed it, and also when the site can't be reached (asked again next time).
  function times(id, get = u => fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })){
    const e = episodeOf(id); if (!e) return Promise.resolve([]); const k = `${e.id}:${e.season}:${e.episode}`;
    if (!known.has(k)) { if (known.size > 200) known.clear(); known.set(k, get(`${root.CRAVE_INTROS || SITE}/find?id=${e.id}&s=${e.season}&e=${e.episode}`).then(r => (Array.isArray(r && r.l) ? r.l.filter(x => Array.isArray(x) && x.every(Number.isFinite)) : [])).catch(() => { known.delete(k); return []; })); }
    return known.get(k);
  }
  // Whether the button shows at t. Not in the last two seconds: there is nothing left to skip.
  const during = (x, t) => !!x && t >= x.a - .3 && t < x.b - 2;

  const api = { episodeOf, fromChapters, choose, times, during }; if (typeof module === "object" && module.exports) module.exports = api; else root.CraveIntros = api;
})(typeof window === "object" ? window : globalThis);
