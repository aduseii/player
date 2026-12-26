// Saves pretend films from pretend slow, dropping and refusing servers and compares every byte.
// Run: node scripts/test-downloads.js
const assert = require("node:assert/strict"), crypto = require("node:crypto"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), test = require("node:test");
const D = require("../downloads"), MB = 1 << 20, wait = ms => new Promise(r => setTimeout(r, ms));
const block = Buffer.alloc(MB, 0).map((_, i) => (i * 31 + (i >>> 12) * 7) & 255);
const piece = (a, n) => { const b = Buffer.allocUnsafe(n); for (let i = 0; i < n;) { const o = (a + i) % MB, k = Math.min(n - i, MB - o); block.copy(b, i, o, o + k); i += k; } for (let m = Math.ceil(a / MB); m * MB < a + n; m++) b[m * MB - a] = m & 255; return b; };
const whole = n => crypto.createHash("sha1").update(piece(0, n)).digest("hex"), sum = f => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
async function server({ size, rate = 200, act = () => null, type = "video/x-matroska", ranges = true }){
  const st = { open: 0, most: 0, total: 0, sent: 0, paths: [] }, s = http.createServer((q, r) => {
    const m = ranges && /bytes=(\d+)-(\d+)/.exec(q.headers.range || ""), a = m ? +m[1] : 0, b = m ? Math.min(size - 1, +m[2]) : size - 1; st.paths.push(q.url); const how = act(++st.total, q, st, a) || {};
    if (how.status) { r.writeHead(how.status); return r.end(); } st.open++; st.most = Math.max(st.most, st.open); r.on("close", () => { st.open--; });
    r.writeHead(m ? 206 : 200, { "Content-Type": type, "Content-Length": b - a + 1, ...(m ? { "Content-Range": `bytes ${a}-${b}/${size}` } : {}) }); let p = a;
    const go = () => { if (r.destroyed) return; if (how.cut && p - a >= how.cut) return r.destroy(); const n = Math.min(b + 1 - p, 256 * 1024); if (n > 0) { r.write(piece(p, n)); p += n; st.sent += n; } if (p > b) return r.end(); setTimeout(go, 250 / rate); }; go();
  }); await new Promise(ok => s.listen(0, "127.0.0.1", ok)); return { st, url: `http://127.0.0.1:${s.address().port}/film.mkv?key=SECRET`, close: () => { s.closeAllConnections(); s.close(); } };
}
function setup(o = {}){
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), "crave-dl-")), out = path.join(dir, "My films"), log = [];
  const make = () => D.create({ file: path.join(dir, "d.dat"), seal: s => Buffer.from(s), unseal: b => b.toString(), pictures: path.join(dir, "pics"), agent: "x", relink: async () => null, trash: async f => { log.push(f); fs.rmSync(f); }, ...o });
  return { dir, out, log, make, dl: make() };
}
const film = (x = {}) => ({ title: { type: "movie", id: "tt1", video: "tt1", name: "Film: One?", year: "2024", ...x }, want: { res: 1080, file: "Film.1080p.mkv" }, exact: true });
const until = async (f, ms = 20000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("took too long"); await wait(25); } };
const state = (dl, s) => until(() => dl.list()[0] && dl.list()[0].state === s).catch(e => { throw new Error(`${e.message}: wanted ${s}, got ${JSON.stringify(dl.list()[0])}`); });

test("saves a film whole, under a name Windows accepts", async () => {
  const s = await server({ size: 50 * MB + 123 }), t = setup(); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done"); const d = t.dl.list()[0];
  assert.equal(path.relative(t.out, d.path), "Film One (2024).mkv"); assert.equal(sum(d.path), whole(50 * MB + 123)); assert.ok(!fs.existsSync(d.path + ".part")); assert.ok(s.st.most > 1 && s.st.most <= 5);
  assert.ok(!fs.readFileSync(path.join(t.dir, "d.dat"), "utf8").includes("SECRET"), "the link is not written down"); s.close(); t.dl.close();
});
test("episodes go under their show and season, and nothing is written over", async () => {
  assert.deepEqual(D.placeOf({ type: "series", name: "A/B Show", season: 2, episode: 3, label: "Who?" }, "x.MP4"), ["A B Show", "Season 2", "A B Show S02E03 Who.mp4"]);
  assert.deepEqual(D.placeOf({ type: "movie", name: "CON" }, "evil.exe", "http://x/y.bat"), ["CON_.mkv"]); assert.deepEqual(D.placeOf({ type: "movie", name: "..\\..\\x" }, ""), ["....x.mkv".replace("....x", ".. .. x")]);
  const s = await server({ size: 3 * MB }), t = setup(); fs.mkdirSync(t.out); fs.writeFileSync(path.join(t.out, "Film One (2024).mkv"), "mine"); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done");
  assert.ok(t.dl.list()[0].path.endsWith("(2).mkv")); assert.equal(fs.readFileSync(path.join(t.out, "Film One (2024).mkv"), "utf8"), "mine"); s.close(); t.dl.close();
});
test("connections that drop are continued", async () => {
  const s = await server({ size: 40 * MB, act: k => (k > 1 && k % 2 ? { cut: 3 * MB } : null) }), t = setup(); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done"); assert.equal(sum(t.dl.list()[0].path), whole(40 * MB)); assert.ok(s.st.sent < 60 * MB, String(s.st.sent / MB)); s.close(); t.dl.close();
});
test("pause keeps what is there, and closing Crave too: the link is looked up again", async () => {
  const s = await server({ size: 60 * MB, rate: 8 }); let asked = 0; const t = setup({ relink: async q => { asked++; assert.equal(q.strict, true); return { url: s.url }; } });
  t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await until(() => t.dl.list()[0].got > 12 * MB); t.dl.pause(t.dl.list()[0].id); await wait(300); const a = t.dl.list()[0].got; await wait(400); assert.equal(t.dl.list()[0].got, a); assert.equal(s.st.open, 0);
  t.dl.resume(t.dl.list()[0].id); await until(() => t.dl.list()[0].got > a + 8 * MB); t.dl.close(); await wait(300); const again = t.make(); assert.ok(again.list()[0].got >= a + 8 * MB); again.start(); await state(again, "done"); assert.equal(asked, 1); assert.equal(sum(again.list()[0].path), whole(60 * MB)); assert.ok(s.st.sent < 75 * MB, String(s.st.sent / MB)); s.close(); again.close();
});
test("a link that ran out is replaced", async () => {
  let old = true; const s = await server({ size: 40 * MB, rate: 20, act: (k, q) => (q.url.includes("SECRET") && k > 4 ? { status: 403 } : null) }), t = setup({ relink: async () => ({ url: s.url.replace("SECRET", "NEW") }) });
  t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done"); assert.equal(sum(t.dl.list()[0].path), whole(40 * MB)); assert.ok(old); s.close(); t.dl.close();
});
test("a server that allows two connections", async () => {
  const s = await server({ size: 40 * MB, rate: 30, act: (k, q, st) => (st.open >= 2 ? { status: 429 } : null) }), t = setup(); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done"); assert.equal(sum(t.dl.list()[0].path), whole(40 * MB)); assert.ok(s.st.total < 30); s.close(); t.dl.close();
});
test("a server that can't send parts", async () => { const s = await server({ size: 20 * MB, ranges: false }), t = setup(); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await state(t.dl, "done"); assert.equal(sum(t.dl.list()[0].path), whole(20 * MB)); s.close(); t.dl.close(); });
test("gives way to what is being watched", async () => {
  let p = ""; const s = await server({ size: 60 * MB, rate: 8 }), t = setup({ pace: () => p }); t.dl.add([{ ...film(), row: { url: s.url } }], t.out); await until(() => t.dl.list()[0].got > 4 * MB); p = "hold"; await wait(1200); const a = t.dl.list()[0].got; assert.equal(s.st.open, 0); await wait(600); assert.equal(t.dl.list()[0].got, a); assert.equal(t.dl.list()[0].held, "hold");
  p = "slow"; await wait(2500); assert.equal(s.st.open, 1); p = ""; await state(t.dl, "done"); assert.equal(sum(t.dl.list()[0].path), whole(60 * MB)); s.close(); t.dl.close();
});
test("says why it can't: a page, a notice instead of the film, a version that is gone", async () => {
  const s = await server({ size: 5 * MB, type: "text/html" }), a = setup(); a.dl.add([{ ...film(), row: { url: s.url } }], a.out); await state(a.dl, "failed"); assert.match(a.dl.list()[0].why, /a page, not a video/); s.close(); a.dl.close();
  const n = await server({ size: 5 * MB }), b = setup(); b.dl.add([{ ...film(), want: { res: 1080, file: "x.mkv", size: 6000 * MB }, row: { url: n.url } }], b.out); await state(b.dl, "failed"); assert.match(b.dl.list()[0].why, /isn't ready/); n.close(); b.dl.close();
  const c = setup(); c.dl.add([film()], c.out); await state(c.dl, "failed"); assert.match(c.dl.list()[0].why, /isn't offered any more/); assert.ok(!fs.readdirSync(c.out).length); c.dl.close();
});
test("one at a time, in order, and one can go first", async () => {
  const s = await server({ size: 24 * MB, rate: 8 }), t = setup(), ep = n => ({ title: { type: "series", id: "tt2", video: `tt2:1:${n}`, name: "Show", season: 1, episode: n }, want: {}, row: { url: s.url } }); assert.equal(t.dl.add([ep(1), ep(2), ep(3), ep(1)], t.out), 3);
  assert.deepEqual(t.dl.list().map(d => d.state), ["active", "waiting", "waiting"]); t.dl.first(t.dl.list()[2].id); await wait(200); assert.deepEqual(t.dl.list().map(d => [d.title.episode, d.state]), [[3, "active"], [1, "waiting"], [2, "waiting"]]);
  await until(() => t.dl.list().every(d => d.state === "done")); assert.ok(fs.existsSync(path.join(t.out, "Show", "Season 1", "Show S01E02.mkv")));
  const [x, y] = t.dl.list(); await t.dl.remove(x.id, false); assert.ok(fs.existsSync(x.path)); await t.dl.remove(y.id, true); assert.deepEqual(t.log, [y.path]); assert.equal(t.dl.list().length, 1); s.close(); t.dl.close();
});
test("removing one that is busy clears its file away", async () => { const s = await server({ size: 60 * MB, rate: 8 }), t = setup(), e = film({ type: "series", season: 1, episode: 1 }); t.dl.add([{ ...e, row: { url: s.url } }], t.out); await until(() => t.dl.list()[0].got > 2 * MB); await t.dl.remove(t.dl.list()[0].id); assert.equal(t.dl.list().length, 0); assert.deepEqual(fs.readdirSync(t.out), []); s.close(); t.dl.close(); });
test("the other episodes take the same release, else the same quality", () => {
  const r = (file, res, size, o = {}) => ({ url: "u/" + file, file, res, size, cached: true, group: "", source: "", binge: "", ...o }), rows = [r("a", 2160, 60), r("b", 1080, 9), r("c", 1080, 3, { group: "FLUX", source: "WEB-DL" }), r("d", 720, 1), r("e", 1080, 2, { cached: false })];
  assert.equal(D.pick(rows, { res: 1080, group: "FLUX", source: "WEB-DL", size: 9 }).file, "c"); assert.equal(D.pick(rows, { res: 1080, size: 8 }).file, "b"); assert.equal(D.pick(rows, { res: 480, size: 1 }).file, "d"); assert.equal(D.pick(rows, { res: 1440 }).file, "b"); assert.equal(D.pick(rows, { file: "zz", res: 1080 }, true), null); assert.equal(D.pick(rows, { file: "c", res: 1080 }, true).file, "c");
});
