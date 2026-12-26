// Skip intro in the real app, against pretend add-ons. ch.mkv: a ten minute clip with a part named Intro from 0:12 to 0:42.
// Run: xvfb-run -a node scripts/test-intro.js <folder with clip.mp4 and clip.mkv> [folder for pictures]   (needs playwright)
const { _electron } = require("playwright"), http = require("node:http"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const CLIPS = process.argv[2], OUT = process.argv[3] || "/tmp/intro", M = "http://127.0.0.1:7210"; fs.mkdirSync(OUT, { recursive: true });
let bad = 0; const check = (n, ok, info) => { console.log(ok ? "PASS" : "FAIL", n, ok ? "" : JSON.stringify(info)); if (!ok) bad += 1; };
const asked = []; let answer = [[20, 50, 600]]; http.createServer((q, r) => { asked.push(q.url); r.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }); r.end(JSON.stringify({ l: answer })); }).listen(7302, "127.0.0.1");
(async () => {
  await require("./mock-addons").start(7210, CLIPS);
  const app = await _electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, ".."), "--no-sandbox", `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), "crave-"))}`, "--autoplay-policy=no-user-gesture-required"], env: { ...process.env, CRAVE_CINEMETA: `${M}/cine`, CRAVE_WEB: `${M}/watch`, CRAVE_RD: `${M}/rd`, CRAVE_TB: `${M}/tb`, CRAVE_LIBRARY: `${M}/art/library.json` } });
  const pg = await app.firstWindow(), errs = []; pg.on("pageerror", e => errs.push(e.stack)); await pg.setViewportSize({ width: 1280, height: 760 }).catch(() => {}); await pg.reload(); await pg.waitForFunction(() => window.CraveIntro && window.CraveTitles);
  await pg.evaluate(() => { window.CRAVE_INTROS = "http://127.0.0.1:7302"; });
  const until = async (f, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await f().catch(() => false)) return true; await pg.waitForTimeout(100); } return false; };
  const play = (id, file) => pg.evaluate(([v, u]) => window.CraveTitles.play({ id: "title:" + v, url: u, name: "Harbour Lights S01E01", title: { type: "series", id: "tt2000000", name: "Harbour Lights", video: v, season: 1, episode: 1 } }), [id, `${M}/clips/a/${file}`]);
  const V = (f, a) => pg.evaluate(`(${f})(document.querySelector("#stage video"), ${JSON.stringify(a)})`), time = () => V(v => v.currentTime), to = t => V((v, x) => { v.currentTime = x; }, t), btn = pg.locator(".introbtn"), at = () => pg.evaluate(() => window.CraveIntro.at);
  await play("tt2000000:1:1", "clip.mp4"); check("plays", await until(async () => (await time()) > .3), await pg.locator("body").innerText().then(x => x.slice(0, 200))); check("asked for this episode", asked[0] === "/find?id=tt2000000&s=1&e=1", asked);
  await to(24); check("the button shows", await until(() => btn.isVisible()), await at());
  for (const s of ["a", "b", "c"]) { await pg.evaluate(x => { document.documentElement.dataset.intro = x; }, s); await to(34); await pg.evaluate(() => { document.querySelector(".banners").replaceChildren(); }); await pg.waitForTimeout(900); await pg.screenshot({ path: `${OUT}/pc-${s}.png` }); }
  await btn.click(); check("a click lands at the end", await until(async () => { const t = await time(); return t >= 50 && t < 53; }), await time()); await pg.waitForTimeout(500); check("and it is gone", !(await btn.isVisible())); check("plays on", !(await V(v => v.paused)));
  await to(30); await until(() => btn.isVisible()); await pg.keyboard.press("i"); check("I skips too", await until(async () => (await time()) >= 50), await time());
  await pg.locator("#setSkipIntro").evaluate(e => { e.checked = false; e.onchange(); }); await to(30); await pg.waitForTimeout(700); check("off in Settings: no button", !(await btn.isVisible())); await pg.locator("#setSkipIntro").evaluate(e => { e.checked = true; e.onchange(); });
  answer = [[20, 50, 2000]]; await play("tt2000000:1:2", "clip.mp4"); await until(async () => asked.length > 1); await until(async () => (await time()) > .3 && (await time()) < 15); await to(30); await pg.waitForTimeout(900); check("times of another cut: no button", !(await btn.isVisible()), await at());
  await play("tt2000000:1:3", "clip.mkv"); await until(async () => asked.length > 2); check("the file's own part named Intro wins", await until(async () => { const x = await at(); return x && x.from === "file" && x.a === 12 && x.b === 42; }), await at());
  await pg.evaluate(u => window.CraveTitles.play({ id: "title:tt1000001", url: u, name: "A film", title: { type: "movie", id: "tt1000001", name: "A film", video: "tt1000001" } }), `${M}/clips/a/clip.mp4`); await pg.waitForTimeout(1500); await to(30); await pg.waitForTimeout(600); check("never on a film", !(await btn.isVisible()) && asked.length === 3, asked);
  check("no page errors", !errs.length, errs); await app.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
