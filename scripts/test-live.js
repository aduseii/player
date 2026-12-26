// Checks livetv.js with a pretend provider and a real FFmpeg. Run: node scripts/test-live.js [path to ffmpeg]
// The release build runs it on Windows with the FFmpeg that ships in Crave, before anything is published.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { spawnSync } = require("node:child_process");
const FF = process.argv[2] || "ffmpeg", dir = fs.mkdtempSync(path.join(os.tmpdir(), "crave-live-test-")), clips = path.join(dir, "clips");
const { create } = require("../livetv");
const ff = args => spawnSync(FF, ["-hide_banner", "-nostdin", ...args], { encoding: "utf8", maxBuffer: 1e8 });
const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0; const check = (n, ok, info) => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : "  " + JSON.stringify(info))); if (!ok) failed += 1; };

const SECS = 40, size = "640x360";
const make = (name, v, a) => {
  const f = path.join(dir, name + ".ts");
  const r = ff(["-loglevel", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=${size}:r=30:d=${SECS}`, "-f", "lavfi", "-i", `sine=440:r=48000:d=${SECS}`, "-f", "lavfi", "-i", `sine=880:r=48000:d=${SECS}`, ...v, ...a, "-f", "mpegts", f]);
  if (r.status !== 0) throw new Error(name + ": " + r.stderr); return fs.readFileSync(f);
};
const one = ["-map", "0:v", "-map", "1:a"], two = [...one, "-map", "2:a", "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=spa"];
const CH = {
  h264: make("h264", [...one, "-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-pix_fmt", "yuv420p"], ["-c:a", "aac"]),
  two: make("two", [...two, "-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-pix_fmt", "yuv420p"], ["-c:a", "ac3"]),
  hevc: make("hevc", [...one, "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:keyint=60", "-pix_fmt", "yuv420p"], ["-c:a", "aac"]),
  mpeg2: make("mpeg2", [...one, "-c:v", "mpeg2video", "-b:v", "4M", "-flags", "+ilme+ildct", "-pix_fmt", "yuv420p"], ["-c:a", "mp2"])
};
let open = 0, most = 0, total = 0, cut = null, hush = null; let airFrom = 0;
// Sends a few seconds at once and then keeps the pace of a real channel.
const srv = http.createServer((q, r) => {
  const n = /\/(\w+)\.ts/.exec(q.url); if (q.url === "/list") { r.setHeader("Content-Type", "application/json"); return r.end(JSON.stringify({ ok: "é" })); }
  if (q.url === "/go/h264.ts") { r.writeHead(302, { Location: "/h264.ts" }); return r.end(); }
  if (!n || !CH[n[1]]) { r.writeHead(503); return r.end(); }
  // /air/ is one broadcast that goes on whoever watches: a new connection gets the last 3 seconds and then follows it
  const b = CH[n[1]], rate = b.length / SECS, air = q.url.startsWith("/air/"), now = () => Math.min(b.length, Math.floor(rate * (3 + (Date.now() - airFrom) / 1000) / 188) * 188); if (air && !airFrom) airFrom = Date.now();
  let at = air ? now() : Math.floor(rate * 3 / 188) * 188, quiet = false; open += 1; total += 1; most = Math.max(most, open);
  r.writeHead(200, { "Content-Type": "video/mp2t" }); r.write(b.subarray(air ? Math.max(0, at - Math.floor(rate * 3 / 188) * 188) : 0, at));
  const t = setInterval(() => { if (quiet) return; const e = air ? now() : Math.min(b.length, at + Math.ceil(rate / 10 / 188) * 188); if (at >= b.length) return r.end(); r.write(b.subarray(at, e)); at = e; }, 100);
  cut = () => r.destroy(); hush = () => { quiet = true; }; r.on("close", () => { clearInterval(t); open -= 1; });
});

(async () => {
  console.log(ff(["-version"]).stdout.split("\n")[0]);
  await new Promise(r => srv.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${srv.address().port}`;
  const saved = []; const live = create({ ffmpeg: () => FF, folder: () => clips, onRecorded: r => saved.push(r) });
  const post = (n, b) => live.handle(new Request("http://x/live-api/" + n, { method: "POST", body: JSON.stringify(b || {}) }));
  // Reads the MP4 for a while and returns it with what the page is told about it.
  const watch = async (res, ms) => { const info = JSON.parse(decodeURIComponent(res.headers.get("X-Live"))), rd = res.body.getReader(), parts = [], end = Date.now() + ms; for (;;) { const x = await Promise.race([rd.read(), wait(Math.max(1, end - Date.now())).then(() => null)]); if (!x || x.done) break; parts.push(x.value); } return { info, b: Buffer.concat(parts) }; };
  const inside = (b, name) => { const f = path.join(dir, name + ".mp4"); fs.writeFileSync(f, b); const r = ff(["-v", "info", "-i", f, "-f", "null", "-"]); const t = [...r.stderr.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop(); return { text: r.stderr, len: t ? +t[1] * 3600 + +t[2] * 60 + +t[3] : 0, bad: /error|invalid/i.test(r.stderr) }; };

  let r = await live.handle(new Request("http://x/proxy?u=" + encodeURIComponent(base + "/list"))); check("provider lists come through", (await r.json()).ok === "é");
  r = await live.handle(new Request("http://x/proxy?u=" + encodeURIComponent("file:///etc/passwd"))); check("only web addresses are fetched", r.status === 502, r.status);

  for (const [n, copy, codec] of [["h264", true, "h264"], ["two", true, "h264"], ["hevc", true, "hevc"], ["mpeg2", false, "h264"]]) {
    const t0 = Date.now(); r = await post("play", { urls: [`${base}/${n}.ts`] }); if (!r.ok) { check(n + " plays", false, await r.text()); continue; }
    const took = Date.now() - t0, w = await watch(r, 5000), x = inside(w.b, n);
    check(`${n} plays`, w.info.copy === copy && new RegExp(`Video: ${codec}`).test(x.text) && /Audio: aac/.test(x.text) && x.len > 4 && !x.bad, { info: w.info, len: x.len, tail: x.text.slice(-500) }); console.log(`     answered in ${took} ms, ${x.len}s of video`);
    if (n === "two") {
      check("both languages are offered", w.info.tracks.map(a => a.n).join() === "English,Spanish" && w.info.audio === 0, w.info);
      r = await post("change", { id: w.info.id, audio: 1 }); const w2 = await watch(r, 2500); check("the language can be changed", w2.info.audio === 1 && w2.b.length > 1e4 && total === 2, { i: w2.info, total });
      r = await post("change", { id: w.info.id, audio: 0, force: true }); const w3 = await watch(r, 3000); check("conversion can be forced", !w3.info.copy && /Video: h264/.test(inside(w3.b, "forced").text), w3.info);
    }
  }
  check("never more than one connection", most === 1, most);

  for (const [n, codec] of [["h264", "h264"], ["two", "h264"], ["mpeg2", "h264"], ["hevc", "hevc"]]) {
    r = await post("play", { urls: [`${base}/${n}.ts`] }); const w = watch(r, 9000); await wait(3000);
    const id = JSON.parse(decodeURIComponent(r.headers.get("X-Live"))).id; const a = await (await post("record", { id, name: 'News: "Late" 9/11?', from: "ABC", behind: 1.5 })).json();
    await wait(4000); await post("record-stop"); await w; for (let i = 0; i < 60 && !saved.length; i += 1) await wait(250);
    const s = saved.shift() || {}, x = s.path ? ff(["-i", s.path, "-f", "null", "-"]).stderr : "";
    check(`${n} is recorded as MP4`, a.ok && /\.mp4$/.test(s.path || "") && s.len > 3.5 && s.len < 9 && x.includes("Video: " + codec) && (x.match(/Audio:/g) || []).length >= (n === "two" ? 2 : 1) && s.from === "ABC" && !/Error|Invalid/.test(x), { a, s, x: x.slice(-600) }); console.log(`     ${s.name}, ${s.len}s`);
  }

  r = await post("play", { urls: [`${base}/h264.ts`] }); const id = JSON.parse(decodeURIComponent(r.headers.get("X-Live"))).id, w = watch(r, 9000); await post("record", { id, name: "Drop", from: "NBC", behind: 0 });
  await wait(2500); const before = total; cut(); await wait(3500); check("a dropped connection is dialled again", total === before + 1 && live.state().rec, { total, before });
  r = await post("play", { urls: [`${base}/two.ts`] }); await watch(r, 500); await w; for (let i = 0; i < 40 && !saved.length; i += 1) await wait(250);
  check("changing channel saves the recording", saved.length === 1 && saved[0].len > 3, saved); saved.length = 0;
  // The picture must carry on where it was: every frame once, no jump back, no hole.
  const steady = (b, name) => { const f = path.join(dir, name + ".mp4"); fs.writeFileSync(f, b); const t = ff(["-v", "error", "-i", f, "-map", "0:v", "-f", "framemd5", "-"]).stdout.split("\n").filter(l => l && l[0] !== "#").map(l => l.split(/,\s*/)); const at = t.map(x => +x[2]), gaps = at.slice(1).map((x, i) => x - at[i]), one = gaps.slice().sort((a, b) => a - b)[gaps.length >> 1]; return { frames: t.length, worst: Math.max(...gaps) / one, least: Math.min(...gaps) / one, twice: t.length - new Set(t.map(x => x[5])).size }; };
  airFrom = 0; r = await post("play", { urls: [`${base}/air/h264.ts`] }); { const w = watch(r, 7000); await wait(3000); cut(); const x = steady((await w).b, "seam"); check("a dropped connection leaves no mark on the picture", x.frames > 200 && x.worst < 1.6 && x.least > .4 && !x.twice, x); }
  live.stop(); await wait(300); airFrom = 0; r = await post("play", { urls: [`${base}/air/h264.ts`] }); { const w = watch(r, 13000); await wait(2000); const n = total; hush(); await wait(8500); check("a connection that goes silent is dialled again", total === n + 1, { total, n }); const x = steady((await w).b, "hush"); check("the picture goes on after the silence", x.frames > 300 && !x.twice, x); }
  r = await post("play", { urls: [`${base}/none.ts`, `${base}/go/h264.ts`] }); check("a dead address falls back to the next", r.ok); await watch(r, 500);
  r = await post("play", { urls: [`${base}/none.ts`] }); check("a dead channel says so", r.status === 503, r.status);
  r = await post("play", { urls: [`${base}/h264.ts`] }); const id2 = JSON.parse(decodeURIComponent(r.headers.get("X-Live"))).id; watch(r, 1500); await wait(1000); await post("record", { id: id2, name: "Quit", from: "FOX", behind: 0 }); await wait(2500); await live.shutdown();
  check("closing Crave saves the recording", saved.length === 1 && fs.existsSync(saved[0].path || ""), saved); await wait(500);
  check("nothing is left running", open === 0 && !live.busy() && !fs.readdirSync(clips).some(f => /recording/.test(f)), { open, files: fs.readdirSync(clips) });
  srv.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(failed ? `${failed} FAILED` : "live TV: all good"); process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
