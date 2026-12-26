// Updates of Crave's own code, from Crave's site: no installer and no GitHub. See boot.js for how a package is started and put aside,
// and scripts/release-code.js for how one is made. Only a package signed with the owner's key is ever used.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const KEY = process.env.CRAVE_TEST_KEY && !require("electron").app.isPackaged ? process.env.CRAVE_TEST_KEY : "MCowBQYDK2VwAyEAnDxkhJNS8LCENulTJyaT0VB6+u3hIFoBBHQ4GXUj0gU=";
const message = (v, needs, sum) => `crave-pc|${v}|${needs}|${sum}`;
const signed = m => { try { return crypto.verify(null, Buffer.from(message(m.version, m.needs, m.sha256)), crypto.createPublicKey({ key: Buffer.from(KEY, "base64"), format: "der", type: "spki" }), Buffer.from(m.sig, "base64")); } catch { return false; } };

// boot: global.craveBoot. Answers "current", "ready" (runs from the next start), "shell" (needs a new installer) or "none" (ask the installer's updater).
function create({ boot, version, site, headers, say }){
  let ready = null;
  async function get(at){ const r = await fetch(site + at, { headers: headers(), signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; }
  async function check(){
    let m; try { m = await (await get("/code")).json(); } catch { return { is: "none" }; }
    if (!m || !/^\d+\.\d+\.\d+$/.test(m.version) || !/^\d+\.\d+\.\d+$/.test(m.needs) || !/^[0-9a-f]{64}$/.test(m.sha256) || !signed(m)) return { is: "none" };
    if (ready === m.version) return { is: "ready", version: ready };
    if (boot.newer(version, m.version)) return { is: "none" };
    if (!boot.newer(m.version, version) || boot.isBad(m.version)) return { is: "current" };
    if (boot.newer(m.needs, boot.shell)) return { is: "shell", version: m.version };
    try {
      say({ state: "downloading", version: m.version, percent: 0 });
      const zip = Buffer.from(await (await get(`/code/${m.version}.zip`)).arrayBuffer());
      if (crypto.createHash("sha256").update(zip).digest("hex") !== m.sha256) throw new Error("wrong sum");
      const to = path.join(boot.dir, m.version), tmp = `${to}.new`, files = require("fflate").unzipSync(new Uint8Array(zip));
      fs.rmSync(tmp, { recursive: true, force: true });
      for (const [name, data] of Object.entries(files)) {
        if (name.endsWith("/")) continue; const f = path.resolve(tmp, name); if (!f.startsWith(tmp + path.sep)) throw new Error("bad name");
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data);
      }
      if (JSON.parse(fs.readFileSync(path.join(tmp, "package.json"), "utf8")).version !== m.version) throw new Error("wrong version");
      fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(tmp, to);
      boot.next(m); ready = m.version; return { is: "ready", version: ready };
    } catch (e) { return { is: "failed", error: "the download did not finish" }; }
  }
  return { check, ready: () => ready };
}
module.exports = { create, message };
