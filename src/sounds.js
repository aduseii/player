// The sounds of moving through Crave: one for each step, OK, Back and the end of a row. They are worked out here rather than kept as
// files. The Fire TV and web players use copies of this file (player/engine.sh in crave-live-tv), so every device sounds the same.
(function (root) {
  // One voice: { f: start pitch, to: end pitch, bend: seconds to get there, d: seconds until it has faded to a third, a: seconds to come in, v: loudness, at: when it starts }. n: noise instead of a tone, softened below that pitch.
  const STYLE = 'tap'; // the one in use
  const STYLES = {
    tap: { name: 'Soft tap',
      move: [{ f: 640, to: 400, bend: 0.018, d: 0.015, v: 1 }, { f: 1500, d: 0.005, v: 0.22 }, { n: 2600, d: 0.0018, v: 0.5 }],
      ok: [{ f: 560, to: 420, bend: 0.02, d: 0.018, v: 0.85 }, { n: 2600, d: 0.002, v: 0.45 }, { f: 840, to: 790, bend: 0.03, d: 0.045, v: 1, at: 0.06 }, { f: 1680, d: 0.016, v: 0.14, at: 0.06 }],
      back: [{ f: 620, to: 520, bend: 0.02, d: 0.016, v: 0.8 }, { n: 2200, d: 0.002, v: 0.35 }, { f: 430, to: 330, bend: 0.03, d: 0.03, v: 1, at: 0.055 }] },
    glass: { name: 'Glass',
      move: [{ f: 1568, d: 0.034, v: 1, a: 0.0015 }, { f: 4321, d: 0.01, v: 0.22 }, { f: 784, d: 0.02, v: 0.25 }],
      ok: [{ f: 1318.5, d: 0.07, v: 0.8, a: 0.0015 }, { f: 3634, d: 0.014, v: 0.16 }, { f: 1975.5, d: 0.12, v: 1, at: 0.075, a: 0.0015 }, { f: 5445, d: 0.02, v: 0.14, at: 0.075 }],
      back: [{ f: 1568, d: 0.045, v: 0.8, a: 0.0015 }, { f: 1174.7, d: 0.08, v: 1, at: 0.07, a: 0.0015 }, { f: 3237, d: 0.012, v: 0.14, at: 0.07 }] },
    click: { name: 'Dial click',
      move: [{ n: 6500, d: 0.0011, v: 1.3 }, { f: 2150, d: 0.0032, v: 0.7 }, { f: 940, d: 0.0055, v: 0.75 }],
      ok: [{ n: 5000, d: 0.0014, v: 1.3 }, { f: 1500, d: 0.004, v: 0.7 }, { f: 520, d: 0.011, v: 1 }, { n: 6500, d: 0.001, v: 0.8, at: 0.075 }, { f: 2300, d: 0.0035, v: 0.6, at: 0.075 }, { f: 1050, d: 0.006, v: 0.6, at: 0.075 }],
      back: [{ n: 4000, d: 0.0014, v: 1.1 }, { f: 1250, d: 0.004, v: 0.7 }, { f: 430, d: 0.013, v: 1 }] },
    bubble: { name: 'Bubble',
      move: [{ f: 420, to: 880, bend: 0.05, d: 0.02, a: 0.006, v: 1 }],
      ok: [{ f: 400, to: 780, bend: 0.045, d: 0.02, a: 0.006, v: 0.8 }, { f: 620, to: 1320, bend: 0.06, d: 0.036, a: 0.006, v: 1, at: 0.075 }],
      back: [{ f: 900, to: 380, bend: 0.07, d: 0.032, a: 0.005, v: 1 }] },
  };
  // The end of a row or list: the same soft, low knock in every style.
  const END = [{ f: 190, to: 120, bend: 0.03, d: 0.02, a: 0.002, v: 1 }];
  const LOUD = { move: 0.3, ok: 0.42, back: 0.34, end: 0.34 };

  // The samples of one sound, -1 to 1. what: move, ok, back or end.
  function render(style, what, rate = 48000) {
    const voices = what === 'end' ? END : STYLES[style][what], long = Math.max(...voices.map((x) => (x.at || 0) + (x.a || 0.0006) + x.d * 6.5)), out = new Float32Array(Math.ceil(long * rate));
    let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
    for (const x of voices) {
      const from = Math.round((x.at || 0) * rate), a = x.a || 0.0006, k = x.n ? 1 - Math.exp(-2 * Math.PI * x.n / rate) : 0; let turn = 0, low = 0;
      for (let i = from; i < out.length; i += 1) {
        const t = (i - from) / rate, f = x.to ? x.to + (x.f - x.to) * Math.exp(-t * 3 / x.bend) : x.f; let s;
        if (x.n) { low += k * (noise() - low); s = low; } else { s = Math.sin(turn); turn += 2 * Math.PI * f / rate; }
        out[i] += s * x.v * (t < a ? 0.5 - 0.5 * Math.cos(Math.PI * t / a) : Math.exp(-(t - a) / x.d));
      }
    }
    const fade = Math.min(out.length, Math.round(0.004 * rate)); for (let i = 0; i < fade; i += 1) out[out.length - 1 - i] *= i / fade;
    let top = 0; for (const s of out) top = Math.max(top, Math.abs(s)); const g = LOUD[what] * (what === 'end' ? 1 : LEVEL[style] || 1) / top; for (let i = 0; i < out.length; i += 1) out[i] *= g;
    return out;
  }
  const LEVEL = { tap: 1, glass: 0.5, click: 1, bubble: 0.8 };

  // A sound as a small audio file in base64, for the Fire TV app, which plays it itself: a web page there is not allowed to until it is touched.
  function wav(style, what, rate = 48000) {
    const s = render(style, what, rate), v = new DataView(new ArrayBuffer(44 + s.length * 2)), word = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    word(0, 'RIFF'); v.setUint32(4, 36 + s.length * 2, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, s.length * 2, true);
    for (let i = 0; i < s.length; i += 1) v.setInt16(44 + i * 2, Math.round(s[i] * 32767), true);
    let t = ''; for (const b of new Uint8Array(v.buffer)) t += String.fromCharCode(b); return btoa(t);
  }

  // on(): whether the person wants sounds. native: the Fire TV app, if it can play them.
  function player({ style = STYLE, on = () => true, native = null } = {}) {
    let ctx = null, rest = 0, last = 0, was = ''; const made = {};
    if (native) native.sounds(JSON.stringify(Object.fromEntries(['move', 'ok', 'back', 'end'].map((w) => [w, wav(style, w)]))));
    const start = (what, rate) => { if (!made[what]) { const s = render(style, what, ctx.sampleRate); made[what] = ctx.createBuffer(1, s.length, ctx.sampleRate); made[what].getChannelData(0).set(s); } const n = ctx.createBufferSource(); n.buffer = made[what]; n.playbackRate.value = rate; n.connect(ctx.destination); n.start(); };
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

  const api = { STYLES, render, wav, player, pointer }; if (typeof module === 'object' && module.exports) module.exports = api; else root.CraveSounds = api;
})(typeof window === 'object' ? window : globalThis);
