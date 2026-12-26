// The pictures that show where a skip lands, for Crave on the PC and on the TV (player/engine.sh in crave-live-tv copies this file).
// Shelf keeps the pictures made so far. Strip is the row of five that slides along with each skip.
(function (root) {
  class Shelf {
    constructor(most = 400) { this.most = most; this.all = new Map(); }
    put(t, url, exact) { const k = Math.round(t), old = this.all.get(k); if (old && old.exact && !exact) { this.free(url); return; } if (old) this.free(old.url); this.all.delete(k); this.all.set(k, { t: k, url, exact }); while (this.all.size > this.most) { const [f, x] = this.all.entries().next().value; this.free(x.url); this.all.delete(f); } }
    get(t) { return this.all.get(Math.round(t)); }
    // The closest picture there is, to show dimmed until the right one is ready.
    near(t, within) { let best = null, d = within; for (const x of this.all.values()) { const n = Math.abs(x.t - t); if (n < d) { d = n; best = x; } } return best; }
    free(url) { if (/^blob:/.test(url)) URL.revokeObjectURL(url); }
    clear() { for (const x of this.all.values()) this.free(x.url); this.all.clear(); }
  }

  const SIDE = 2;
  class Strip {
    // fmt: seconds to text; shelf: a Shelf
    constructor(el, { shelf, fmt }) { Object.assign(this, { el, shelf, fmt, cards: new Map(), open: false, at: 0 }); el.classList.add('fstrip'); el.setAttribute('aria-hidden', 'true'); this.row = document.createElement('div'); this.row.className = 'fs-row'; this.cap = document.createElement('div'); this.cap.className = 'fs-cap'; el.append(this.row, this.cap); }
    // t: where the skip lands, from: where it started, step: seconds between the pictures, dur: length of the film
    show(t, { from, step, dur }) {
      const n = this.open && step === this.step && dur === this.dur ? (t - this.zero) / step : NaN, slides = Number.isFinite(n) && Math.abs(n - Math.round(n)) < 0.02;
      if (!slides) { this.row.replaceChildren(); this.cards.clear(); this.zero = t; this.step = step; this.dur = dur; this.at = 0; this.fill(); } 
      if (slides) { const to = Math.round(n); this.fill(); if (Math.abs(to - this.at) > SIDE + 1) { this.at = to; this.fill(); void this.row.offsetWidth; } else { this.at = to; this.fill(true); void this.row.offsetWidth; } }
      this.t = t; this.open = true; this.place(); this.paint(); this.el.classList.add('on');
      const by = Math.round(t - from); this.cap.innerHTML = ''; const b = document.createElement('b'); b.textContent = this.fmt(t); this.cap.append(b); if (by) { const s = document.createElement('span'); s.textContent = `${by > 0 ? '+' : '−'}${Math.abs(by) < 60 ? `${Math.abs(by)} s` : `${Math.floor(Math.abs(by) / 60)} min${Math.abs(by) % 60 ? ` ${Math.abs(by) % 60} s` : ''}`}`; this.cap.append(s); }
    }
    hide() { this.open = false; this.el.classList.remove('on'); }
    time(i) { return this.zero + i * this.step; }
    fits(i) { const t = this.time(i); return t >= -0.5 && t < this.dur - 0.5; }
    fill(keep) {
      for (let i = this.at - SIDE - 1; i <= this.at + SIDE + 1; i++) if (!this.cards.has(i) && this.fits(i)) { const c = document.createElement('div'), im = document.createElement('img'); c.className = 'fs-c'; im.alt = ''; im.hidden = true; c.append(im); this.row.append(c); this.cards.set(i, c); if (keep) this.put(c, i - (i > this.at ? this.at - 1 : this.at + 1)); }
      for (const [i, c] of this.cards) if (Math.abs(i - this.at) > SIDE + 2) { c.remove(); this.cards.delete(i); }
    }
    put(c, d) { c.style.setProperty('--d', d); c.classList.toggle('mid', d === 0); c.classList.toggle('off', Math.abs(d) > SIDE); }
    place() { for (const [i, c] of this.cards) this.put(c, i - this.at); }
    // Shows what is on the shelf; call again whenever a picture arrives.
    paint() { if (!this.open) return; for (const [i, c] of this.cards) dress(c, this.shelf, this.time(i), Math.max(20, this.step * 1.5)); }
    // The moments still missing, the middle one first.
    missing() { if (!this.open) return []; const l = []; for (const d of [0, 1, -1, 2, -2, 3, -3]) { const i = this.at + d; if (this.fits(i) && !this.shelf.get(this.time(i))) l.push({ t: Math.max(0, Math.round(this.time(i))) }); } return l; }
  }
  function dress(c, shelf, t, within) {
    const x = shelf.get(t) || shelf.near(t, within), im = c.querySelector('img'); if (!x) { if (im.getAttribute('src')) im.removeAttribute('src'); im.hidden = true; return; }
    if (!im.onload) im.onload = () => { const box = c.closest('.fstrip, .peek'); if (box && im.naturalWidth) box.style.setProperty('--film', Math.max(1.2, Math.min(2.4, im.naturalWidth / im.naturalHeight)).toFixed(3)); };
    if (im.getAttribute('src') !== x.url) im.src = x.url; im.hidden = false; c.classList.toggle('soon', x.t !== Math.round(t));
  }
  const api = { Shelf, Strip, dress }; if (typeof module === 'object' && module.exports) module.exports = api; else root.CraveFilmstrip = api;
})(typeof window === 'object' ? window : globalThis);
