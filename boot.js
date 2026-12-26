// Starts Crave. The installed app never changes this file on its own: it is the part that can always bring Crave back.
// Updates of Crave's own code arrive as a small signed package (codeupdate.js) in <user data>/code/<version>. The newest good one runs
// from there; Electron, ffmpeg, node_modules and app/vendor always come from the installed app.
// A package that does not get its page on screen is put aside and the one before it, or the installed code, runs again.
const { app } = require("electron");
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");

const root = __dirname, shell = require("./package.json").version;
const newer = (a, b) => { const [x, y] = [a, b].map(v => String(v).split(".").map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

function boot(){
  if (!app.requestSingleInstanceLock()) return app.quit();   // the open window gets the file; this start says nothing about a new package
  const dir = path.join(app.getPath("userData"), "code"), at = path.join(dir, "state.json");
  let st = {}; try { st = JSON.parse(fs.readFileSync(at, "utf8")) || {}; } catch {}
  const save = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(at + ".new", JSON.stringify(st)); fs.renameSync(at + ".new", at); } catch {} };
  const log = m => { try { fs.appendFileSync(path.join(app.getPath("userData"), "crash-log.txt"), `${new Date().toISOString()}  Crave ${m}\n`); } catch {} };
  const fits = v => v && /^\d+\.\d+\.\d+$/.test(v.version) && newer(v.version, shell) && !newer(v.needs, shell) && fs.existsSync(path.join(dir, v.version, "main.js"));
  const aside = why => { log(`${st.version} was put aside: ${why}`); st = { ...(st.prev || {}), ok: true, bad: [...(st.bad || []), st.version].slice(-20) }; save(); };

  if (st.version && !st.ok && st.tries >= 3) aside("it did not open three times");
  if (st.version && !fits(st)) st = fits(st.prev) ? { ...st.prev, ok: true, bad: st.bad } : { bad: st.bad };
  try { for (const f of fs.readdirSync(dir)) if (f !== "state.json" && f !== st.version && !(st.prev && f === st.prev.version)) fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch {}

  const from = st.version ? path.join(dir, st.version) : root, began = Date.now();
  let settled = !st.version || !!st.ok, timer = null;
  const again = () => { app.relaunch(portable()); app.exit(0); };
  global.craveBoot = {
    shell, dir, running: st.version || null, portable, newer, isBad: v => (st.bad || []).includes(v),
    // The page is up: this package stays.
    good(){ if (settled) return; settled = true; clearTimeout(timer); st.ok = true; delete st.tries; save(); },
    // A newly downloaded package runs from the next start.
    next(v){ st = { version: v.version, needs: v.needs, ok: false, tries: 0, bad: st.bad, prev: st.version ? { version: st.version, needs: st.needs } : null }; settled = true; save(); }
  };
  if (!st.version) return void require("./main.js");

  // Code outside the installed app finds the installed app's node_modules.
  const usual = Module._nodeModulePaths; Module._nodeModulePaths = p => [...usual(p), path.join(root, "node_modules")];
  if (!settled) {
    st.tries = (st.tries || 0) + 1; save();
    timer = setTimeout(() => { if (!settled) { aside("no page after 45 seconds"); again(); } }, 45000);
    app.on("before-quit", () => { if (!settled && Date.now() - began < 8000) { st.tries--; save(); } });   // closed right away: not the package's fault
  }
  try { require(path.join(from, "main.js")); } catch (e) { aside(e && e.stack || e); again(); }
}
// The portable exe unpacks itself on every start, so it is the exe that has to be started again.
function portable(){ const args = process.argv.slice(1).filter((a, i) => a.startsWith("--") || (!app.isPackaged && path.resolve(a) === root)); return process.env.PORTABLE_EXECUTABLE_FILE ? { execPath: process.env.PORTABLE_EXECUTABLE_FILE, args } : { args }; }
boot();
