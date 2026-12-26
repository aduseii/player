// The sounds of moving through Crave: one for each step, OK, Back and the end of a row. They are worked out here rather than kept as
// files. The Fire TV and web players use copies of this file (player/engine.sh in crave-live-tv), so every device sounds the same.
(function (root) {
  // One voice: { f: start pitch, to: end pitch, bend: seconds to get there, d: seconds until it has faded to a third, a: seconds to come in, v: loudness, at: when it starts }.
  // A low knock on wood. Back is two of them going down, OK two going up. At the end of a row it is softer and duller, as if nothing gave way.
  const SOUNDS = {
    move: [{ f: 190, to: 120, bend: 0.03, d: 0.02, a: 0.002, v: 1 }],
    ok: [{ f: 190, to: 120, bend: 0.03, d: 0.02, a: 0.002, v: 0.75 }, { f: 290, to: 185, bend: 0.03, d: 0.032, a: 0.002, v: 1, at: 0.085 }],
    back: [{ f: 215, to: 140, bend: 0.03, d: 0.02, a: 0.002, v: 0.8 }, { f: 150, to: 95, bend: 0.035, d: 0.03, a: 0.002, v: 1, at: 0.08 }],
    end: [{ f: 120, to: 85, bend: 0.03, d: 0.014, a: 0.004, v: 1 }],
  };
  const LOUD = { move: 0.45, ok: 0.52, back: 0.5, end: 0.26 };

  // The samples of one sound, -1 to 1. what: move, ok, back or end.
  function render(what, rate = 48000) {
    const voices = SOUNDS[what], long = Math.max(...voices.map((x) => (x.at || 0) + x.a + x.d * 6.5)), out = new Float32Array(Math.ceil(long * rate));
    for (const x of voices) {
      const from = Math.round((x.at || 0) * rate), a = x.a; let turn = 0;
      for (let i = from; i < out.length; i += 1) {
        const t = (i - from) / rate, f = x.to + (x.f - x.to) * Math.exp(-t * 3 / x.bend);
        out[i] += Math.sin(turn) * x.v * (t < a ? 0.5 - 0.5 * Math.cos(Math.PI * t / a) : Math.exp(-(t - a) / x.d)); turn += 2 * Math.PI * f / rate;
      }
    }
    const fade = Math.min(out.length, Math.round(0.004 * rate)); for (let i = 0; i < fade; i += 1) out[out.length - 1 - i] *= i / fade;
    let top = 0; for (const s of out) top = Math.max(top, Math.abs(s)); const g = LOUD[what] / top; for (let i = 0; i < out.length; i += 1) out[i] *= g;
    return out;
  }

  // A sound as a small audio file in base64, for the Fire TV app, which plays it itself: a web page there is not allowed to until it is touched.
  function wav(what, rate = 48000) {
    const s = render(what, rate), v = new DataView(new ArrayBuffer(44 + s.length * 2)), word = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    word(0, 'RIFF'); v.setUint32(4, 36 + s.length * 2, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, s.length * 2, true);
    for (let i = 0; i < s.length; i += 1) v.setInt16(44 + i * 2, Math.round(s[i] * 32767), true);
    let t = ''; for (const b of new Uint8Array(v.buffer)) t += String.fromCharCode(b); return btoa(t);
  }

  // on(): whether the person wants sounds. native: the Fire TV app, if it can play them.
  function player({ on = () => true, native = null } = {}) {
    let ctx = null, rest = 0, last = 0, was = ''; const made = {};
    if (native) native.sounds(JSON.stringify(Object.fromEntries(Object.keys(SOUNDS).map((w) => [w, wav(w)]))));
    const start = (what, rate) => { if (!made[what]) { const s = render(what, ctx.sampleRate); made[what] = ctx.createBuffer(1, s.length, ctx.sampleRate); made[what].getChannelData(0).set(s); } const n = ctx.createBufferSource(); n.buffer = made[what]; n.playbackRate.value = rate; n.connect(ctx.destination); n.start(); };
    return function play(what, rate = 1) {
      const now = Date.now(); if (!on() || (now - last < 45 && (what === was || !/^(ok|back)$/.test(what)))) return; last = now; was = what; // holding a button down is a run of ticks, never a buzz
      if (native) { native.sound(what, rate); return; }
      try {
        ctx = ctx || new (root.AudioContext || root.webkitAudioContext)(); clearTimeout(rest); rest = setTimeout(() => ctx.suspend(), 15000);
        if (ctx.state === 'running') start(what, rate); else ctx.resume().then(() => { if (Date.now() - now < 200) start(what, rate); }).catch(() => {}); // a browser says no until the page is clicked: better silent than late
      } catch { /* no sound on this device */ }
    };
  }

  // For a mouse, a finger or the Tab key. of(element): what it belongs to that can be chosen, or null for none or where it should stay quiet. back(control): whether it goes back.
  function pointer(play, { of, back = () => false, doc = root.document }) {
    let on = null, x = 0, y = 0;
    doc.addEventListener('pointermove', (e) => { // only when the mouse itself moves, not when a list scrolls under it
      if (e.pointerType !== 'mouse' || (e.screenX === x && e.screenY === y)) return; x = e.screenX; y = e.screenY; const c = of(e.target); if (c === on) return; on = c; if (c && !e.buttons) play('move');
    }, { passive: true, capture: true });
    doc.addEventListener('click', (e) => { if (!e.isTrusted) return; const c = of(e.target); if (c) play(back(c) ? 'back' : 'ok'); }, true);
    doc.addEventListener('focusin', (e) => { const c = of(e.target); if (c && c !== on && e.target.matches(':focus-visible') && tab) play('move'); });
    let tab = false; doc.addEventListener('keydown', (e) => { tab = e.key === 'Tab' || e.key.startsWith('Arrow'); }, true); doc.addEventListener('pointerdown', () => { tab = false; }, true);
  }

  const api = { SOUNDS, render, wav, player, pointer }; if (typeof module === 'object' && module.exports) module.exports = api; else root.CraveSounds = api;
})(typeof window === 'object' ? window : globalThis);
