// Checks addons.js and streams.js against pretend add-ons: node scripts/test-addons.js
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), test = require("node:test");
const S = require("../streams");

const one = (file, name = "", about = "") => S.parse({ url: "https://x.test/v", name, description: `${about}`, behaviorHints: { filename: file } }, "A", 0);
const combine = (l, p, type = "movie") => S.combine(l, { ...S.DEFAULTS, ...p }, type);

test("reads what a file is from its name", () => {
  const a = one("Some.Show.S02E03.2160p.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H.265-FLUX.mkv", "[RD+] 4K", "💾 7.5 GB 👤 12");
  assert.deepEqual([a.res, a.source, a.hdr, a.codec, a.audio, a.group, a.cached, a.service, a.seeds], [2160, "WEB-DL", ["Dolby Vision", "HDR10+"], "HEVC", ["Atmos", "DD+", "5.1"], "FLUX", true, "Real-Debrid", 12]);
  assert.equal(Math.round(a.size / 1024 ** 3 * 10), 75);
  assert.equal(one("Film.2024.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-X.mkv").source, "Remux");
  assert.equal(one("Film.2024.HDCAM.x264.mkv").cam, true);
  assert.equal(one("Film.2024.1080p.WEB.H264.ts").cam, false, "a .ts file is not a cinema recording");
});
test("words in a title are not mistaken for tags", () => {
  assert.deepEqual(one("The.Italian.Job.2003.1080p.BluRay.x264-A.mkv").langs, []);
  assert.deepEqual(one("The.French.Dispatch.2021.1080p.WEB-DL-A.mkv").langs, []);
  assert.deepEqual(one("Amelie.2001.FRENCH.1080p.BluRay-A.mkv").langs, ["fr"]);
  assert.equal(one("Cam.2018.1080p.WEB-DL-A.mkv").cam, false);
});
test("only links that can be played are kept", () => {
  assert.equal(S.parse({ infoHash: "a".repeat(40), name: "x" }, "A", 0), null);
  assert.equal(S.parse({ url: "file:///c:/x.mkv" }, "A", 0), null);
});
const list = () => [
  ["Film.2024.720p.HDTV.x264-AA.mkv", "⚡ RD", "1.2 GB"], ["Film.2024.2160p.WEB-DL.DV.H.265-BB.mkv", "[TB download]", "17 GB"], ["Film.2024.1080p.WEB-DL.H.264-CC.mkv", "⚡ RD", "6 GB"],
  ["Film.2024.1080p.WEB-DL.H.264-CC.mkv", "[TB+]", "6.05 GB"], ["Film.2024.2160p.REMUX.HDR.HEVC-DD.mkv", "⚡ RD", "48 GB"], ["Film.2024.HDCAM-EE.mkv", "[TB+]", "2 GB"], ["Film.2024.1080p.BluRay.GERMAN-FF.mkv", "[TB+]", "9 GB"]
].map(([f, n, d], i) => S.parse({ url: `https://x.test/${i}`, name: n, description: `${f}\n${d}` }, i % 2 ? "B" : "A", i));
const groups = r => r.rows.map(s => s.group[0]).join("");
test("best first, copies merged, cinema recordings hidden, unready ones last", () => {
  const r = combine(list(), {}); assert.equal(groups(r), "DCAFB"); assert.equal(r.rows[1].spares.length, 1); assert.deepEqual(r.hidden, { "cinema recordings": 1 });
});
test("settings change the list", () => {
  assert.equal(groups(combine(list(), { prefer: 1080 })), "CADFB"); assert.equal(groups(combine(list(), { sort: "small" })), "ACDFB");
  assert.equal(groups(combine(list(), { uncached: "hide", dolby: false })), "DCAF"); assert.equal(groups(combine(list(), { maxMovie: 20, uncached: "show" })), "BCAF");
  assert.equal(groups(combine(list(), { langOnly: true })), "DCAB"); assert.equal(groups(combine(list(), { exclude: "remux, web-dl" })), "AF"); assert.equal(combine(list(), { merge: false }).rows.length, 6);
  assert.equal(groups(combine(list(), { hideRes: [2160], perRes: 1 })), "CA"); assert.equal(groups(combine(list(), { sort: "addon" })), "ACDFB");
});
test("the next episode keeps the same release", () => {
  const rows = combine(list(), {}).rows; assert.equal(S.alike(rows, { group: "CC", res: 1080, source: "WEB-DL" }).group, "CC"); assert.equal(S.alike(rows, { binge: "zz" }), rows[0]); assert.equal(S.alike([], {}), null);
});

test("with pretend add-ons", async t => {
  const mock = await require("./mock-addons").start(7291), B = mock.base; t.after(() => mock.close());
  Object.assign(process.env, { CRAVE_CINEMETA: `${B}/cine`, CRAVE_LIBRARY: `${B}/art/library.json`, CRAVE_WEB: `${B}/watch`, CRAVE_RD: `${B}/rd`, CRAVE_TB: `${B}/tb` });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crave-addons-")), file = path.join(dir, "addons.bin"), parts = []; t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const flip = s => Buffer.from(s).map(b => b ^ 90), make = () => require("../addons").create({ file, seal: flip, unseal: b => Buffer.from(b).map(x => x ^ 90).toString(), onPart: p => parts.push(p) });
  const A = make(), ok = async (...a) => { const r = await A.handle(...a); assert.ok(!r.error, r.error); return r.ok; }, no = async (...a) => (await A.handle(...a)).error;

  let s = await ok("refresh"); assert.equal(s.stale, false);
  assert.deepEqual(s.catalogs.filter(c => c.browse).map(c => `${c.type} ${c.name}`), ["movie Popular", "movie New", "series Popular", "series New"]);
  assert.match(await no("add", "nonsense link"), /valid|answered/); assert.match(await no("add", `${B}/setup/manifest.json`), /set up on its own page/); assert.match(await no("nope"), /Unknown/); assert.match(await no("constructor"), /Unknown/);
  assert.equal(await ok("add", `${B.replace("http", "stremio")}/x`).catch(() => "refused"), "refused");
  assert.equal(await ok("add", `${B}/aio/secret-token/configure`), "AIOStreams"); await ok("add", `${B}/two/manifest.json`); await ok("add", `${B}/two`);
  s = await ok("state"); assert.equal(s.addons.length, 3, "adding the same link twice keeps one"); assert.ok(!JSON.stringify(s).includes("secret-token"), "the page never gets the private link");
  assert.ok(!fs.readFileSync(file).includes("secret-token"), "the file is sealed");

  const key = n => s.catalogs.find(c => c.type === "movie" && c.name === n).key;
  assert.equal((await ok("catalog", key("Popular"), {})).length, 24); assert.equal((await ok("catalog", key("Popular"), { skip: 24 })).length, 24); await ok("catalog", key("New"), {}); assert.ok(mock.seen.includes("/cine/catalog/movie/year/genre=2026.json"));
  assert.equal((await ok("catalog", key("Popular"), { search: "salt & signal" }))[0].name, "Salt & Signal");
  const show = await ok("meta", "series", "tt2000002");  assert.equal(show.titled, true, "the title is written in its picture"); assert.equal(show.videos.length, 13); assert.equal(show.videos[1].id, "tt2000002:1:1");

  const r = await ok("streams", "movie", "tt1000002", 5);
  assert.deepEqual(r.rows.map(x => x.group), ["FraMeSToR", "FLUX", "GONE", "SYNCOPY", "LOST", "NTb"]); assert.equal(r.rows[1].spares[0].from, "Second Source"); assert.equal(r.unusable, 1); assert.equal(r.notes[0].text, "Your Real-Debrid plan ends in 3 days");
  assert.equal(parts.length, 1); assert.equal(parts[0].token, 5); assert.deepEqual(parts[0].waiting, ["Second Source"]);
  await ok("prefs", { prefer: 1080, sort: 7, junk: 1 }); assert.equal((await ok("again")).rows[0].group, "FLUX"); s = await ok("state"); assert.equal(s.prefs.sort, "best"); assert.ok(!("junk" in s.prefs));
  assert.equal((await ok("best", "series", "tt2000002:1:2", { binge: "aio|720p|hdtv" })).pick.res, 720);

  assert.match(await no("debridLink", "rd", "WRONG123456"), /refused/); await ok("debridLink", "rd", "KEY12345678"); await ok("debridLink", "tb", "KEY12345678");
  const c = await ok("cloud"); assert.deepEqual(c.files.map(f => f.from), ["TorBox", "Real-Debrid"]); assert.deepEqual(c.failed, []);
  const eps = await ok("cloudFiles", c.files[1]); assert.deepEqual(eps.map(e => [e.name.slice(-10), e.ref.slice(-1)]), [["S01E01.mkv", "1"], ["S01E02.mkv", "2"]]);
  assert.match(await ok("cloudOpen", c.files[1], eps[0].ref), /clip\.mkv$/); assert.match(await ok("cloudOpen", c.files[0], (await ok("cloudFiles", c.files[0]))[0].ref), /clip\.mkv$/);

  const id = s.addons[1].id; await ok("change", id, "down"); assert.equal((await ok("state")).addons[2].id, id); await ok("change", id, "off"); assert.equal((await ok("streams", "movie", "tt1000002")).sources, 1); await ok("change", id, "remove"); await ok("change", "cinemeta", "remove");
  assert.deepEqual((await make().handle("state")).ok.addons.map(a => a.name), ["Cinemeta", "Second Source"], "the setup survives a restart");
  assert.match(await no("fromWeb", "bad"), /isn't right/); assert.deepEqual(await ok("fromWeb", "test-code"), { names: ["AIOStreams", "Real-Debrid"], failed: [] });
});
