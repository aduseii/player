// Pretend add-ons, catalogue, debrid service and web setup, for scripts/test-addons.js and for trying the screens offline:
//   node scripts/mock-addons.js [folder with clip.mp4 and clip.mkv]
// then start Crave with CRAVE_CINEMETA=http://127.0.0.1:7200/cine CRAVE_WEB=http://127.0.0.1:7200/watch CRAVE_RD=http://127.0.0.1:7200/rd CRAVE_TB=http://127.0.0.1:7200/tb
// and add http://127.0.0.1:7200/aio/secret-token/manifest.json and http://127.0.0.1:7200/two/manifest.json
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const NAMES = ["Harbour Lights", "The Paper Moon Club", "Second Kitchen", "Nine Letters Down", "Low Season", "Borrowed Weather", "The Quiet Floor", "Salt & Signal", "Winter Postcard", "Small Hours", "Kites Over Denton", "The Understudy", "Left at Lisbon", "Open Mic", "Glass Orchard", "Room for Two"];
const GENRES = ["Comedy", "Drama", "Mystery"];

function start(port = 7200, clips = ""){
  const B = `http://127.0.0.1:${port}`, seen = [];
  const art = (i, w, h) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${i * 47 % 360} 55% 42%)"/><stop offset="1" stop-color="hsl(${(i * 47 + 70) % 360} 60% 16%)"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * .7}" cy="${h * .32}" r="${h * .16}" fill="#fff" opacity=".18"/><path d="M0 ${h * .8} Q${w * .3} ${h * .6} ${w * .55} ${h * .78} T${w} ${h * .7} V${h} H0z" fill="#000" opacity=".3"/>${w < h ? `<text x="${w * .08}" y="${h * .9}" fill="#fff" font-family="sans-serif" font-weight="700" font-size="${w * .095}">${NAMES[i % 16].replace("&", "&amp;")}</text>` : ""}</svg>`;
  const film = (type, i) => ({ id: `tt${type === "movie" ? 1 : 2}${String(i).padStart(6, "0")}`, type, name: NAMES[i % 16] + (i >= 16 ? ` ${Math.floor(i / 16) + 1}` : ""), releaseInfo: type === "movie" ? String(2010 + i % 15) : `${2015 + i % 8}-`, poster: `${B}/art/${i}.svg`, imdbRating: (6 + i % 30 / 10).toFixed(1) });
  const v = (name, description, file, size, more) => ({ name, description, url: `${B}/clips/${file}`, behaviorHints: { ...(size ? { videoSize: size } : {}), ...more } });
  const G = 1024 ** 3;
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, B), p = decodeURIComponent(u.pathname); seen.push(p); let m;
    const out = (x, s = 200, h = {}) => { r.writeHead(s, { "Content-Type": "application/json", ...h }); r.end(JSON.stringify(x)); };
    if ((m = /^\/(art|wide)\/(\d+)\.svg$/.exec(p))) { r.writeHead(200, { "Content-Type": "image/svg+xml", "Access-Control-Allow-Origin": "*" }); return r.end(m[1] === "art" ? art(+m[2], 300, 450) : art(+m[2], 1280, 720)); }
    if (p === "/art/library.json") return out({ v: 1, t: {}, w: ["tt2000002"] });
    if (p === "/cine/manifest.json") return out({ id: "com.linvo.cinemeta", name: "Cinemeta", version: "3.0.14", types: ["movie", "series"], resources: ["catalog", "meta"], idPrefixes: ["tt"], catalogs: ["movie", "series"].flatMap(type => [
      { type, id: "top", name: "Popular", extra: [{ name: "genre", options: GENRES }, { name: "search" }, { name: "skip" }] }, { type, id: "year", name: "New", extra: [{ name: "genre", options: ["2026", "2025"], isRequired: true }, { name: "skip" }] }, { type, id: "calendar", name: "Hidden", extra: [{ name: "calendarVideosIds", isRequired: true }] }]) });
    if ((m = /^\/cine\/catalog\/(movie|series)\/(\w+)(?:\/(.*))?\.json$/.exec(p))) {
      const x = new URLSearchParams(m[3] || ""), s = (x.get("search") || "").toLowerCase(), from = +x.get("skip") || 0, all = Array.from({ length: 48 }, (_, i) => film(m[1], i));
      return out({ metas: s ? all.filter(f => f.name.toLowerCase().includes(s)).slice(0, 8) : from >= 48 ? [] : all.slice(from, from + 24).sort((a, b) => (x.get("genre") ? b.name.localeCompare(a.name) : 0)) });
    }
    if ((m = /^\/cine\/meta\/(movie|series)\/tt\d(\d+)\.json$/.exec(p))) { const i = +m[2], f = film(m[1], i);
      return out({ meta: { ...f, background: `${B}/wide/${i}.svg`, runtime: m[1] === "movie" ? "102 min" : "24 min", genres: [GENRES[i % 3], "Romance"], description: "Two rival bakers inherit one kitchen above a laundrette and have a single winter to make it pay, with neither of them willing to learn the other's recipes.", cast: ["Ada Marsh", "Theo Lind", "Priya Cole"], director: ["June Okafor"],
        videos: m[1] === "series" ? [0, 1, 2].flatMap(s => Array.from({ length: s ? 6 : 1 }, (_, e) => ({ id: `${f.id}:${s}:${e + 1}`, season: s, episode: e + 1, name: ["Opening Night", "The Lease", "Burnt Sugar", "A Loan", "Cold Ovens", "Last Orders"][e], thumbnail: `${B}/wide/${s * 6 + e}.svg`, released: s === 2 && e === 5 ? "2099-01-01T00:00:00Z" : "2025-03-01T00:00:00Z", overview: "The landlord comes round early and the good mixer goes missing." }))) : [] } }); }
    if (p === "/aio/secret-token/manifest.json") return out({ id: "com.aiostreams.test", name: "AIOStreams", version: "2.0.0", description: "Combines your add-ons", types: ["movie", "series"], resources: [{ name: "stream", types: ["movie", "series"], idPrefixes: ["tt"] }], catalogs: [] });
    if (p === "/two/manifest.json") return out({ id: "org.two", name: "Second Source", version: "1.1.0", types: ["movie", "series"], resources: ["stream"], idPrefixes: ["tt"], catalogs: [{ type: "movie", id: "staff", name: "Staff picks", extraSupported: ["search"] }] });
    if (p === "/setup/manifest.json") return out({ id: "org.setup", name: "Needs Setup", types: ["movie"], resources: ["stream"], behaviorHints: { configurationRequired: true } });
    if ((m = /^\/two\/catalog\/movie\/staff(?:\/.*)?\.json$/.exec(p))) return out({ metas: [3, 9, 12, 5, 1].map(i => film("movie", i)) });
    if ((m = /^\/(aio\/secret-token|two)\/stream\/(movie|series)\/tt(\d)(\d+)(?::(\d+):(\d+))?\.json$/.exec(p))) {
      const t = NAMES[+m[4] % 16].replace(/ & | /g, "."), tag = m[5] ? `S${m[5].padStart(2, "0")}E${m[6].padStart(2, "0")}` : "2024", k = m[5] ? 0.12 : 1, f = x => `${t}.${tag}.${x}`;
      if (m[1] === "two") return setTimeout(() => out({ streams: [
        v("[TB+] Second\n1080p", `${f("1080p.WEB-DL.DDP5.1.H.264-FLUX.mkv")}\n💾 ${(6.1 * k).toFixed(2)} GB 👤 41`, "b/clip.mkv?x=2"),
        v("[TB download] Second\n2160p", `${f("2160p.WEB-DL.DV.HDR10+.H.265-NTb.mkv")}\n💾 ${(17 * k).toFixed(2)} GB 👤 12`, "b/clip.mkv?x=3"),
        v("[TB+] Second\n1080p", `${f("1080p.BluRay.x264.FRENCH-LOST.mkv")}\n💾 ${(9 * k).toFixed(2)} GB 👤 3 🇫🇷`, "b/clip.mkv?x=4"),
        v("[TB+] Second\n720p", `${f("HDCAM.x264-NoGrp.mkv")}\n💾 1.4 GB 👤 230`, "b/clip.mkv?x=5"),
        { name: "Second\n1080p", title: "Torrent only", infoHash: "a".repeat(40) } ] }), 900);
      return setTimeout(() => out({ streams: [
        v("⚡ RD 4K", `Remux · HDR · Atmos\n📦 ${(48.2 * k).toFixed(1)} GB\n🌎 English`, "a/clip.mkv?x=1", 48.2 * k * G, { filename: f("2160p.UHD.BluRay.REMUX.HDR10.TrueHD.Atmos.7.1.HEVC-FraMeSToR.mkv"), bingeGroup: "aio|2160p|remux" }),
        v("⚡ RD 1080p", `WEB-DL\n📦 ${(6.1 * k).toFixed(1)} GB\n🌎 English`, "a/clip.mp4?x=2", 6.1 * k * G, { filename: f("1080p.WEB-DL.DDP5.1.H.264-FLUX.mkv"), bingeGroup: "aio|1080p|web" }),
        v("⚡ RD 720p", `HDTV\n📦 ${(1.2 * k).toFixed(1)} GB`, "a/clip.mp4?x=3", 1.2 * k * G, { filename: f("720p.HDTV.x264-SYNCOPY.mkv"), bingeGroup: "aio|720p|hdtv" }),
        v("⚡ RD 1080p", "Broken link", "none.mkv", 5 * k * G, { filename: f("1080p.WEBRip.AAC2.0.x265-GONE.mkv") }),
        { name: "AIOStreams", description: "Your Real-Debrid plan ends in 3 days", externalUrl: "https://example.com" } ] }), 250);
    }
    if (p === "/watch/api/login") { let b = ""; return q.on("data", d => { b += d; }).on("end", () => (JSON.parse(b).code === "test-code" ? out({ ok: true }, 200, { "Set-Cookie": "crave=1.abc; Path=/watch; HttpOnly" }) : out({ error: "no" }, 401))); }
    if (p === "/watch/api/setup") return q.headers.cookie === "crave=1.abc" ? out({ addons: { v: [{ base: `${B}/aio/secret-token`, name: "AIOStreams" }], t: 5 }, "debrid.rd": { v: "KEY12345678", t: 5 } }) : out({}, 401);
    if (/^\/(rd|tb)\//.test(p) && !/^Bearer KEY/.test(q.headers.authorization || "")) return out({}, 401);
    if (p === "/rd/user" || p === "/tb/user/me") return out({ id: 1 });
    if (p === "/rd/torrents") return out([{ id: "AB1", filename: "Second.Kitchen.S01.1080p.WEB-DL", bytes: 5e9, status: "downloaded", added: "2026-12-01T10:00:00Z" }, { id: "AB2", filename: "Not done", status: "downloading" }]);
    if (p === "/rd/torrents/info/AB1") return out({ filename: "Second.Kitchen.S01", files: [{ path: "/Second.Kitchen.S01E02.mkv", bytes: 2e9, selected: 1 }, { path: "/Second.Kitchen.S01E01.mkv", bytes: 2e9, selected: 1 }, { path: "/x.nfo", bytes: 1, selected: 0 }], links: ["https://real-debrid.com/d/2", "https://real-debrid.com/d/1"] });
    if (p === "/rd/unrestrict/link") return out({ id: "L1", download: `${B}/clips/c/clip.mkv` });
    if (p === "/tb/torrents/mylist") { const t = { id: 7, name: "Low.Season.2023.2160p", size: 9e9, created_at: "2026-12-05T10:00:00Z", download_finished: true, files: [{ id: 3, short_name: "Low.Season.2023.2160p.mkv", size: 9e9 }] }; return out({ data: u.searchParams.get("id") ? t : [t] }); }
    if (/^\/tb\/(usenet|webdl)\/mylist$/.test(p)) return out({}, 403);
    if (p === "/tb/torrents/requestdl") return out({ data: `${B}/clips/d/clip.mkv` });
    if ((m = /^\/clips\/.*?(clip\.\w+)$/.exec(p)) && clips && fs.existsSync(path.join(clips, m[1]))) {
      const f = path.join(clips, m[1]), n = fs.statSync(f).size, g = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ""), a = g ? +g[1] : 0, b = Math.min(n - 1, g && g[2] ? +g[2] : n - 1);
      r.writeHead(g ? 206 : 200, { "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes", "Content-Length": b - a + 1, ...(g ? { "Content-Range": `bytes ${a}-${b}/${n}` } : {}) }); return fs.createReadStream(f, { start: a, end: b }).pipe(r);
    }
    r.writeHead(404); r.end();
  });
  return new Promise(ok => server.listen(port, "127.0.0.1", () => ok({ base: B, seen, close: () => { server.close(); server.closeAllConnections(); } })));
}
module.exports = { start };
if (require.main === module) start(7200, process.argv[2] || "").then(s => console.log(s.base));
