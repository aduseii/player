// Pictures for the timeline: small stills of any moment, made by the bundled ffmpeg.
// The page keeps saying which moments it wants now; anything it no longer wants is dropped. Each still comes from the nearest
// earlier full frame, which is quick. A moment marked "exact" is then decoded up to the very frame.
"use strict";
const { spawn } = require("child_process"), os = require("os");
const WIDTH = 384, AT_ONCE = 2;

function create({ ffmpeg, send }){
  let src = null, list = [], busy = new Set(), fails = 0;
  const same = (a, b) => a.t === b.t && !!a.exact === !!b.exact;
  function args({ t, exact }){
    const { input, hdr } = src;
    const vf = [`scale=${WIDTH}:-2:flags=bilinear`, ...(hdr ? ["zscale=t=linear:npl=100", "format=gbrpf32le", "zscale=p=bt709", "tonemap=tonemap=hable:desat=0", "zscale=t=bt709:m=bt709:r=pc"] : []), "format=yuvj420p"].join(",");
    return ["-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2", "-probesize", "1000000", "-analyzeduration", "100000", ...(/^https?:/i.test(input) ? ["-rw_timeout", "12000000"] : []),
      ...(exact ? [] : ["-skip_frame", "nokey", "-noaccurate_seek"]), "-ss", t.toFixed(3), "-i", input, "-map", "0:v:0", "-frames:v", "1", "-vf", vf, "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"];
  }
  function start(job){
    const p = job.p = spawn(ffmpeg(), args(job), { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }), out = [], from = src;
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    job.at = Date.now(); busy.add(job);
    const timer = setTimeout(() => p.kill(), 12000);
    p.stdout.on("data", d => out.push(d));
    const done = code => {
      if (!busy.delete(job)) return; clearTimeout(timer);
      if (from !== src) return;
      const jpg = Buffer.concat(out), ok = code === 0 && jpg.length > 100;
      if (ok) { fails = 0; send({ id: src.id, t: job.t, exact: !!job.exact, jpg }); }
      else if (!job.dropped && !job.exact && ++fails >= 6) { list = []; send({ id: src.id, off: true }); }   // this film can't be read this way
      next();
    };
    p.on("error", () => done(1)); p.on("close", done);
  }
  function next(){
    while (src && busy.size < AT_ONCE) {
      const i = list.findIndex(j => ![...busy].some(b => same(b, j)) && !(j.exact && busy.size)); if (i < 0) return;
      start(list.splice(i, 1)[0]);
    }
  }
  const drop = j => { j.dropped = true; j.p.kill(); };
  return {
    // o: { id, input, hdr }; wants: [{ t, exact, spare }], most wanted first
    want(o, wants){
      if (!src || src.id !== o.id || src.input !== o.input || src.hdr !== o.hdr) { this.stop(); src = o; fails = 0; }
      list = wants.filter(w => Number.isFinite(w.t) && w.t >= 0).slice(0, 12);
      for (const b of busy) if (!list.some(w => same(w, b)) && (b.exact || b.spare || Date.now() - b.at > 900)) drop(b);
      next();
    },
    stop(){ src = null; list = []; for (const b of busy) drop(b); }
  };
}
module.exports = { create };
