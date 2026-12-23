// Collects the screenshots taken on the Fire TV. The TV keeps them (Shots.java in aduseii/crave-live-tv, player/android)
// and Crave, while it is open, asks for them over the home network. Asking from this side means Windows never has to let
// anything in through its firewall. Both ends make the same key from the IPTV login, so there is nothing to pair:
// requests are signed with it and the pictures arrive encrypted. The login itself is not stored here and never sent.
const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");

const PORT = 8091, EVERY = 4000, MAX = 60e6;
const mac = (key, text) => crypto.createHmac("sha256", key).update(text).digest();
const quiet = f => { try { return f(); } catch { return undefined; } };
const home = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

function request(host, port, method, p, headers, timeout){
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, method, path: p, headers, agent: false }, res => {
      const parts = []; let n = 0;
      res.on("data", d => { n += d.length; if (n > MAX) req.destroy(new Error("too big")); else parts.push(d); });
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts) })); res.on("error", reject);
      res.on("aborted", () => reject(new Error("cut off")));
    });
    req.setTimeout(timeout, () => req.destroy(new Error("timed out"))); req.on("error", reject); req.end();
  });
}
const knock = (host, port, ms) => new Promise(ok => { const s = net.connect({ host, port }); const end = v => { s.destroy(); ok(v); }; s.setTimeout(ms, () => end(false)); s.on("connect", () => end(true)); s.on("error", () => end(false)); });

// Every address next to this computer's own, on each home network it is part of.
function neighbours(nets = os.networkInterfaces()){
  const out = new Set(), mine = new Set();
  for (const l of Object.values(nets)) for (const a of l || []) if (a.family === "IPv4" && !a.internal && home(a.address)) {
    mine.add(a.address); const base = a.address.split(".").slice(0, 3).join("."); for (let i = 1; i < 255; i += 1) out.add(`${base}.${i}`);
  }
  return [...out].filter(ip => !mine.has(ip)).slice(0, 1016);
}

function create({ stateFile, folder, onSaved = () => {}, hosts = neighbours, port = PORT, every = EVERY }){
  let state = quiet(() => JSON.parse(fs.readFileSync(stateFile, "utf8"))) || {}, timer = null, busy = false, looked = 0, search = 0, over = false;
  const saved = new Set();        // already on disk, in case the TV did not hear that we have them
  const save = () => quiet(() => { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(state)); });
  const key = () => state.key ? Buffer.from(state.key, "hex") : null;

  function login(u, p){
    const k = u ? mac("crave-shots 1", `${u}\n${p}`).toString("hex") : ""; if (k === (state.key || "")) return;
    state = k ? { key: k } : {}; looked = search = 0; save(); soon(0);
  }
  async function talk(ip){
    const hi = await request(ip, port, "GET", "/crave", {}, 2500); const j = quiet(() => JSON.parse(hi.body.toString("latin1")));
    if (!j || j.crave !== 1 || !/^[0-9a-f]{32}$/.test(j.nonce)) return null;
    const k = key(); if (!k) return null; const auth = mac(k, "auth"), seal = mac(k, "seal");
    return async (method, p) => {
      const r = await request(ip, port, method, p, { "X-Crave": mac(auth, `${j.nonce}|${method}|${p}`).toString("hex"), ...(method === "POST" ? { "Content-Length": 0 } : {}) }, 20000);
      if (r.status !== 200) throw new Error("HTTP " + r.status); if (method === "POST") return null;
      const d = crypto.createDecipheriv("aes-256-gcm", seal, r.body.subarray(0, 12)); d.setAAD(Buffer.from(p)); d.setAuthTag(r.body.subarray(-16));
      return Buffer.concat([d.update(r.body.subarray(12, -16)), d.final()]);
    };
  }
  async function collect(ip){
    const ask = await talk(ip); if (!ask) return false;
    const ids = (await ask("GET", "/list")).toString("latin1").split(",").filter(x => /^\d{1,16}$/.test(x));
    for (const id of ids) {
      if (over) break;
      if (!saved.has(id)) {
        const info = JSON.parse((await ask("GET", `/info/${id}`)).toString("utf8")), data = await ask("GET", `/shot/${id}`);
        const file = store(info, data); saved.add(id); quiet(() => onSaved({ path: file, name: String(info.name || "Fire TV"), w: Number(info.w) || 0, h: Number(info.h) || 0, at: Number(info.at) || Date.now(), data }));
      }
      await ask("POST", `/done/${id}`);     // only now does the TV let go of it
    }
    return true;
  }
  function store(info, data){
    const dir = folder(); fs.mkdirSync(dir, { recursive: true });
    const clean = String(info.name || "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90).replace(/[. ]+$/, "") || "Fire TV", ext = info.ext === "jpg" ? "jpg" : "png";
    const d = new Date(Number(info.at) || Date.now()), z = n => String(n).padStart(2, "0"), base = `${clean} ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
    let f = path.join(dir, `${base}.${ext}`), n = 2; while (fs.existsSync(f)) f = path.join(dir, `${base} (${n++}).${ext}`);
    const tmp = f + ".part"; fs.writeFileSync(tmp, data); fs.renameSync(tmp, f); return f;
  }
  // Asks the TV where it was last time. If it is not there, looks around on the side: at most once a minute, less often once a TV was found before.
  async function round(){
    if (!state.key) return;
    if (state.ip) { try { if (await collect(state.ip)) { search = 0; return; } } catch { /* off, asleep, or it has a new address */ } }
    if (!search && Date.now() - looked >= (state.ip ? 180000 : 60000)) lookAround();
  }
  async function lookAround(){
    const me = search = looked = Date.now(), k = state.key, list = hosts().filter(ip => ip !== state.ip), on = () => !over && search === me && state.key === k;
    const ours = async ip => { try { const ask = await knock(ip, port, 900) && on() && await talk(ip); if (ask) { await ask("GET", "/list"); return true; } } catch { /* some other device, or a TV with another login */ } return false; };
    await Promise.all(Array.from({ length: 48 }, async () => { while (list.length && on()) { const ip = list.shift(); if (await ours(ip) && on()) { state.ip = ip; search = 0; save(); soon(0); } } }));
    if (search === me) search = 0;
  }
  function soon(ms){ clearTimeout(timer); if (!over) timer = setTimeout(tick, ms); }
  async function tick(){ if (busy) return soon(500); busy = true; try { await round(); } catch { /* next time */ } busy = false; soon(every); }
  return { login, start: () => soon(3000), stop: () => { over = true; clearTimeout(timer); }, state: () => ({ ...state }) };
}
module.exports = { create, neighbours };
