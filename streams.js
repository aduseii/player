// Turns what several add-ons found for one film or episode into one tidy list: reads each result's resolution, source,
// size and so on out of its text, merges copies of the same file, hides what the settings leave out and puts the best first.
// No network and no Electron in here, so scripts/test-addons.js can check it on its own.

const DEFAULTS = {
  sort: "best",            // best | big | small | addon (keep the order the add-ons gave)
  prefer: 2160,            // the resolution to put first
  hideRes: [],             // resolutions never shown, e.g. [480]
  cam: false,              // show recordings made in a cinema
  dolby: true,             // show Dolby Vision files
  uncached: "last",        // files the debrid service still has to fetch: show | last | hide
  lang: "en", langOnly: false,
  maxMovie: 0, maxEpisode: 0, // GB, 0 = no limit
  perRes: 0,               // at most this many per resolution, 0 = all
  exclude: "",             // words, separated by commas
  merge: true
};

const VIDEO = /\.(mkv|mp4|m4v|mov|avi|ts|m2ts|webm|wmv|mpg|mpeg|flv)$/i;
const RES = [[2160, /\b(?:2160[pi]?|4k|uhd)\b/i], [1440, /\b(?:1440p|2k)\b/i], [1080, /\b(?:1080[pi]?|fhd|full ?hd)\b/i], [720, /\b720[pi]?\b/i], [480, /\b(?:576|540|480|360)[pi]?\b/i]];
// best first; the number is used for sorting
const SOURCES = [
  ["Cinema recording", 0, /\b(?:(?:hd|hq)?[ .-]?cam(?:rip)?|(?:hd)?ts(?:rip)?|(?:hd)?tc|telesync|telecine|(?:dvd)?scr|screener|pre-?dvd)\b/i],
  ["Remux", 7, /\b(?:bd|br|uhd|blu-?ray)?[ .-]?remux\b/i],
  ["Blu-ray", 6, /\b(?:blu-?ray|bd-?rip|br-?rip|bdmv|bd(?=[ ._-]))\b/i],
  ["WEB-DL", 5, /\bweb[ .-]?dl\b/i],
  ["WEBRip", 4, /\bweb-?rip\b/i],
  ["WEB", 4, /\bweb\b/i],
  ["HDTV", 3, /\b(?:hdtv|pdtv|hd-?rip|tv-?rip|dsr)\b/i],
  ["DVD", 2, /\bdvd(?:-?rip|[59])?\b/i]
];
const AUDIO = [["Atmos", /\batmos\b/i], ["TrueHD", /\btrue-?hd\b/i], ["DTS-HD", /\bdts[ .-]?(?:hd|x|ma)\b/i], ["DTS", /\bdts\b(?![ .-]?(?:hd|x|ma))/i], ["DD+", /(?:\bddp|\bdd\+|\be-?ac-?3)/i], ["DD", /\b(?:dd(?=[ .]?[257][ .][01])|ac-?3)/i], ["AAC", /\baac/i], ["FLAC", /\bflac\b/i], ["Opus", /\bopus\b/i]];
const LANGS = {
  en: ["🇬🇧🇺🇸🇦🇺🇨🇦", "english|eng"], es: ["🇪🇸🇲🇽", "spanish|castellano|español|latino|esp|spa"], fr: ["🇫🇷", "french|truefrench|vff|vfq|vostfr|fre|fra"], de: ["🇩🇪", "german|deutsch|ger"], it: ["🇮🇹", "italian|ita"],
  pt: ["🇵🇹🇧🇷", "portuguese|dublado|por"], ru: ["🇷🇺", "russian|rus"], pl: ["🇵🇱", "polish|lektor|pldub"], nl: ["🇳🇱", "dutch|flemish"], tr: ["🇹🇷", "turkish|tur"], ar: ["🇸🇦🇦🇪🇪🇬", "arabic|ara"], hi: ["🇮🇳", "hindi|hin"],
  ta: ["", "tamil"], te: ["", "telugu"], ja: ["🇯🇵", "japanese|jpn"], ko: ["🇰🇷", "korean|kor"], zh: ["🇨🇳🇹🇼", "chinese|mandarin|cantonese|chi"], uk: ["🇺🇦", "ukrainian|ukr"], cs: ["🇨🇿", "czech|cze"], hu: ["🇭🇺", "hungarian|hun"], sv: ["🇸🇪", "swedish|swe"], da: ["🇩🇰", "danish|dan"], no: ["🇳🇴", "norwegian|nor"], fi: ["🇫🇮", "finnish"], he: ["🇮🇱", "hebrew|heb"], el: ["🇬🇷", "greek"], ro: ["🇷🇴", "romanian"], th: ["🇹🇭", "thai"], vi: ["🇻🇳", "vietnamese"]
};
const LANG_RE = Object.entries(LANGS).map(([k, [flags, words]]) => [k, flags.match(/../gu) || [], new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, "iu")]);
const SERVICES = { RD: "Real-Debrid", TB: "TorBox", AD: "AllDebrid", PM: "Premiumize", DL: "Debrid-Link", OC: "Offcloud", ED: "EasyDebrid", PKP: "PikPak" };

const lastPart = u => { try { return decodeURIComponent(new URL(u).pathname.split("/").pop() || ""); } catch { return ""; } };
// The words after the title: "The.Italian.Job.2003.1080p…" must not count as an Italian release.
function releaseTags(file){
  const s = file.replace(VIDEO, "").replace(/[._]+/g, " ");
  const at = [/[ ([](?:19|20)\d{2}(?=[ )\]]|$)/, /\bs\d{1,2} ?e\d{1,3}\b/i, /\b\d{1,2}x\d{2}\b/, /\b(?:2160|1080|720|576|480)[pi]\b/i].map(re => s.search(re)).filter(i => i > 0);
  return at.length ? s.slice(Math.min(...at)) : s;
}
function sizeOf(text){
  const m = /(\d+(?:[.,]\d+)?)\s?(TB|GB|MB|GiB|MiB)\b/i.exec(text); if (!m) return 0;
  return Math.round(parseFloat(m[1].replace(",", ".")) * { T: 1024 ** 4, G: 1024 ** 3, M: 1024 ** 2 }[m[2][0].toUpperCase()]);
}
// One result from an add-on. Returns null for results Crave cannot open from a link (torrents without a debrid service, YouTube ids).
function parse(s, from, order){
  if (!s || !/^https?:\/\//i.test(s.url || "")) return null;
  const hint = s.behaviorHints || {}, name = String(s.name || "").trim(), about = String(s.description || s.title || "").trim();
  const lines = about.split("\n").map(l => l.trim()).filter(Boolean), isFile = l => VIDEO.test(l) || (/\b(?:2160|1080|720|480)p\b/i.test(l) && /[. ].*[. ].*[. ]/.test(l) && l.length > 18);
  const inUrl = lastPart(s.url);
  const file = String(hint.filename || (lines.find(isFile) || "").replace(/^[^\p{L}\p{N}[(]+/u, "") || (VIDEO.test(inUrl) ? inUrl : "")).trim();
  const tags = file ? releaseTags(file) : "", rest = `${name}\n${about.split(file).join(" ")}`, all = `${tags}\n${rest}`;
  const pick = (list, text) => list.find(x => x[x.length - 1].test(text));
  const res = (pick(RES, tags) || pick(RES, rest) || [0])[0], src = (/\b(?:hd|hq)?cam(?:rip)?\b/i.test(name) && SOURCES[0]) || pick(SOURCES, tags) || pick(SOURCES.slice(1), rest);
  const hdr = [/\b(?:dv|dovi|dolby[ .]?vision)\b/i.test(all) && "Dolby Vision", /\bhdr10(?:\+|plus)/i.test(all) ? "HDR10+" : /\bhdr(?:10)?\b/i.test(all) && "HDR"].filter(Boolean);
  const audio = AUDIO.filter(a => a[1].test(all)).map(a => a[0]), ch = /(?<!\d)([257])[ .]([01])(?!\d)/.exec(tags);
  const said = lines.filter(l => /^\p{Emoji}*\s*(?:🌎|🌍|🌏|🗣|audio:|languages?:)/iu.test(l)).join(" ");
  const langs = LANG_RE.filter(([, flags, re]) => flags.some(f => rest.includes(f)) || re.test(tags) || re.test(said)).map(l => l[0]);
  const svc = /(?:^|[\s[(|_-])(RD|TB|AD|PM|DL|OC|ED|PKP)(?=[+\s\])|⚡⏳⬇☁_-]|$)/mu.exec(name) || [], full = Object.entries(SERVICES).find(x => rest.toLowerCase().includes(x[1].toLowerCase()));
  const waiting = /⏳|⬇|\buncached\b|\bdownload\]/iu.test(rest), ready = /⚡|\b(?:RD|TB|AD|PM|DL|OC|ED|PKP)\+|\bcached\b|\binstant\b/iu.test(rest);
  const seeds = /[👤👥]\s*(\d+)/u.exec(rest), headers = hint.proxyHeaders && hint.proxyHeaders.request;
  return {
    url: s.url, headers: headers && typeof headers === "object" ? headers : null, name, about, file, from, order,
    res, source: src ? src[0] : "", rank: src ? src[1] : 1, cam: !!src && src[1] === 0, hdr, dv: hdr[0] === "Dolby Vision",
    codec: /\b(?:x ?265|h[ .]?265|hevc)\b/i.test(all) ? "HEVC" : /\bav1\b/i.test(all) ? "AV1" : /\b(?:x ?264|h[ .]?264|avc)\b/i.test(all) ? "H.264" : "",
    audio: audio.slice(0, 2).concat(ch ? [`${ch[1]}.${ch[2]}`] : []), langs, multi: /\b(?:multi|dual[ .-]?audio)\b/i.test(all),
    size: Number(hint.videoSize) || sizeOf(rest), seeds: seeds ? +seeds[1] : 0,
    cached: waiting ? false : ready ? true : null, service: SERVICES[svc[1]] || (full ? full[1] : ""),
    group: (/-([A-Za-z0-9]{2,20})$/.exec(file.replace(VIDEO, "")) || [])[1] || "", binge: String(hint.bingeGroup || "")
  };
}
const words = t => String(t || "").split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean);
const speaks = (s, lang) => !s.langs.length || s.langs.includes(lang);
// Why a result is left out, or "" to keep it.
function hidden(s, p, type){
  const gb = s.size / 1024 ** 3, max = type === "movie" ? p.maxMovie : p.maxEpisode, text = `${s.file} ${s.name} ${s.about}`.toLowerCase();
  if (s.cam && !p.cam) return "cinema recordings";
  if (p.hideRes.includes(s.res)) return "hidden resolutions";
  if (s.dv && !p.dolby) return "Dolby Vision";
  if (s.cached === false && p.uncached === "hide") return "not ready yet";
  if (max && gb > max) return "too large";
  if (p.lang && p.langOnly && !speaks(s, p.lang) && !s.multi) return "other languages";
  if (words(p.exclude).some(w => text.includes(w))) return "excluded words";
  return "";
}
const readiness = (s, p) => (s.cached === false && p.uncached === "last" ? 1 : 0);
function compare(p){
  // the preferred resolution, then the ones below it, then the ones above it, then unknown
  const res = s => (!s.res ? 99999 : s.res <= p.prefer ? p.prefer - s.res : 10000 + s.res);
  return (a, b) => {
    const wait = readiness(a, p) - readiness(b, p); if (wait) return wait;
    if (p.sort === "addon") return a.order - b.order;
    const lang = p.lang ? (speaks(b, p.lang) || b.multi ? 1 : 0) - (speaks(a, p.lang) || a.multi ? 1 : 0) : 0; if (lang) return lang;
    if (p.sort === "big") return b.size - a.size || a.order - b.order;
    if (p.sort === "small") return (a.size || Infinity) - (b.size || Infinity) || a.order - b.order;
    return (a.cam ? 1 : 0) - (b.cam ? 1 : 0) || res(a) - res(b) || b.rank - a.rank || b.size - a.size || a.order - b.order;
  };
}
// The same file from two add-ons or two debrid services becomes one row; the others stay behind it as spares.
function merge(list){
  const out = [], byFile = new Map(), byUrl = new Set();
  for (const s of list) {
    if (byUrl.has(s.url)) continue; byUrl.add(s.url);
    const k = s.file.replace(VIDEO, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""), same = k.length > 12 && (byFile.get(k) || []).find(x => !x.size || !s.size || Math.abs(x.size - s.size) <= Math.max(x.size, s.size) * 0.02);
    if (same) { same.spares.push(s); if (!same.size) same.size = s.size; continue; }
    const row = { ...s, spares: [] }; out.push(row); if (k.length > 12) byFile.set(k, [...(byFile.get(k) || []), row]);
  }
  return out;
}
function combine(list, prefs, type){
  const p = { ...DEFAULTS, ...prefs }, left = {}, keep = [];
  for (const s of list) { const why = hidden(s, p, type); if (why) left[why] = (left[why] || 0) + 1; else keep.push(s); }
  keep.sort(compare(p));                                  // sorted first, so the copy that is kept is the best one
  let rows = p.merge ? merge(keep) : keep.map(s => ({ ...s, spares: [] }));
  if (p.perRes) { const n = {}; rows = rows.filter(s => { n[s.res] = (n[s.res] || 0) + 1; if (n[s.res] <= p.perRes) return true; left["over the limit per resolution"] = (left["over the limit per resolution"] || 0) + 1; return false; }); }
  return { rows, found: list.length, hidden: left };
}
// For the next episode: the same release if it is there (same add-on group, or same team, resolution and source), else the best.
function alike(rows, was){
  if (!rows.length || !was) return rows[0] || null;
  return (was.binge && rows.find(s => s.binge === was.binge)) || (was.group && rows.find(s => s.group === was.group && s.res === was.res && s.source === was.source)) || rows.find(s => s.res === was.res && s.source === was.source && s.cached !== false) || rows[0];
}
module.exports = { DEFAULTS, parse, combine, alike, SERVICES };
