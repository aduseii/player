// Crave is private: it asks for the password once, and this keeps the pass it gives.
// The site only locks a copy when it answers that the pass has ended. No internet or a site that is down never locks anyone out.
const fs = require("node:fs");
const SITE = process.env.CRAVE_PC || "https://crave-live-tv.vercel.app/pc";

function create({ file, seal, unseal }){
  let have = null;
  try { have = JSON.parse(unseal(fs.readFileSync(file))); } catch {}
  if (!have || typeof have.pass !== "string") have = null;
  const ask = (at, o = {}) => fetch(SITE + at, { ...o, signal: AbortSignal.timeout(15000) });
  function forget(){ have = null; try { fs.unlinkSync(file); } catch {} }
  return {
    site: SITE,
    open: () => !!have,
    headers: () => (have ? { Authorization: `Bearer ${have.pass}` } : null),
    async enter(code){
      let r; try { r = await ask("/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: String(code || "").slice(0, 100) }) }); } catch { return { error: "No answer. Check your internet connection." }; }
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) return { error: j.error || "That password isn't right." };
      if (!r.ok || typeof j.pass !== "string") return { error: r.status === 429 ? "Too many wrong tries. Wait a minute." : "Crave's site didn't answer. Try again in a minute." };
      have = { pass: j.pass }; try { fs.writeFileSync(file, seal(JSON.stringify(have))); } catch {}   // not saved: asks again next time
      return { ok: true };
    },
    // True when this copy has just been locked.
    async check(){
      if (!have) return false;
      const ended = async () => { const r = await ask("/me", { headers: this.headers() }); return r.status === 401 && (await r.json()).locked === true; };
      // Asked twice: for a few seconds after someone new is let in, the site can still answer from its old list.
      try { if (!await ended()) return false; await new Promise(ok => setTimeout(ok, 10000)); if (!await ended()) return false; } catch { return false; }
      forget(); return true;
    }
  };
}
module.exports = { create };
