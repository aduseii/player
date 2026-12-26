// Publishes a PC update that needs no installer: Crave's own code, signed, into crave-live-tv, which hands it to signed-in PCs.
//   node scripts/release-code.js ../crave-live-tv      then commit and push crave-live-tv (and this repository).
// Raise "version" in package.json first. CRAVE_PC_KEY is the path of the signing key (project files, secrets folder; never in a repository).
// A change to anything listed in SHELL below cannot travel this way: raise "shell" to the new "version" too, push to main, and
// GitHub builds an installer; wait for its release, then run this as well.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { execFileSync } = require("node:child_process");
const { zipSync } = require("fflate"), { message } = require("../codeupdate");
const root = path.dirname(__dirname), site = path.resolve(process.argv[2] || path.join(root, "../crave-live-tv")), out = path.join(site, "web/server/code");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")), key = process.env.CRAVE_PC_KEY;
const stop = m => { console.error(m); process.exit(1); };
if (!key || !fs.existsSync(key)) stop("Set CRAVE_PC_KEY to the signing key's path.");
if (!fs.existsSync(site + "/web/server/pc.js")) stop(`${site} is not crave-live-tv.`);
const num = v => v.split(".").reduce((n, x) => n * 1000 + +x, 0);
let old = null; try { old = JSON.parse(fs.readFileSync(path.join(out, "latest.json"), "utf8")); } catch {}
if (old && num(pkg.version) <= num(old.version)) stop(`${old.version} is out already. Raise "version" in package.json.`);

// What only an installer can change, compared with the installer named in "shell".
const SHELL = ["boot.js", "scripts/after-pack.js", "scripts/install-ffmpeg.ps1"];
if (pkg.shell !== pkg.version) {
  const was = f => { try { return execFileSync("git", ["show", `v${pkg.shell}:${f}`], { cwd: root, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "ignore"] }); } catch { stop(`v${pkg.shell} is not here. Run: git fetch --tags`); } };
  for (const f of SHELL) if (was(f) !== fs.readFileSync(path.join(root, f), "utf8")) stop(`${f} changed since ${pkg.shell}: this needs an installer (raise "shell").`);
  const deps = t => { const p = JSON.parse(t).packages; delete p[""]; return JSON.stringify(p); };
  if (deps(was("package-lock.json")) !== deps(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"))) stop(`Installed packages changed since ${pkg.shell}: this needs an installer (raise "shell").`);
  const a = JSON.parse(was("package.json")); if (JSON.stringify(a.build) !== JSON.stringify(pkg.build)) console.warn("Note: the installer settings in package.json changed; they only count for a new installer.");
}
execFileSync(process.execPath, [path.join(__dirname, "prepare.js")], { stdio: "inherit" });
const files = {}, when = { mtime: new Date("2026-01-01T00:00:00") }, put = (f, as) => { files[as] = [fs.readFileSync(f), when]; };
for (const f of fs.readdirSync(root).filter(f => f.endsWith(".js") && f !== "boot.js").sort()) put(path.join(root, f), f);
put(path.join(root, "package.json"), "package.json"); put(path.join(root, "build/icon.png"), "build/icon.png");
(function walk(d, as){ for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { if (as === "app" && e.name === "vendor") continue; const p = path.join(d, e.name), n = `${as}/${e.name}`; if (e.isDirectory()) walk(p, n); else put(p, n); } })(path.join(root, "app"), "app");
const zip = Buffer.from(zipSync(files, { level: 9 })); if (zip.length > 4e6) stop("The package is over 4 MB, more than the site can hand out.");
const sha256 = crypto.createHash("sha256").update(zip).digest("hex"), sig = crypto.sign(null, Buffer.from(message(pkg.version, pkg.shell, sha256)), fs.readFileSync(key)).toString("base64");
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${pkg.version}.zip`), zip);
fs.writeFileSync(path.join(out, "latest.json"), JSON.stringify({ version: pkg.version, needs: pkg.shell, sha256, sig }, null, 1) + "\n");
console.log(`Crave ${pkg.version} for PCs with ${pkg.shell} or newer, ${(zip.length / 1024).toFixed(0)} KB. Now commit and push crave-live-tv.`);
