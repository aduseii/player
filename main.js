// Crave desktop: window, local file server, native ffmpeg, BitTorrent engine, downloads.
const { app, BrowserWindow, protocol, net, ipcMain, session, shell, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { spawn } = require("node:child_process");

const BOOT = global.craveBoot || null;                       // set by boot.js, which starts this file
const VERSION = require("./package.json").version;         // of this code; app.getVersion() is the installer's
const SHELL_APP = path.join(app.getAppPath(), "app");      // vendor files always come with the installer
const APP_DIR = path.join(__dirname, "app");
const TMP = path.join(os.tmpdir(), "crave-" + process.pid);
const VIDEO_RE = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|m2ts|mts|ogv|mpg|mpeg|3gp|mp3|m4a|flac|wav|ogg|opus|aac|torrent)$/i;

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
// Media players start with sound; use the GPU's HEVC decoder where Windows has one.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("enable-features", "PlatformHEVCDecoderSupport");
// Windows can hand the video to a hardware "overlay" plane that sometimes stops updating after a seek,
// leaving a frozen picture (only frosted-glass areas kept showing the live video). Composite video normally instead.
app.commandLine.appendSwitch("disable-direct-composition-video-overlays");
// Use the graphics card for everything it can do, and the powerful one on laptops that have two.
app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("ignore-gpu-blocklist");          // older or unusual drivers still get hardware video decoding
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.setAppUserModelId("app.crave.player");

let win = null;
let pendingOpen = [];

function fileInfo(p){
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return null;
    return { path: p, name: path.basename(p), size: st.size, mtime: st.mtimeMs, url: pathToFileURL(p).href };
  } catch { return null; }
}
// Files or links handed to Crave by Windows ("Open with", double-click, drag onto the icon).
function openArgs(argv){
  const args = argv.slice(app.isPackaged ? 1 : 2).filter(a => a && !a.startsWith("--"));
  const out = [];
  for (const a of args) {
    if (/^(magnet:|https?:\/\/)/i.test(a)) out.push({ link: a });
    else if (VIDEO_RE.test(a) || /\.(srt|vtt|ass|ssa)$/i.test(a)) { const i = fileInfo(path.resolve(a)); if (i) out.push(i); }
  }
  return out;
}
function sendOpen(items){
  if (!items.length) return;
  if (win && !locked() && !win.webContents.isLoading()) win.webContents.send("open", items);
  else pendingOpen.push(...items);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    sendOpen(openArgs(argv));
  });
  app.whenReady().then(start);
app.whenReady().then(() => { ffSupports(); setTimeout(hwEncoder, 4000); });

// Windows keeps its own copy of app icons, so after an update that changed the icon, shortcuts and taskbar
// pins can keep showing the old one. Once per version: point Crave's shortcuts at Crave.exe again (which
// makes Windows re-read the icon) and ask Windows to refresh its icon cache.
function refreshWindowsIcons(){
  if (process.platform !== "win32" || !app.isPackaged) return;
  const mark = path.join(app.getPath("userData"), "icons-refreshed.txt");
  try { if (fs.readFileSync(mark, "utf8").trim() === app.getVersion()) return; } catch {}
  const appData = process.env.APPDATA || "", home = process.env.USERPROFILE || "";
  const places = [
    path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Crave.lnk"),
    path.join(home, "Desktop", "Crave.lnk"),
    path.join(home, "OneDrive", "Desktop", "Crave.lnk"),
    path.join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar", "Crave.lnk"),
    path.join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "StartMenu", "Crave.lnk")
  ];
  for (const lnk of places) {
    try {
      if (!fs.existsSync(lnk)) continue;
      const cur = shell.readShortcutLink(lnk);
      if (!cur.target || path.basename(cur.target).toLowerCase() !== "crave.exe") continue;
      shell.writeShortcutLink(lnk, "update", { target: cur.target, icon: cur.target, iconIndex: 0 });
      const now = new Date(); fs.utimesSync(lnk, now, now);
    } catch {}
  }
  try {
    const { spawn } = require("child_process"), ie = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "ie4uinit.exe");
    if (fs.existsSync(ie)) { spawn(ie, ["-show"], { detached: true, stdio: "ignore", windowsHide: true }).unref(); }
  } catch {}
  try { fs.writeFileSync(mark, app.getVersion()); } catch {}
}
app.whenReady().then(() => setTimeout(refreshWindowsIcons, 3000));   // learn what the bundled ffmpeg can do, ahead of the first video
}

function start(){
  Menu.setApplicationMenu(null);

  // Serve the player from inside the app: app://crave/...
  protocol.handle("app", req => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    if (rel === "/" || rel === "") rel = "/index.html";
    if (locked()) { if (rel === "/index.html") rel = "/lock.html"; else if (!rel.startsWith("/vendor/fonts/")) return new Response("Locked", { status: 403 }); }
    else if (rel === "/proxy" || rel.startsWith("/live-api/")) return liveTV().handle(req);
    const base = rel.startsWith("/vendor/") ? SHELL_APP : APP_DIR, file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Screenshot downloads land in Pictures\Crave without a dialog.
  session.defaultSession.on("will-download", (_e, item) => {
    const dir = folderFor("shots");
    fs.mkdirSync(dir, { recursive: true });
    const p = path.parse(item.getFilename());
    let target = path.join(dir, p.base), n = 1;
    while (fs.existsSync(target)) target = path.join(dir, `${p.name} (${n++})${p.ext}`);
    item.setSavePath(target);
    item.once("done", (_ev, state) => { if (state === "completed" && win) win.webContents.send("saved", target); });
  });

  pendingOpen.push(...openArgs(process.argv));
  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
}

function createWindow(){
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 420, minHeight: 420,
    backgroundColor: (applySavedTheme(), savedTheme() === "light" ? "#ffffff" : "#0a0b0d"), title: "Crave", show: false,
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      // A local media player: lets any stream play and be screenshotted regardless of the site's CORS headers.
      webSecurity: false,
      backgroundThrottling: false
    }
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.on("did-finish-load", () => { if (locked()) { if (BOOT) BOOT.good(); return; } if (tvShots) tvShots.start(); if (pendingOpen.length) { win.webContents.send("open", pendingOpen); pendingOpen = []; } });
  // if the page crashes (often the graphics driver), log why and bring the window back instead of leaving it blank
  const contentsId = win.webContents.id;
  win.webContents.once("destroyed", () => stopPlaybackFallback(contentsId));
  win.webContents.on("render-process-gone", (_e, d) => {
    stopPlaybackFallback(contentsId);
    if (liveMod) liveMod.stop();
    crashLog("window " + d.reason + " (exit " + d.exitCode + ")");
    if (d.reason !== "clean-exit" && win && !win.isDestroyed()) setTimeout(() => { try { win.webContents.reload(); } catch {} }, 400);
  });
  win.webContents.on("unresponsive", () => crashLog("window stopped responding"));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  // Right-click menu: editing for text fields, Copy for selections, and "Play link" anywhere else.
  win.webContents.on("context-menu", async (_e, p) => {
    const { clipboard } = require("electron");
    let clip = "";
    try { clip = String((await clipboard.readText()) || "").trim(); } catch {}   // a promise in newer Electron
    const playable = /^(magnet:|https?:\/\/)\S+$/i.test(clip) || /^[a-f0-9]{40}$/i.test(clip);
    const items = [];
    if (p.isEditable) {
      items.push(
        { label: "Undo", role: "undo", enabled: p.editFlags.canUndo },
        { label: "Redo", role: "redo", enabled: p.editFlags.canRedo },
        { type: "separator" },
        { label: "Cut", role: "cut", enabled: p.editFlags.canCut },
        { label: "Copy", role: "copy", enabled: p.editFlags.canCopy },
        { label: "Paste", role: "paste", enabled: p.editFlags.canPaste },
        { label: "Paste and play", enabled: playable, click: () => win.webContents.send("open", [{ link: clip }]) },
        { type: "separator" },
        { label: "Select all", role: "selectAll" }
      );
    } else {
      if (p.selectionText && p.selectionText.trim()) items.push({ label: "Copy", role: "copy" }, { type: "separator" });
      if (p.linkURL && /^https?:/i.test(p.linkURL)) items.push({ label: "Open link in browser", click: () => shell.openExternal(p.linkURL) }, { label: "Copy link", click: () => clipboard.writeText(p.linkURL) }, { type: "separator" });
      items.push({ label: playable ? "Play link from clipboard" : "Play link from clipboard (nothing to play)", enabled: playable, click: () => win.webContents.send("open", [{ link: clip }]) });
    }
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("app://")) e.preventDefault(); });
  win.webContents.on("before-input-event", (_e, input) => {
    if (input.type === "keyDown" && (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i"))) win.webContents.toggleDevTools();
  });
  win.loadURL("app://crave/index.html");
  win.on("closed", () => { win = null; });
}

/* ---------- reading files the page opened by path ---------- */
const fds = new Map();
async function fdFor(p){
  if (fds.has(p)) return fds.get(p);
  const h = await fs.promises.open(p, "r");
  fds.set(p, h);
  if (fds.size > 8) { const [k, old] = fds.entries().next().value; fds.delete(k); old.close().catch(() => {}); }
  return h;
}
ipcMain.handle("read", async (_e, p, a, b) => {
  const h = await fdFor(p);
  const len = Math.max(0, b - a), buf = Buffer.allocUnsafe(len);
  const { bytesRead } = await h.read(buf, 0, len, a);
  return buf.subarray(0, bytesRead);
});
ipcMain.handle("stat-path", (_e, p) => fileInfo(p));
ipcMain.handle("open-shots-folder", () => { const dir = folderFor("shots"); fs.mkdirSync(dir, { recursive: true }); return shell.openPath(dir); });

/* ---------- where screenshots and clips are saved (changeable in Settings) ---------- */
const prefsFile = () => path.join(app.getPath("userData"), "folders.json");
function readFolders(){ try { return JSON.parse(fs.readFileSync(prefsFile(), "utf8")); } catch { return {}; } }
const FOLDER_OF = { clips: "clips", shots: "screenshots", films: "downloads" };
const defaultFolder = kind => kind === "clips" ? path.join(app.getPath("videos"), "Crave Clips") : kind === "films" ? path.join(app.getPath("videos"), "Crave Downloads") : path.join(app.getPath("pictures"), "Crave");
function folderFor(kind){
  const f = readFolders()[kind];
  if (f) { try { fs.mkdirSync(f, { recursive: true }); fs.accessSync(f, fs.constants.W_OK); return f; } catch {} }  // gone or read-only → default
  return defaultFolder(kind);
}
ipcMain.handle("folders-get", () => ({ films: readFolders().films || defaultFolder("films"), filmsDefault: !readFolders().films, shots: folderFor("shots"), clips: folderFor("clips"), shotsDefault: !readFolders().shots, clipsDefault: !readFolders().clips }));
ipcMain.handle("folder-choose", async (_e, kind) => {
  const { dialog } = require("electron");
  const r = await dialog.showOpenDialog(win, { title: `Choose where ${FOLDER_OF[kind] || "files"} are saved`, defaultPath: folderFor(kind), properties: ["openDirectory", "createDirectory", "promptToCreate"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const f = readFolders(); f[kind] = r.filePaths[0];
  fs.mkdirSync(path.dirname(prefsFile()), { recursive: true }); fs.writeFileSync(prefsFile(), JSON.stringify(f));
  return folderFor(kind);
});
ipcMain.handle("folder-reset", (_e, kind) => { const f = readFolders(); delete f[kind]; fs.writeFileSync(prefsFile(), JSON.stringify(f)); return folderFor(kind); });
ipcMain.handle("folder-open", (_e, kind) => { const d = folderFor(kind); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });

/* ---------- audio conversion with the bundled ffmpeg ---------- */
function ffmpegPath(){
  if (app.isPackaged) return path.join(process.resourcesPath, "ffmpeg.exe");
  const bundled = path.join(__dirname, "bin", "ffmpeg.exe");
  return process.env.CRAVE_FFMPEG || (process.platform === "win32" && fs.existsSync(bundled) ? bundled : "ffmpeg");
}
let ffProc = null, ffCancelled = false;
function runFF(args, duration, onProgress){
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true });
    ffProc = p;
    let dur = duration || 0, err = "", out = "";
    p.stderr.on("data", d => {
      err = (err + d).slice(-4000);
      if (!dur) { const m = err.match(/Duration: (\d+):(\d+):([\d.]+)/); if (m) dur = +m[1] * 3600 + +m[2] * 60 + +m[3]; }
    });
    p.stdout.on("data", d => {
      out += d; const lines = out.split("\n"); out = lines.pop();
      for (const l of lines) {
        const m = l.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m && dur) onProgress(Math.min(1, +m[1] / 1e6 / dur));
      }
    });
    p.on("error", reject);
    p.on("close", code => { if (ffProc === p) ffProc = null; code === 0 ? resolve() : reject(new Error(ffCancelled ? "cancelled" : (err.trim().split("\n").pop() || "ffmpeg exited with code " + code))); });
  });
}
ipcMain.handle("convert-audio", async (e, { input, track, copy, duration }) => {
  fs.mkdirSync(TMP, { recursive: true });
  ffCancelled = false;
  const modes = (copy ? [["copy", copy]] : []).concat([["aac", "m4a"]]);
  let lastErr;
  for (const [mode, ext] of modes) {
    const out = path.join(TMP, `audio-${Date.now()}-${track}.${ext}`);
    const args = ["-hide_banner", "-nostdin", "-y", ...netIn(input), "-i", input, "-map", `0:a:${track}`, "-vn", "-sn", "-dn"]
      .concat(mode === "copy" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k", "-ac", "2"])
      .concat(["-progress", "pipe:1", "-nostats", out]);
    try {
      await runFF(args, duration, p => { if (!e.sender.isDestroyed()) e.sender.send("convert-progress", p); });
      return { url: pathToFileURL(out).href, path: out };
    } catch (err) {
      lastErr = err; try { fs.unlinkSync(out); } catch {}
      if (ffCancelled) throw err;
    }
  }
  throw lastErr;
});
ipcMain.handle("convert-cancel", () => { ffCancelled = true; if (ffProc) ffProc.kill(); });

/* ---------- compatibility playback with the bundled FFmpeg ---------- */
const playbackJobs = new Map();
function stopPlaybackFallback(senderId){
  const job = playbackJobs.get(senderId);
  if (!job) return;
  playbackJobs.delete(senderId);
  if (job.proc) {
    job.proc.kill();
    job.proc.stdout.destroy();
  }
}

ipcMain.handle("playback-fallback-stop", e => stopPlaybackFallback(e.sender.id));
ipcMain.handle("playback-fallback", async ({ sender }, { id, input, start, duration, videoIndex, hdr, codec, tenbit, w, h, audio, software }) => {
  if (typeof input !== "string" || (!path.isAbsolute(input) && !/^https?:\/\//i.test(input)) ||
      !Number.isInteger(videoIndex) || videoIndex < 0 || !Number.isFinite(duration) ||
      !Number.isFinite(start) || start < 0 || start >= duration) throw new Error("Invalid playback source.");
  stopPlaybackFallback(sender.id);
  const job = { id, proc: null };
  playbackJobs.set(sender.id, job);
  const hw = software ? null : await hwEncoder();
  if (playbackJobs.get(sender.id) !== job || sender.isDestroyed()) return null;
  const cuda = process.platform === "win32" && hw === "h264_nvenc" && !hdr && !tenbit &&
    w <= 4096 && h <= 2160 && ["h264", "hevc", "av1", "vp9"].includes(codec);
  const vf = cuda ? "scale_cuda=w=ceil(iw/2)*2:h=ceil(ih/2)*2:format=nv12" : [
    ...(["HDR10", "HLG"].includes(hdr) ? ["zscale=t=linear:npl=100", "format=gbrpf32le", "zscale=p=bt709",
      "tonemap=tonemap=hable", "zscale=t=bt709:m=bt709:r=tv"] : []),
    "scale=w='min(4096,iw)':h='min(2160,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
  ].join(",");
  const encode = hw === "h264_nvenc" ? ["-c:v", hw, "-preset", "p3", "-tune", "ll", "-rc", "vbr", "-cq", "21",
    ...(!cuda ? ["-pix_fmt", "yuv420p"] : [])] : HW_ARGS[hw] ||
    ["-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-crf", "21", "-pix_fmt", "yuv420p"];
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error", ...netIn(input),
    ...(start ? ["-ss", String(start)] : []),
    ...(cuda ? ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"] : []), "-i", input,
    "-map", `0:${videoIndex}`, ...(audio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "192k", "-ac", "2"] : ["-an"]),
    "-sn", "-dn", "-vf", vf, ...encode, "-profile:v", "high", "-level:v", "5.2", "-bf", "0",
    "-maxrate", "24M", "-bufsize", "24M", "-force_key_frames", "expr:gte(t,n_forced*2)",
    "-t", String(duration - start + 0.2), "-avoid_negative_ts", "make_zero", "-f", "mp4",
    "-movflags", "+empty_moov+default_base_moof+frag_keyframe", "-frag_duration", "500000", "pipe:1"];
  const p = job.proc = spawn(ffmpegPath(), args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  job.chunks = p.stdout[Symbol.asyncIterator]();
  let error = "";
  p.stderr.on("data", chunk => { error = (error + chunk).slice(-2000); });
  job.done = new Promise(resolve => {
    p.once("error", e => { error = e.message; });
    p.once("close", code => resolve({ failed: code !== 0, message: error.trim().split("\n").pop() }));
  });
  return { hardware: !!hw };
});

ipcMain.handle("playback-fallback-read", async ({ sender }, id) => {
  const job = playbackJobs.get(sender.id);
  if (!job?.chunks || job.id !== id) return null;
  try {
    const { value, done } = await job.chunks.next();
    return done ? await job.done : { data: value };
  } catch {
    return await job.done;
  }
});

/* ---------- BitTorrent (TCP/UDP peers, DHT, trackers, web peers) ---------- */
let tclient = null, ttorrent = null, tserver = null;
async function torrentStop(){
  if (tserver) { try { tserver.close(); } catch {} tserver = null; }
  if (ttorrent) { const t = ttorrent; ttorrent = null; await new Promise(r => { try { t.destroy({ destroyStore: true }, () => r()); } catch { r(); } }); }
}
ipcMain.handle("torrent-stop", () => torrentStop());
ipcMain.handle("torrent-add", async (_e, src) => {
  await torrentStop();
  if (!tclient) {
    const WebTorrent = require("webtorrent");
    tclient = new WebTorrent();
    tclient.on("error", err => console.error("torrent client:", err.message));
  }
  const id = src.magnet || (src.path ? fs.readFileSync(src.path) : Buffer.from(src.data));
  return new Promise((resolve, reject) => {
    const t = tclient.add(id, { path: path.join(TMP, "torrents") }, torrent => {
      if (ttorrent !== torrent) return;
      const server = torrent.createServer();
      server.listen(0, "127.0.0.1", () => {
        tserver = server;
        const port = server.address().port;
        resolve({
          name: torrent.name, length: torrent.length,
          files: torrent.files.map((f, i) => ({ index: i, name: f.name, length: f.length, url: `http://127.0.0.1:${port}/${i}/${encodeURIComponent(f.name)}` }))
        });
      });
    });
    ttorrent = t;
    t.once("error", err => reject(new Error(err.message || String(err))));
    // Peers named in the magnet link itself (x.pe=host:port) are dialled directly.
    let hinted = [];
    try { if (src.magnet) hinted = new URL(src.magnet).searchParams.getAll("x.pe"); } catch {}
    if (hinted.length) t.once("infoHash", () => hinted.forEach(p => { try { t.addPeer(p); } catch {} }));
  });
});
ipcMain.handle("torrent-stats", () => {
  const t = ttorrent; if (!t) return null;
  return { numPeers: t.numPeers, downloadSpeed: t.downloadSpeed, progress: t.progress, length: t.length };
});

/* ---------- reading a source's tracks (works for files, links and torrents) ---------- */
function parseProbe(text){
  const res = { duration: 0, video: [], audio: [], subs: [], chapters: [] };
  const dm = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (dm) res.duration = +dm[1] * 3600 + +dm[2] * 60 + +dm[3];
  let last = null;
  for (const l of text.split(/\r?\n/)) {
    const m = l.match(/^\s*Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([^)]+)\))?: (Video|Audio|Subtitle): ([^,\s]+)(.*)$/);
    if (m) {
      const s = { index: +m[1], lang: m[2] || "und", codec: m[4], title: "", def: /\(default\)/.test(l), forced: /\(forced\)/.test(l), sdh: /\(hearing impaired\)/.test(l) };
      if (m[3] === "Audio") { const ch = l.match(/, (mono|stereo|2\.1|quad|5\.0|5\.1|6\.1|7\.1|\d+ channels)/); s.layout = ch ? ch[1] : ""; res.audio.push(s); }
      else if (m[3] === "Video") {
        if (!/attached pic/.test(l)) {
          const wh = l.match(/, (\d{2,5})x(\d{2,5})/);
          if (wh) { s.w = +wh[1]; s.h = +wh[2]; }
          s.tenbit = /p(10|12)(le|be)?\b/.test(l);
          const fr = l.match(/, ([\d.]+) fps/) || l.match(/, ([\d.]+) tbr/); if (fr) s.fps = +fr[1];
          s.transfer = /smpte2084/.test(l) ? "HDR10" : /arib-std-b67/.test(l) ? "HLG" : "";
          s.hdr = s.transfer;
          res.video.push(s);
        }
      }
      else res.subs.push(s);
      last = s; continue;
    }
    const cm = l.match(/^\s*Chapter #\d+:\d+: start ([\d.]+), end ([\d.]+)/); if (cm) { last = { start: +cm[1], end: +cm[2], title: "" }; res.chapters.push(last); continue; }
    if (/^\s*Stream #/.test(l)) { last = null; continue; }
    if (/DOVI configuration record/.test(l) && res.video.length) {
      const vs = res.video[res.video.length - 1], pm = l.match(/profile:\s*(\d+)/);
      vs.dvProfile = pm ? +pm[1] : 0;
      vs.hdr = "Dolby Vision" + (vs.hdr === "HDR10" && vs.dvProfile !== 5 ? " / HDR10" : "");
    }
    if (/Mastering Display Metadata|Content Light Level/.test(l) && res.video.length && !res.video[res.video.length - 1].hdr) res.video[res.video.length - 1].hdr = "HDR10";
    const t = l.match(/^\s{4,}title\s*:\s*(.+)$/);
    if (t && last) last.title = t[1].trim();
  }
  return res;
}
/* ---------- network inputs: keep reading through dropped connections and slow servers ---------- */
const NET_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
/* ---------- stream cache: links play through a local server that reads ahead with several connections ---------- */
let scache = null;
const streamCache = () => scache || (scache = require("./streamcache").create({ ua: NET_UA }));
// Some add-on links only answer with certain headers (a referrer, for example); names and values are checked before use.
const cleanHeaders = h => Object.fromEntries(Object.entries(h && typeof h === "object" ? h : {}).filter(([k, x]) => /^[\w-]{1,60}$/.test(k) && !/^(host|range|content-length|connection)$/i.test(k) && typeof x === "string" && /^[\t\x20-\x7e]{0,2000}$/.test(x)));
let filmId = null;   // the link that is playing, which downloads give way to
ipcMain.handle("stream-open", async (_e, url, headers) => { try { const c = streamCache(); c.closeAll(); filmId = "opening"; const r = await c.open(url, cleanHeaders(headers)); filmId = r.id; return r; } catch (e) { filmId = null; return { error: e.message }; } });
ipcMain.handle("stream-close-all", () => { filmId = null; if (scache) scache.closeAll(); });
ipcMain.handle("stream-stats", (_e, id) => scache ? scache.stats(id) : null);
const netIn = input => /^https?:/i.test(String(input || "")) ? ["-user_agent", NET_UA, "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_on_http_error", "5xx", "-reconnect_delay_max", "8", "-rw_timeout", "30000000"] : [];
/* ---------- thumbnails on the timeline ---------- */
let previews = null;
const stills = () => previews || (previews = require("./previews").create({ ffmpeg: ffmpegPath, send: m => { if (win && !win.isDestroyed()) win.webContents.send("preview", m); } }));
// Links are read through the stream cache's side door, which waits whenever the picture needs the connection.
ipcMain.handle("preview-want", (_e, o, wants) => {
  if (!o || !Array.isArray(wants)) return false;
  let input = String(o.input || "");
  if (o.stream) { if (!scache || !scache.stats(o.stream) || !/^http:\/\/127\.0\.0\.1:\d+\/s\//.test(input)) return false; scache.about(o.stream, { secs: +o.secs, single: !!o.single }); input = input.split("?")[0] + "?preview=1"; }
  else if (!path.isAbsolute(input) || !fs.existsSync(input)) return false;
  stills().want({ id: String(o.id), input, hdr: !!o.hdr }, wants.map(w => ({ t: +w.t, exact: !!w.exact, spare: !!w.spare }))); return true;
});
ipcMain.handle("preview-stop", () => { if (previews) previews.stop(); });
/* ---------- crash log: %APPDATA%/Crave/crash-log.txt ---------- */
function crashLog(msg){
  try {
    const f = path.join(app.getPath("userData"), "crash-log.txt");
    let old = ""; try { old = fs.readFileSync(f, "utf8").slice(-20000); } catch {}
    fs.writeFileSync(f, old + new Date().toISOString() + "  Crave " + VERSION + "  " + msg + "\n");
  } catch {}
}
app.on("child-process-gone", (_e, d) => { if (d.reason !== "clean-exit") crashLog(d.type + " process " + d.reason + " (exit " + d.exitCode + ")" + (d.name ? " " + d.name : "")); });
process.on("uncaughtException", err => crashLog("main error: " + (err && err.stack || err)));
process.on("unhandledRejection", err => crashLog("main promise: " + (err && err.stack || err)));
/* ---------- Home pictures: a full-size still of each video, kept on disk ---------- */
const thumbDir = () => path.join(app.getPath("userData"), "thumbs");
const thumbFile = id => path.join(thumbDir(), String(id).replace(/[^a-z0-9_-]/gi, "_").slice(0, 120) + ".jpg");
const thumbData = async f => "data:image/jpeg;base64," + (await fs.promises.readFile(f)).toString("base64");
function pruneThumbs(){
  try {
    const all = fs.readdirSync(thumbDir()).map(n => { const f = path.join(thumbDir(), n); return { f, t: fs.statSync(f).mtimeMs }; }).sort((a, b) => b.t - a.t);
    all.slice(80).forEach(x => fs.rm(x.f, { force: true }, () => {}));
  } catch {}
}
ipcMain.handle("thumb-save", async (_e, id, dataUrl) => {
  try {
    const b64 = String(dataUrl || "").split(",")[1]; if (!id || !b64) return false;
    fs.mkdirSync(thumbDir(), { recursive: true });
    await fs.promises.writeFile(thumbFile(id), Buffer.from(b64, "base64")); pruneThumbs(); return true;
  } catch { return false; }
});
const thumbJobs = new Map();
ipcMain.handle("thumb-get", async (_e, id, src, at) => {
  if (!id) return null;
  const f = thumbFile(id);
  try { if (fs.existsSync(f) && fs.statSync(f).size > 0) return await thumbData(f); } catch {}
  src = String(src || "");
  if (!src || /^(magnet:|blob:|data:)/i.test(src)) return null;
  if (!/^https?:/i.test(src) && !fs.existsSync(src)) return null;
  if (thumbJobs.has(id)) return thumbJobs.get(id);
  const still = at => new Promise(resolve => {
    try { fs.mkdirSync(thumbDir(), { recursive: true }); } catch {}
    const tmp = f + ".part.jpg";
    const p = spawn(ffmpegPath(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-ss", String(at), ...netIn(src), "-i", src,
      "-frames:v", "1", "-q:v", "2", "-y", tmp], { windowsHide: true });
    const kill = setTimeout(() => { try { p.kill(); } catch {} }, 25000);
    p.on("error", () => { clearTimeout(kill); resolve(null); });
    p.on("close", async code => {
      clearTimeout(kill);
      try { if (code === 0 && fs.statSync(tmp).size > 0) { fs.renameSync(tmp, f); pruneThumbs(); resolve(await thumbData(f)); return; } } catch {}
      fs.rm(tmp, { force: true }, () => {}); resolve(null);
    });
  });
  // a clip shorter than the asked place has no picture there, so take its first one
  const t = Math.max(0, +at || 0), job = still(t).then(u => u || (t ? still(0) : null)).finally(() => thumbJobs.delete(id));
  thumbJobs.set(id, job); return job;
});
/* ---------- appearance: Windows title bar and window colour follow the app's light/dark choice ---------- */
const themeFile = () => path.join(app.getPath("userData"), "theme.json");
// The Windows title bar follows nativeTheme, so set it from the saved choice before the window appears.
function applySavedTheme(){ try { const m = JSON.parse(fs.readFileSync(themeFile(), "utf8")).mode; require("electron").nativeTheme.themeSource = ["light", "dark", "system"].includes(m) ? m : "dark"; } catch { require("electron").nativeTheme.themeSource = "dark"; } }
function savedTheme(){ try { const m = JSON.parse(fs.readFileSync(themeFile(), "utf8")).mode; if (m === "light" || m === "system") return m === "system" ? (require("electron").nativeTheme.shouldUseDarkColors ? "dark" : "light") : m; } catch {} return "dark"; }
ipcMain.handle("set-theme", (e, m) => {
  const { nativeTheme, BrowserWindow } = require("electron");
  m = ["light", "dark", "system"].includes(m) ? m : "dark";
  nativeTheme.themeSource = m;
  try { fs.writeFileSync(themeFile(), JSON.stringify({ mode: m })); } catch {}
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) w.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#0c0b14" : "#eef1f8");
});
/* ---------- graphics card status, and keeping the PC awake while a video plays ---------- */
ipcMain.handle("gpu-info", async () => {
  const st = app.getGPUFeatureStatus() || {};
  let name = "";
  try { const g = await app.getGPUInfo("complete"); const d = (g.gpuDevice || []).find(x => x.active) || (g.gpuDevice || [])[0]; name = (d && (d.deviceString || d.description)) || (g.auxAttributes && g.auxAttributes.glRenderer) || ""; } catch {}
  return { decode: st.video_decode || "unknown", compositing: st.gpu_compositing || "unknown", name };
});
let awakeId = null;
ipcMain.handle("keep-awake", (_e, on) => {
  const { powerSaveBlocker } = require("electron");
  if (on && awakeId == null) awakeId = powerSaveBlocker.start("prevent-display-sleep");
  else if (!on && awakeId != null) { try { powerSaveBlocker.stop(awakeId); } catch {} awakeId = null; }
});
/* ---------- clip export on the graphics card: NVIDIA (NVENC), Intel (Quick Sync) or AMD (AMF), else the processor ---------- */
let hwEncP = null;
function hwEncoder(){
  if (!hwEncP) hwEncP = (async () => {
    if (process.env.CRAVE_HW_TEST) return process.env.CRAVE_HW_TEST;   // test hook: pretend a graphics card encoder exists
    for (const enc of ["h264_nvenc", "h264_qsv", "h264_amf"]) {
      const ok = await new Promise(res => {
        const p = spawn(ffmpegPath(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=640x360:r=30", "-frames:v", "5", "-c:v", enc, "-f", "null", "-"], { windowsHide: true });
        const t = setTimeout(() => { try { p.kill(); } catch {} res(false); }, 8000);
        p.on("error", () => { clearTimeout(t); res(false); }); p.on("close", c => { clearTimeout(t); res(c === 0); });
      });
      if (ok) return enc;
    }
    return null;
  })();
  return hwEncP;
}
const HW_ARGS = {
  h264_nvenc: ["-c:v", "h264_nvenc", "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", "19", "-b:v", "0", "-pix_fmt", "yuv420p"],
  h264_qsv: ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20", "-pix_fmt", "nv12"],
  h264_amf: ["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20", "-pix_fmt", "yuv420p"]
};
ipcMain.handle("probe", (_e, input) => new Promise(resolve => {
  const p = spawn(ffmpegPath(), ["-hide_banner", "-nostdin", ...netIn(input), "-i", input], { windowsHide: true });
  let err = "";
  const kill = setTimeout(() => { try { p.kill(); } catch {} }, 20000);
  p.stderr.on("data", d => { err += d; });
  p.on("error", () => { clearTimeout(kill); resolve(null); });
  p.on("close", () => { clearTimeout(kill); const r = parseProbe(err); resolve(r.video.length || r.audio.length || r.subs.length ? r : null); });
}));

/* ---------- live audio: any codec, converted on the fly from the playback position ---------- */
const astreams = new Map();
function stopAstreams(){ for (const p of astreams.values()) { try { p.kill(); } catch {} } astreams.clear(); }
ipcMain.handle("astream-start", async (e, { id, input, track, start, channels = 2, night = false, dialogue = false }) => {
  const caps = await ffSupports();
  stopAstreams();
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error"];
  if (start > 0) args.push("-ss", start.toFixed(3));
  // Sound options: keep 5.1 or fold to stereo, lift the centre (dialogue) channel, and even out loud/quiet parts.
  const surround = channels >= 6, af = [];
  af.push(`aformat=channel_layouts=${surround ? "5.1" : "stereo"}`);
  if (dialogue) af.push(surround ? "pan=5.1|FL=FL|FR=FR|FC=1.7*FC|LFE=LFE|BL=BL|BR=BR" : "dialoguenhance=enhance=2.5,aformat=channel_layouts=stereo");
  if (night) af.push("acompressor=threshold=-26dB:ratio=4:attack=5:release=250:makeup=7dB", "alimiter=limit=0.95:level=disabled");
  args.push(...(caps.burst ? pace(caps, 3, 20) : []), ...netIn(input), "-i", input, "-map", `0:a:${track}`, "-vn", "-sn", "-dn", "-af", af.join(","),
    "-c:a", "aac", "-b:a", surround ? "384k" : "192k", "-ac", surround ? "6" : "2", "-ar", "48000",
    "-f", "mp4", "-movflags", "+empty_moov+default_base_moof", "-frag_duration", "500000", "pipe:1");
  const p = spawn(ffmpegPath(), args, { windowsHide: true });
  astreams.set(id, p);
  let err = "";
  p.stderr.on("data", d => { err = (err + d).slice(-1500); });
  p.stdout.on("data", d => { if (!e.sender.isDestroyed()) e.sender.send("astream-data", id, d); });
  p.on("error", er => { if (!e.sender.isDestroyed()) e.sender.send("astream-end", id, -1, er.message); });
  p.on("close", code => { astreams.delete(id); if (!e.sender.isDestroyed()) e.sender.send("astream-end", id, code, err.trim().split("\n").pop() || ""); });
});
ipcMain.handle("astream-pause", (_e, id) => { const p = astreams.get(id); if (p) p.stdout.pause(); });
ipcMain.handle("astream-resume", (_e, id) => { const p = astreams.get(id); if (p) p.stdout.resume(); });
ipcMain.handle("astream-stop", () => stopAstreams());

/* ---------- live subtitles: text as WebVTT, picture subtitles (PGS) as raw .sup ---------- */
const sstreams = new Map();
// What the bundled ffmpeg can do: 6.1+ has a "quick start, then paced" reading option; 6.0 only has pacing.
let ffCaps = null;
function ffSupports(){
  if (!ffCaps) ffCaps = new Promise(res => {
    if (process.env.CRAVE_NO_BURST) return res({ burst: false, readrate: true });
    let out = ""; const p = spawn(ffmpegPath(), ["-hide_banner", "-h", "full"], { windowsHide: true });
    p.stdout.on("data", d => { out += d; }); p.on("error", () => res({ burst: false, readrate: false }));
    p.on("close", () => res({ burst: /readrate_initial_burst/.test(out), readrate: /-readrate\b/.test(out) }));
  });
  return ffCaps;
}
// Read pace for background readers: a quick start, then paced, so they don't fight the picture for the disk.
const pace = (caps, rate, burst) => caps.burst ? ["-readrate", String(rate), "-readrate_initial_burst", String(burst)] : caps.readrate ? ["-readrate", String(rate)] : [];
ipcMain.handle("sub-start", async (e, { id, input, track, start, dur, format }) => {
  const caps = await ffSupports();
  const job = { proc: null, stopped: false }; sstreams.set(id, job);
  // Without the built-in quick start, read the first 30 s at full speed, then continue paced from there.
  const phases = [];
  if (caps.burst || dur > 0) phases.push({ s: start, d: dur, args: pace(caps, 2, 20) });
  else phases.push({ s: start, d: 30, args: [] }, { s: start + 30, d: 0, args: pace(caps, 2, 0) });
  let err = "";
  const done = code => { sstreams.delete(id); if (!e.sender.isDestroyed()) e.sender.send("sub-end", id, code, err.trim().split("\n").pop() || ""); };
  const run = i => {
    if (job.stopped) return done(null);
    const ph = phases[i], args = ["-hide_banner", "-nostdin", "-loglevel", "error"];
    if (ph.s > 0) args.push("-ss", ph.s.toFixed(3));
    // -t before -i limits how much of the file is read from the start point (with -copyts an output -t would count from 0)
    if (ph.d > 0) args.push("-t", ph.d.toFixed(3));
    args.push("-copyts", ...ph.args, ...netIn(input), "-i", input);
    args.push("-map", `0:s:${track}`, ...(format === "sup" ? ["-c:s", "copy", "-f", "sup"] : ["-c:s", "webvtt", "-f", "webvtt"]), "pipe:1");
    const p = spawn(ffmpegPath(), args, { windowsHide: true }); job.proc = p;
    p.stderr.on("data", d => { err = (err + d).slice(-1500); });
    // later steps start a fresh WebVTT file: drop its "WEBVTT" header so it doesn't show up as a subtitle line
    let head = i > 0 && format !== "sup" ? "" : null;
    p.stdout.on("data", d => {
      if (head !== null) { head += d.toString("utf8"); const k = head.indexOf("\n\n"); if (k < 0) return; d = Buffer.from(/^\uFEFF?WEBVTT/.test(head) ? head.slice(k + 2) : head, "utf8"); head = null; if (!d.length) return; }
      if (!e.sender.isDestroyed()) e.sender.send("sub-data", id, d);
    });
    p.on("error", er => { err = er.message; });
    p.on("close", code => {
      if (code === 0 && i + 1 < phases.length && !job.stopped) {
        if (format !== "sup" && !e.sender.isDestroyed()) e.sender.send("sub-data", id, Buffer.from("\n\n"));   // close the last line before the next step
        run(i + 1);
      } else done(code);
    });
  };
  run(0);
});
ipcMain.handle("sub-stop", (_e, id) => { const j = sstreams.get(id); if (j) { j.stopped = true; try { j.proc && j.proc.kill(); } catch {} } });
ipcMain.handle("sub-stop-all", () => { for (const j of sstreams.values()) { j.stopped = true; try { j.proc && j.proc.kill(); } catch {} } sstreams.clear(); });

/* ---------- movies and shows (addons.js does the work; the screens are src/discover.js) ---------- */
// The add-on links and debrid keys are logins: the file is encrypted with Windows' own protection.
let addonsMod = null;
const titles = () => addonsMod || (addonsMod = require("./addons").create({
  file: path.join(app.getPath("userData"), "addons.dat"), agent: "Crave/" + VERSION,
  seal: s => safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from("E"), safeStorage.encryptString(s)]) : Buffer.from("P" + s),
  unseal: b => b[0] === 69 ? safeStorage.decryptString(b.subarray(1)) : b.subarray(1).toString("utf8"),
  onPart: p => { if (win && !win.isDestroyed()) win.webContents.send("discover-part", p); }
}));
ipcMain.handle("discover", (_e, name, ...args) => titles().handle(String(name), ...args));

/* ---------- downloads (downloads.js does the work; the screens are src/downloads.js) ---------- */
let dlMod = null, dlHold = false, dlAwake = null;
// A film that is playing from a link comes first: downloads stop until it has read well ahead, then use one connection. Live TV: one connection, slowly.
function dlPace(){
  if (filmId === "opening") return "hold";
  const s = filmId && scache ? scache.stats(filmId) : null;
  if (s) { if (s.full) dlHold = false; else if (s.ahead < 64 * 1048576) dlHold = true; return dlHold ? "hold" : "slow"; }
  dlHold = false; return liveMod && liveMod.state().hub ? "slow" : "";
}
// The same file again, or the version nearest to the one that was picked
async function dlRelink({ title, cloud, want, strict }){
  if (cloud) { const r = await titles().handle("cloudOpen", cloud.item, cloud.ref); return r.error ? { why: r.error } : { url: r.ok }; }
  const r = await titles().handle("streams", title.type, title.video, 0, true); if (r.error) return { why: r.error, later: 60000 };
  const s = require("./downloads").pick(r.ok.rows, want, strict);
  if (!s) return r.ok.failed.length ? { why: `${r.ok.failed.map(f => f.name).join(", ")} did not answer. Crave tries again by itself.`, later: 60000 } : strict ? null : { why: "No version of this one was found." };
  return { url: s.url, headers: cleanHeaders(s.headers), row: { res: s.res, size: s.size, file: s.file, words: [...s.hdr, ...s.audio.slice(0, 2), s.source].filter(Boolean).join(", ") } };
}
const downloads = () => dlMod || (dlMod = require("./downloads").create({
  file: path.join(app.getPath("userData"), "downloads.dat"), pictures: path.join(app.getPath("userData"), "download-pictures"), agent: NET_UA, relink: dlRelink, pace: dlPace, trash: async p => { try { await shell.trashItem(p); } catch { await fs.promises.rm(p); } },
  seal: s => safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from("E"), safeStorage.encryptString(s)]) : Buffer.from("P" + s), unseal: b => b[0] === 69 ? safeStorage.decryptString(b.subarray(1)) : b.subarray(1).toString("utf8"),
  onChange: l => { if (win && !win.isDestroyed()) win.webContents.send("downloads", l); }, onDone: d => { if (win && !win.isDestroyed()) win.webContents.send("download-done", d); },
  awake: on => { const { powerSaveBlocker: p } = require("electron"); if (on && dlAwake == null) dlAwake = p.start("prevent-app-suspension"); else if (!on && dlAwake != null) { p.stop(dlAwake); dlAwake = null; } }
}));
const dlApi = {
  list: () => downloads().list(), pause: id => downloads().pause(id), resume: id => downloads().resume(id), first: id => downloads().first(id), remove: (id, del) => downloads().remove(id, !!del),
  add: (items, folder) => downloads().add(items.map(x => (x.row ? { ...x, row: { url: x.row.url, headers: cleanHeaders(x.row.headers) } } : x)), folder),
  // the folder in use and how much room is left on its drive, looking at the nearest folder that exists
  room: async () => { const folder = readFolders().films || defaultFolder("films"); let p = folder; while (!fs.existsSync(p) && path.dirname(p) !== p) p = path.dirname(p); try { const s = await fs.promises.statfs(p); return { folder, free: s.bavail * s.bsize }; } catch { return { folder, free: null }; } },
  show: id => { const p = downloads().path(id); if (p && fs.existsSync(p)) shell.showItemInFolder(p); }
};
ipcMain.handle("downloads", async (_e, name, ...args) => { if (!Object.hasOwn(dlApi, name)) return { error: "Unknown request." }; try { return { ok: await dlApi[name](...args) }; } catch (e) { return { error: e.say || "Something went wrong. Try again." }; } });
app.whenReady().then(() => setTimeout(() => { if (!locked()) downloads().start(); }, 5000));   // carry on with what was not finished

/* ---------- live TV (livetv.js does the work; the screens are app/live/) ---------- */
let liveMod = null;
const liveTV = () => liveMod || (liveMod = require("./livetv").create({
  ffmpeg: ffmpegPath, folder: () => folderFor("clips"), encoder: hwEncoder, encoderArgs: HW_ARGS,
  onRecorded: r => { if (win && !win.isDestroyed()) win.webContents.send("live-recorded", r); },
  onLogin: (u, p) => tvShots && tvShots.login(u, p)
}));
// Screenshots taken on the Fire TV come here by themselves while Crave is open (it starts looking once the window has loaded).
let tvShots = null;
app.whenReady().then(() => {
  tvShots = require("./tvshots").create({
    stateFile: path.join(app.getPath("userData"), "tv-shots.json"), folder: () => folderFor("shots"),
    onSaved: s => { if (win && !win.isDestroyed()) win.webContents.send("tv-shot", s); }
  });
});
// A recording is finished and saved before Crave closes.
let liveClosing = null;
app.on("before-quit", e => {
  if (!liveMod || !liveMod.busy()) return;
  e.preventDefault();
  if (!liveClosing) liveClosing = Promise.race([liveMod.shutdown(), new Promise(r => setTimeout(r, 120000))]).finally(() => { liveClosing = null; liveMod = null; app.quit(); });
});

/* ---------- clips: cut a part of what's playing and save it ---------- */
let clipProc = null, clipCancelled = false;
const clipDir = () => folderFor("clips");
const assColour = hex => "&H00" + hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2);
function clipName(base, start, end, ext){
  const t = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + "-" : "") + String(m).padStart(h ? 2 : 1, "0") + "-" + String(x).padStart(2, "0"); };
  const clean = String(base || "Clip").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Clip";
  const dir = clipDir(); fs.mkdirSync(dir, { recursive: true });
  let p = path.join(dir, `${clean} ${t(start)} to ${t(end)}.${ext}`), n = 2;
  while (fs.existsSync(p)) p = path.join(dir, `${clean} ${t(start)} to ${t(end)} (${n++}).${ext}`);
  return p;
}
// Builds the ffmpeg command for one export. Kept separate so it can be retried in a simpler form.
function clipArgs(o, out, { copy, withSubs, hw }){
  const dur = Math.max(0.1, o.end - o.start);
  const lg = o.logo && o.format !== "m4a" && fs.existsSync(logoPath(o.logo.id)) ? o.logo : null;
  // -t comes after every input so it applies to the output, not to the logo
  const th = o.thumbFile && o.format !== "gif" && fs.existsSync(o.thumbFile) ? (lg ? 2 : 1) : -1;   // input index of the thumbnail
  const a = ["-hide_banner", "-nostdin", "-y", "-ss", o.start.toFixed(3), ...netIn(o.input), "-i", o.input].concat(lg ? ["-i", logoPath(lg.id)] : [], th >= 0 ? ["-i", o.thumbFile] : [], ["-t", dur.toFixed(3)]);
  // the cover picture: a second video stream marked as the attached picture
  const cover = th >= 0 ? ["-map", `${th}:v:0`, "-c:v:1", "mjpeg", "-pix_fmt:v:1", "yuvj420p", "-q:v:1", "2", "-disposition:v:1", "attached_pic"] : [];
  const audio = o.audioTrack != null && o.audioTrack >= 0 ? `0:a:${o.audioTrack}` : null;
  if (o.format === "m4a") {
    if (!audio) throw new Error("this video has no sound to save");
    if (th >= 0) return a.concat(["-map", audio, "-map", `${th}:v:0`, "-c:v", "mjpeg", "-pix_fmt", "yuvj420p", "-disposition:v:0", "attached_pic", "-sn", "-dn", "-c:a", "aac", "-b:a", "256k"], o.audioLang ? ["-metadata:s:a:0", "language=" + o.audioLang] : [], ["-movflags", "+faststart", "-progress", "pipe:1", "-nostats", out]);
    return a.concat(["-map", audio, "-vn", "-sn", "-dn", "-c:a", "aac", "-b:a", "256k"], o.audioLang ? ["-metadata:s:a:0", "language=" + o.audioLang] : [], ["-movflags", "+faststart", "-progress", "pipe:1", "-nostats", out]);
  }
  // Video filters, in order: HDR → SDR (unless keeping HDR), subtitles, look, size.
  const vf = [];
  const keepHdr = o.hdr && o.keepHdr && o.format === "mp4";
  if (o.hdr && !keepHdr) vf.push("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p");
  // crop first, so subtitles are laid out on the cropped picture
  const cr = o.crop && o.crop.w > 0 && o.crop.h > 0 ? o.crop : null;
  if (cr) vf.push(`crop=${cr.w}:${cr.h}:${cr.x}:${cr.y}`);
  let complex = null;
  if (withSubs && o.sub && o.sub.kind === "text") {
    const st = o.subStyle || {};
    const hex = c => /^#?[0-9a-f]{6}$/i.test(c || "") ? c.replace("#", "") : "ffffff";
    const alpha = op => Math.round((1 - Math.max(0, Math.min(100, op == null ? 60 : op)) / 100) * 255).toString(16).padStart(2, "0").toUpperCase();
    const style = [`FontName=${st.font || "Arial"}`, `FontSize=${st.size || 16}`, `PrimaryColour=${assColour(hex(st.color))}`, `MarginV=${Math.round(288 * (st.pos != null ? st.pos : 7) / 100)}`];
    // shots mode: keep the text inside the middle 4:5 of the frame (subtitle files are laid out on a 384-wide canvas)
    if (st.shots > 0 && st.shots < 1) { const m = Math.round(384 * (1 - st.shots) / 2); style.push(`MarginL=${m}`, `MarginR=${m}`); }
    if (st.bg === "line" || st.bg === "block" || st.bg === "band") {
      // libass draws the box in the outline colour; its alpha is inverted (00 = solid)
      style.push("BorderStyle=3", `OutlineColour=&H${alpha(st.bgOpacity)}${assColour(hex(st.bgColor)).slice(4)}`, "Outline=1.6", "Shadow=0");
    } else if (st.edge === "outline") style.push("BorderStyle=1", "OutlineColour=&H00000000", "Outline=1.4", "Shadow=0");
    else if (st.edge === "none") style.push("BorderStyle=1", "Outline=0", "Shadow=0");
    else style.push("BorderStyle=1", "OutlineColour=&H40000000", "BackColour=&H60000000", "Outline=0.8", "Shadow=0.9");
    vf.push(`subtitles=${o.subFile}:force_style='${style.join(",")}'`);
  }
  if (o.look > 0 && !keepHdr) { const k = o.look; vf.push(`eq=contrast=${(1 + 0.10 * k).toFixed(3)}:saturation=${(1 + 0.28 * k).toFixed(3)}:gamma=${(1 - 0.04 * k).toFixed(3)},unsharp=5:5:${(0.35 * k).toFixed(2)}:5:5:0`); }
  if (o.format === "gif") vf.push(`fps=${o.fps || 15}`, `scale=${o.width || 640}:-2:flags=lanczos`);
  else if (cr && o.outW && o.outH) vf.push(`scale=${o.outW}:${o.outH}:flags=lanczos`, "setsar=1");
  else if (o.height) vf.push(`scale=-2:'min(${o.height},ih)':flags=lanczos`);
  if (withSubs && o.sub && o.sub.kind === "pgs") {
    // Picture subtitles are drawn over the full-size frame, then the rest of the chain runs.
    const pre = o.hdr && !keepHdr ? vf.shift() + "," : "";
    complex = `[0:v:0]${pre ? pre.slice(0, -1) : "null"}[base];[base][0:s:${o.sub.track}]overlay=(W-w)/2:(H-h)/2+H*${((7 - ((o.subStyle && o.subStyle.pos != null) ? o.subStyle.pos : 7)) / 100).toFixed(3)}:eof_action=pass${vf.length ? "," + vf.join(",") : ""}`;
  }
  // The network logo goes on last, at its final pixel size, in the chosen corner.
  if (lg) {
    const base = complex ? complex + "[vpre]" : `[0:v:0]${vf.length ? vf.join(",") : "null"}[vpre]`;
    const m = Math.max(0, Math.round(lg.m || 0)), op = Math.max(0.05, Math.min(1, lg.opacity == null ? 1 : lg.opacity));
    // On an HDR (PQ) picture, plain white would be far too bright: map the logo to HDR reference white (203 nits).
    const pq = keepHdr && o.hdr !== "HLG" ? ",lutrgb=r='PQ':g='PQ':b='PQ'".replace(/PQ/g, "pow((0.8359375+18.8515625*pow(pow(val/255\\,2.2)*0.0203\\,0.1593017578125))/(1+18.6875*pow(pow(val/255\\,2.2)*0.0203\\,0.1593017578125))\\,78.84375)*255") : "";
    const pos = { tl: `x=${m}:y=${m}`, tr: `x=main_w-overlay_w-${m}:y=${m}`, bl: `x=${m}:y=main_h-overlay_h-${m}`, br: `x=main_w-overlay_w-${m}:y=main_h-overlay_h-${m}` }[lg.pos || "tl"];
    complex = `${base};[1:v]format=rgba,scale=${Math.max(8, Math.round(lg.w))}:-1:flags=lanczos,colorchannelmixer=aa=${op.toFixed(3)}${pq}[lg];[vpre][lg]overlay=${pos}:format=auto`;
  }
  if (o.format === "gif") {
    const chain = complex ? complex.replace(/$/, ",split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4[out]")
      : `[0:v:0]${vf.join(",")},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4[out]`;
    return a.concat(["-filter_complex", chain, "-map", "[out]", "-loop", "0", "-progress", "pipe:1", "-nostats", out]);
  }
  const args = a.slice();
  if (copy) {
    args.push("-map", "0:v:0", "-c:v:0", "copy");
    if (/hevc|h265/i.test(o.vcodec || "")) args.push("-tag:v:0", "hvc1");
  } else {
    if (complex) args.push("-filter_complex", complex + "[v]", "-map", "[v]");
    else { args.push("-map", "0:v:0"); if (vf.length) args.push("-filter:v:0", vf.join(",")); }
    if (keepHdr) args.push("-c:v", "libx265", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1",
      "-x265-params", `colorprim=bt2020:transfer=${o.hdr === "HLG" ? "arib-std-b67" : "smpte2084"}:colormatrix=bt2020nc:hdr10=1:log-level=error`);
    else if (hw && HW_ARGS[hw]) args.push(...HW_ARGS[hw]);
    else args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p");
  }
  if (audio) { args.push("-map", audio, "-c:a", "aac", "-b:a", "192k", "-ac", "2"); if (o.audioLang) args.push("-metadata:s:a:0", "language=" + o.audioLang); }
  args.push(...cover);
  args.push("-sn", "-dn", "-map_metadata", "-1", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", out);
  return args;
}
function runClip(args, dur, onProgress){
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true, cwd: TMP });
    clipProc = p;
    let err = "", buf = "";
    p.stderr.on("data", d => { err = (err + d).slice(-3000); });
    p.stdout.on("data", d => {
      buf += d; const lines = buf.split("\n"); buf = lines.pop();
      for (const l of lines) { const m = l.match(/^out_time_(?:us|ms)=(\d+)/); if (m) onProgress(Math.min(0.99, +m[1] / 1e6 / dur)); }
    });
    p.on("error", reject);
    p.on("close", code => {
      if (clipProc === p) clipProc = null;
      if (code === 0) resolve();
      else reject(new Error(clipCancelled ? "cancelled" : (err.trim().split("\n").filter(x => !/^\s*$/.test(x)).pop() || "ffmpeg stopped with code " + code)));
    });
  });
}
ipcMain.handle("clip-export", async (e, o) => {
  fs.mkdirSync(TMP, { recursive: true });
  clipCancelled = false;
  const ext = o.format === "gif" ? "gif" : o.format === "m4a" ? "m4a" : "mp4";
  const out = clipName(o.name, o.start, o.end, ext);
  const dur = Math.max(0.1, o.end - o.start);
  const send = p => { if (!e.sender.isDestroyed()) e.sender.send("clip-progress", p); };
  if (o.thumb && o.format !== "gif") {
    const b64 = String(o.thumb).split(",")[1];
    if (b64) { o.thumbFile = path.join(TMP, `clip-thumb-${Date.now()}.jpg`); fs.writeFileSync(o.thumbFile, Buffer.from(b64, "base64")); }
  }
  if (o.sub && o.sub.kind === "text") {
    o.subFile = `clip-subs-${Date.now()}.srt`;
    fs.writeFileSync(path.join(TMP, o.subFile), o.sub.srt, "utf8");
  }
  // Fast mode copies the picture without re-encoding; it falls back to a full encode if the format won't allow it.
  const attempts = [];
  const canCopy = o.mode === "fast" && o.format === "mp4" && !o.sub && !o.look && !o.height && !o.logo && !o.crop && !(o.hdr && !o.keepHdr);
  if (canCopy) attempts.push({ copy: true, withSubs: false });
  const hw = o.format === "mp4" && !(o.hdr && o.keepHdr) ? await hwEncoder() : null;
  if (hw) attempts.push({ copy: false, withSubs: !!o.sub, hw });          // graphics card first; the processor if it fails
  attempts.push({ copy: false, withSubs: !!o.sub });
  if (o.sub) attempts.push({ copy: false, withSubs: false, note: "Subtitles couldn't be added, so this clip has none." });
  let lastErr = null;
  try {
    for (const at of attempts) {
      try {
        await runClip(clipArgs(o, out, at), dur, send);
        const size = fs.statSync(out).size;
        if (size < 1024) throw new Error("the clip came out empty");
        send(1);
        let note = at.note || "";
        if (o.thumbFile && o.thumbJpg) { try { fs.copyFileSync(o.thumbFile, out.replace(/\.[^.]+$/, "") + " thumbnail.jpg"); } catch { note = (note + " The thumbnail picture couldn't be saved.").trim(); } }
        return { path: out, size, name: path.basename(out), folder: clipDir(), note, fast: !!at.copy, gpu: at.hw || "", thumb: !!o.thumbFile };
      } catch (err) {
        lastErr = err; try { fs.unlinkSync(out); } catch {}
        if (clipCancelled) throw err;
      }
    }
    throw lastErr;
  } finally {
    if (o.subFile) { try { fs.unlinkSync(path.join(TMP, o.subFile)); } catch {} }
    if (o.thumbFile) { try { fs.unlinkSync(o.thumbFile); } catch {} }
  }
});
ipcMain.handle("clip-cancel", () => { clipCancelled = true; if (clipProc) clipProc.kill(); });
ipcMain.handle("show-item", (_e, p) => { if (fs.existsSync(p)) { shell.showItemInFolder(p); return true; } return false; });
ipcMain.handle("open-item", async (_e, p) => { if (!fs.existsSync(p)) return false; await shell.openPath(p); return true; });
ipcMain.handle("open-clips-folder", () => { fs.mkdirSync(clipDir(), { recursive: true }); return shell.openPath(clipDir()); });
ipcMain.handle("items-exist", (_e, list) => list.map(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }));

/* ---------- online subtitle search (OpenSubtitles.com and SubDL) ---------- */
// Accounts are kept on this computer only; the password is encrypted with Windows' own protection.
const { safeStorage } = require("electron");
const credsFile = () => path.join(app.getPath("userData"), "subtitle-accounts.json");
function readCreds(){ try { return JSON.parse(fs.readFileSync(credsFile(), "utf8")); } catch { return {}; } }
function writeCreds(c){ fs.mkdirSync(path.dirname(credsFile()), { recursive: true }); fs.writeFileSync(credsFile(), JSON.stringify(c)); }
function osPassword(c){
  if (!c.osPass) return "";
  try { return c.osPassEnc && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(c.osPass, "base64")) : Buffer.from(c.osPass, "base64").toString("utf8"); } catch { return ""; }
}
ipcMain.handle("subs-creds-get", () => { const c = readCreds(); return { subdl: c.subdl || "", osKey: c.osKey || "", osUser: c.osUser || "", hasPass: !!c.osPass }; });
ipcMain.handle("subs-creds-set", (_e, patch) => {
  const c = readCreds();
  for (const k of ["subdl", "osKey", "osUser"]) if (k in patch) c[k] = String(patch[k] || "").trim();
  if ("osPass" in patch) {
    const p = String(patch.osPass || "");
    if (!p) { delete c.osPass; delete c.osPassEnc; }
    else if (safeStorage.isEncryptionAvailable()) { c.osPass = safeStorage.encryptString(p).toString("base64"); c.osPassEnc = true; }
    else { c.osPass = Buffer.from(p, "utf8").toString("base64"); c.osPassEnc = false; }
  }
  if ("osKey" in patch || "osUser" in patch || "osPass" in patch) osSession = null;
  writeCreds(c); return true;
});

const MOCK = process.env.CRAVE_SUBS_MOCK || "";          // test hook: a local stand-in for both services
const OS_API = MOCK ? MOCK + "/os/api/v1" : "https://api.opensubtitles.com/api/v1";
const SUBDL_API = MOCK ? MOCK + "/subdl/api/v1/subtitles" : "https://api.subdl.com/api/v1/subtitles";
const SUBDL_DL = MOCK ? MOCK + "/subdl/dl" : "https://dl.subdl.com";
const uaString = () => `Crave v${VERSION}`;
async function getJSON(url, opts = {}){
  const res = await net.fetch(url, opts);
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  if (!res.ok) {
    const msg = (body && (body.message || body.error || (body.errors && body.errors.join(", ")))) || `${res.status} ${res.statusText}`;
    const err = new Error(String(msg)); err.status = res.status; throw err;
  }
  return body;
}
// OpenSubtitles "moviehash": file size plus the 64-bit sums of the first and last 64 KB.
async function movieHash(p){
  const st = await fs.promises.stat(p); if (st.size < 131072) return null;
  const h = await fs.promises.open(p, "r");
  try {
    const a = Buffer.alloc(65536), b = Buffer.alloc(65536);
    await h.read(a, 0, 65536, 0); await h.read(b, 0, 65536, st.size - 65536);
    let sum = BigInt(st.size); const M = (1n << 64n) - 1n;
    for (const buf of [a, b]) for (let i = 0; i < 65536; i += 8) sum = (sum + buf.readBigUInt64LE(i)) & M;
    return sum.toString(16).padStart(16, "0");
  } finally { await h.close(); }
}
let osSession = null, osLoggingIn = null; // { token, base, remaining }
function osLogin(c){
  if (!c.osUser || !c.osPass) return Promise.resolve(null);
  if (osSession) return Promise.resolve(osSession);
  // searches run side by side; they share one sign-in
  if (!osLoggingIn) osLoggingIn = osLoginNow(c).finally(() => { osLoggingIn = null; });
  return osLoggingIn;
}
async function osLoginNow(c){
  const r = await getJSON(OS_API + "/login", { method: "POST", headers: { "Api-Key": c.osKey, "User-Agent": uaString(), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ username: c.osUser, password: osPassword(c) }) });
  const base = r.base_url && !MOCK ? `https://${String(r.base_url).replace(/^https?:\/\//, "")}/api/v1` : OS_API;
  osSession = { token: r.token, base, remaining: r.user && r.user.allowed_downloads };
  return osSession;
}
const osHeaders = (c, s) => Object.assign({ "Api-Key": c.osKey, "User-Agent": uaString(), Accept: "application/json" }, s ? { Authorization: "Bearer " + s.token } : {});
async function osSearch(c, q){
  let s = null; try { s = await osLogin(c); } catch (e) { osSession = null; if (e.status === 401) throw new Error("OpenSubtitles didn't accept your username or password"); }
  const params = {};
  if (q.hash) params.moviehash = q.hash;
  if (q.query) params.query = q.query.toLowerCase();
  if (q.year && !q.season) params.year = q.year;
  if (q.season) { params.season_number = q.season; params.type = "episode"; }
  if (q.episode) params.episode_number = q.episode;
  params.languages = q.lang || "en";
  params.order_by = "download_count";
  const qs = Object.keys(params).sort().map(k => `${k}=${encodeURIComponent(params[k])}`).join("&");
  const r = await getJSON(`${(s && s.base) || OS_API}/subtitles?${qs}`, { headers: osHeaders(c, s) });
  return (r.data || []).filter(d => d.attributes && d.attributes.files && d.attributes.files.length).map(d => {
    const a = d.attributes, f = a.feature_details || {};
    return { provider: "opensubtitles", id: String(a.files[0].file_id), release: a.release || a.files[0].file_name || f.title || "", file: a.files[0].file_name || "",
      lang: a.language || q.lang, downloads: a.download_count || 0, hi: !!a.hearing_impaired, exact: !!a.moviehash_match, ai: !!(a.ai_translated || a.machine_translated),
      title: f.movie_name || f.title || "", show: f.parent_title || "", year: f.year || "", season: f.season_number || null, episode: f.episode_number || null, uploader: a.uploader && a.uploader.name || "" };
  });
}
async function subdlSearch(c, q){
  const params = new URLSearchParams({ api_key: c.subdl, subs_per_page: "30", languages: (q.lang || "en").split("-")[0].toUpperCase() });
  if (q.fileName) params.set("file_name", q.fileName);
  if (q.query) params.set("film_name", q.query);
  if (q.season) { params.set("type", "tv"); params.set("season_number", q.season); if (q.episode) params.set("episode_number", q.episode); }
  else { params.set("type", "movie"); if (q.year) params.set("year", q.year); }
  const r = await getJSON(`${SUBDL_API}?${params}`, { headers: { "User-Agent": uaString(), Accept: "application/json" } });
  if (r && r.status === false) { if (/not found|no subtitles/i.test(r.error || "")) return []; throw new Error(r.error || "SubDL search failed"); }
  const t = (r.results && r.results[0]) || {};
  return (r.subtitles || []).map(sb => ({ provider: "subdl", id: sb.url, release: sb.release_name || sb.name || "", file: sb.name || "",
    lang: q.lang || "en", downloads: sb.download_count || 0, hi: !!sb.hi, exact: false, ai: false,
    title: t.name || "", year: t.year || "", season: sb.season || null, episode: sb.episode || null, uploader: sb.author || "", fullSeason: !!sb.full_season }));
}
ipcMain.handle("subs-search", async (_e, q) => {
  const c = readCreds(), jobs = [], errors = [];
  if (q.path && !q.hash) { try { q.hash = await movieHash(q.path); } catch {} }
  if (c.osKey && !q.subdlOnly) {      // automatic English fetches use SubDL only, keeping OpenSubtitles' daily downloads for you
    jobs.push(osSearch(c, q).catch(e => { errors.push("OpenSubtitles: " + e.message); return []; }));
    // a hash-only search finds exact matches even when the title guess is off
    if (q.hash && q.query) jobs.push(osSearch(c, { ...q, query: "", year: "" }).catch(() => []));
  }
  if (c.subdl) jobs.push(subdlSearch(c, q).catch(e => { errors.push("SubDL: " + e.message); return []; }));
  if (!jobs.length) return { results: [], errors: [], needsSetup: !q.subdlOnly };
  const seen = new Set(), results = [];
  for (const list of await Promise.all(jobs)) for (const r of list) { const k = r.provider + ":" + r.id; if (!seen.has(k)) { seen.add(k); results.push(r); } }
  results.sort((a, b) => (b.exact - a.exact) || (b.downloads - a.downloads));
  return { results, errors, hashed: !!q.hash, osRemaining: osSession && osSession.remaining };
});
const SUB_EXT = /\.(srt|ass|ssa|vtt|sub)$/i;
function pickFromZip(files, q){
  const names = Object.keys(files).filter(n => SUB_EXT.test(n) && files[n].length > 20);
  if (!names.length) return null;
  if (q.season && q.episode) {
    const re = new RegExp(`(s0*${q.season}[ ._-]*e0*${q.episode}\\b|\\b${q.season}x0*${q.episode}\\b)`, "i");
    const hit = names.find(n => re.test(n)); if (hit) return hit;
  }
  return names.sort((a, b) => (/\.srt$/i.test(b) - /\.srt$/i.test(a)) || files[b].length - files[a].length)[0];
}
async function subsDownloadNow({ provider, id, lang, season, episode, saveNextTo }){
  const c = readCreds();
  let name = "subtitle.srt", data = null;
  if (provider === "opensubtitles") {
    let s = null; try { s = await osLogin(c); } catch { osSession = null; }
    let r;
    try {
      r = await getJSON(`${(s && s.base) || OS_API}/download`, { method: "POST", headers: Object.assign(osHeaders(c, s), { "Content-Type": "application/json" }), body: JSON.stringify({ file_id: Number(id) || id }) });
    } catch (e) {
      if (e.status === 406 || /quota|limit|allowed/i.test(e.message)) throw new Error(`you've used today's OpenSubtitles downloads (${s ? "20 a day with your account" : "5 a day without an account; add your free account in Settings for 20"})`);
      throw e;
    }
    if (s && r.remaining != null) s.remaining = r.remaining;
    const res = await net.fetch(r.link, { headers: { "User-Agent": uaString() } });
    if (!res.ok) throw new Error("download failed (" + res.status + ")");
    data = Buffer.from(await res.arrayBuffer()); name = r.file_name || name;
    if (data[0] === 0x1f && data[1] === 0x8b) data = require("node:zlib").gunzipSync(data);
  } else if (provider === "subdl") {
    const res = await net.fetch(SUBDL_DL + (String(id).startsWith("/") ? id : "/" + id), { headers: { "User-Agent": uaString() } });
    if (!res.ok) throw new Error("download failed (" + res.status + ")");
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      const files = require("fflate").unzipSync(buf);
      const pick = pickFromZip(files, { season, episode });
      if (!pick) throw new Error("the download didn't contain a subtitle file");
      data = Buffer.from(files[pick]); name = path.basename(pick);
    } else { data = Buffer.from(buf); name = "subtitle.srt"; }
  } else throw new Error("unknown subtitle service");
  let savedTo = null;
  if (saveNextTo) {
    try {
      const dir = path.dirname(saveNextTo), base = path.basename(saveNextTo, path.extname(saveNextTo));
      const ext = (path.extname(name) || ".srt").toLowerCase(), code = (lang || "").toLowerCase().replace(/[^a-z-]/g, "");
      let target = path.join(dir, `${base}${code ? "." + code : ""}${ext}`), n = 2;
      while (fs.existsSync(target)) target = path.join(dir, `${base}${code ? "." + code : ""} (${n++})${ext}`);
      fs.writeFileSync(target, data); savedTo = target;
    } catch {}
  }
  return { name, data: new Uint8Array(data), savedTo, osRemaining: osSession && osSession.remaining };
}
ipcMain.handle("subs-download", (_e, o) => subsDownloadNow(o));

/* ---------- subtitle sync: line the subtitles up with the speech in the video ----------
   Reads a few minutes of the sound, marks where people are talking (10 ms steps), then finds the
   shift (and, for subtitles made for a different frame rate, the stretch) where the subtitle lines
   best cover the talking. */
function speechFrames(input, track, from, dur){
  return new Promise((resolve, reject) => {
    const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-ss", Math.max(0, from).toFixed(2), ...netIn(input), "-i", input, "-t", dur.toFixed(2),
      "-map", `0:a:${track || 0}`, "-vn", "-sn", "-ac", "1", "-ar", "16000", "-af", "highpass=f=200,lowpass=f=3400", "-f", "s16le", "pipe:1"];
    const p = spawn(ffmpegPath(), args, { windowsHide: true }); const parts = []; let err = "";
    p.stdout.on("data", d => parts.push(d)); p.stderr.on("data", d => { err = (err + d).slice(-800); });
    p.on("error", reject);
    p.on("close", () => {
      const buf = Buffer.concat(parts), n = Math.floor(buf.length / 2 / 160);
      if (n < 1000) return reject(new Error(err.trim().split("\n").pop() || "couldn't read the sound"));
      const db = new Float32Array(n);
      for (let f = 0; f < n; f++) { let sum = 0; for (let i = 0; i < 160; i++) { const x = buf.readInt16LE((f * 160 + i) * 2) / 32768; sum += x * x; } db[f] = 10 * Math.log10(sum / 160 + 1e-10); }
      const sorted = Array.from(db).sort((a, b) => a - b), floor = sorted[Math.floor(n * 0.2)], loud = sorted[Math.floor(n * 0.95)];
      const thr = Math.max(-55, floor + Math.max(6, (loud - floor) * 0.35));
      // talking = above the threshold, widened equally on both sides (so the estimate isn't pulled late)
      const raw = new Uint8Array(n); for (let f = 0; f < n; f++) raw[f] = db[f] > thr ? 1 : 0;
      const A = new Int8Array(n).fill(-1), W = 6;
      for (let f = 0; f < n; f++) if (raw[f]) for (let k = Math.max(0, f - W); k <= Math.min(n - 1, f + W); k++) A[k] = 1;
      resolve(A);
    });
  });
}
ipcMain.handle("subs-sync", async (_e, { input, track, from, dur, cues }) => {
  if (!input) throw new Error("this video can't be analysed");
  if (!cues || cues.length < 8) throw new Error("not enough subtitle lines loaded yet");
  const A = await speechFrames(input, track, from, dur), n = A.length, step = 0.01;
  const P = new Int32Array(n + 1); for (let i = 0; i < n; i++) P[i + 1] = P[i] + A[i];
  const score = (scale, off) => { let sc = 0;
    for (const [a, b] of cues) { let i = Math.round((a * scale + off - from) / step), j = Math.round((b * scale + off - from) / step);
      if (j <= 0 || i >= n) continue; i = Math.max(0, i); j = Math.min(n, j); sc += P[j] - P[i]; }
    return sc; };
  const centre = from + n * step / 2, results = [];
  for (const scale of [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25]) {
    const base = centre - centre * scale;          // the offset that keeps the middle of the window in place
    let best = -Infinity, bestOff = 0; const all = [];
    for (let o = -90; o <= 90; o += 0.05) { const v = score(scale, base + o); all.push(v); if (v > best) { best = v; bestOff = base + o; } }
    for (let o = bestOff - 0.06; o <= bestOff + 0.06; o += 0.01) { const v = score(scale, o); if (v > best) { best = v; bestOff = o; } }
    const mean = all.reduce((x, y) => x + y, 0) / all.length, sd = Math.sqrt(all.reduce((x, y) => x + (y - mean) ** 2, 0) / all.length) || 1;
    results.push({ scale, offset: Math.round(bestOff * 100) / 100, score: best, z: (best - mean) / sd });
  }
  results.sort((a, b) => b.score - a.score);
  let r = results[0]; const plain = results.find(x => x.scale === 1);
  if (r.scale !== 1 && r.score < plain.score * 1.06 + 20) r = plain;   // only stretch when it clearly fits better
  const speech = A.reduce((x, y) => x + (y > 0 ? 1 : 0), 0) / n;
  return { offset: r.offset, scale: r.scale, z: Math.round(r.z * 10) / 10, confident: r.z >= 4.5 && speech > 0.08 && speech < 0.92, speech: Math.round(speech * 100) };
});
// The OpenSubtitles hash of a streamed file, from two small range requests (first and last 64 KB).
async function urlMovieHash(u){
  const get = async range => {
    const r = await fetch(u, { headers: { Range: range, "User-Agent": NET_UA }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (r.status !== 206) throw new Error("no range support (" + r.status + ")");
    const total = +String(r.headers.get("content-range") || "").split("/")[1] || 0;
    return { buf: Buffer.from(await r.arrayBuffer()), total };
  };
  const a = await get("bytes=0-65535"), size = a.total;
  if (!size || size < 131072 || a.buf.length < 65536) return null;
  const b = await get(`bytes=${size - 65536}-${size - 1}`);
  if (b.buf.length < 65536) return null;
  let sum = BigInt(size); const M = (1n << 64n) - 1n;
  for (const buf of [a.buf, b.buf]) for (let i = 0; i < 65536; i += 8) sum = (sum + buf.readBigUInt64LE(i)) & M;
  return sum.toString(16).padStart(16, "0");
}
// English subtitles for whatever is playing, with no questions asked:
// 1. identify the video by its hash on OpenSubtitles (searching is free) to learn the show, season and episode,
// 2. get them from SubDL (no daily limit) using that, or the file name,
// 3. only if SubDL has nothing, use the exact OpenSubtitles match (1 of the daily downloads).
const simpleWords = t => String(t || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 2 && !/^(the|and)$/.test(w));
ipcMain.handle("subs-auto-en", async (_e, { input, fileName, guess = {}, saveNextTo }) => {
  const c = readCreds(), log = [];
  if (!c.subdl && !c.osKey) return { none: true, reason: "no subtitle accounts" };
  let hash = null;
  try { hash = /^https?:/i.test(input) ? await urlMovieHash(input) : input ? await movieHash(input) : null; } catch (e) { log.push("hash: " + e.message); }
  let id = null, exact = [];
  if (hash && c.osKey) {
    try {
      exact = (await osSearch(c, { hash, lang: "en" })).filter(x => x.exact && !x.ai);
      const f = exact[0];
      if (f) id = { title: f.show || f.title, year: f.year, season: f.season || "", episode: f.episode || "" };
    } catch (e) { log.push("OpenSubtitles: " + e.message); }
  }
  const tries = [];
  if (id && id.title) tries.push({ query: id.title, year: id.year, season: id.season, episode: id.episode, lang: "en" });
  if (guess.title && (guess.season || guess.year)) tries.push({ query: guess.title, year: guess.year, season: guess.season || "", episode: guess.episode || "", lang: "en" });
  if (fileName) tries.push({ fileName, lang: "en", strict: true });
  if (c.subdl) for (const q of tries) {
    try {
      let hits = (await subdlSearch(c, q)).filter(x => !x.ai);
      const ep = q.episode || (id && id.episode);
      if (ep) hits = hits.filter(x => !x.episode || +x.episode === +ep);
      if (q.strict && guess.title) { const want = simpleWords(guess.title); hits = hits.filter(x => !want.length || simpleWords(x.title + " " + x.release).some(w => want.includes(w))); }
      // prefer subtitles made for this release (same group, source and resolution as the video's file name)
      const tok = x => new Set(String(x || "").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !/^(the|and|mkv|mp4|srt)$/.test(w)));
      const mine = tok(fileName || ""), fit = x => { let k = 0; for (const w of tok(x.release)) if (mine.has(w)) k++; return k; };
      hits.sort((a, b) => (fit(b) - fit(a)) || (+a.hi - +b.hi) || (+a.fullSeason - +b.fullSeason) || (b.downloads - a.downloads));
      if (!hits.length) continue;
      const x = hits[0];
      const d = await subsDownloadNow({ provider: "subdl", id: x.id, lang: "en", season: x.season || q.season || (id && id.season), episode: x.episode || ep, saveNextTo });
      return { ...d, source: "SubDL", release: x.release || x.title, identified: id };
    } catch (e) { log.push("SubDL: " + e.message); }
  }
  if (exact.length) {
    try { const d = await subsDownloadNow({ provider: "opensubtitles", id: exact[0].id, lang: "en", saveNextTo }); return { ...d, source: "OpenSubtitles (exact match)", release: exact[0].release, identified: id }; }
    catch (e) { log.push("OpenSubtitles download: " + e.message); }
  }
  return { none: true, identified: id, reason: log.join("; ") || "no English subtitles found" };
});
// Subtitle files next to the video (Movie.srt, Movie.en.srt, Subs/…), like VLC.
ipcMain.handle("sidecar-subs", async (_e, videoPath) => {
  try {
    const dir = path.dirname(videoPath), base = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
    const found = [];
    const scan = (d, any) => { for (const n of fs.readdirSync(d)) { if (!SUB_EXT.test(n) || /\.sub$/i.test(n)) continue; if (any || n.toLowerCase().startsWith(base)) found.push(path.join(d, n)); } };
    scan(dir, false);
    for (const sub of ["Subs", "Subtitles", "subs", "subtitles"]) { const d = path.join(dir, sub); if (fs.existsSync(d) && fs.statSync(d).isDirectory()) scan(d, true); }
    return [...new Set(found)].slice(0, 12).filter(p => fs.statSync(p).size < 5e6).map(p => ({ name: path.basename(p), data: new Uint8Array(fs.readFileSync(p)) }));
  } catch { return []; }
});

/* ---------- network logos (the company's own logo files, used as watermarks) ---------- */
const logoDir = () => path.join(app.getPath("userData"), "logos");
const logoIndex = () => path.join(logoDir(), "logos.json");
function readLogos(){ try { return JSON.parse(fs.readFileSync(logoIndex(), "utf8")); } catch { return []; } }
function writeLogos(list){ fs.mkdirSync(logoDir(), { recursive: true }); fs.writeFileSync(logoIndex(), JSON.stringify(list, null, 1)); }
const logoPath = id => path.join(logoDir(), `${String(id).replace(/[^a-z0-9-]/gi, "")}.png`);
ipcMain.handle("logos-list", () => readLogos().filter(l => fs.existsSync(logoPath(l.id))).map(l => ({ ...l, url: pathToFileURL(logoPath(l.id)).href + "?v=" + (l.v || 0) })));
ipcMain.handle("logos-add", (_e, { name, png, w, h }) => {
  const id = "lg" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  fs.mkdirSync(logoDir(), { recursive: true });
  fs.writeFileSync(logoPath(id), Buffer.from(png));
  const list = readLogos(); list.push({ id, name: String(name || "Logo").slice(0, 60), w, h, v: 1 }); writeLogos(list);
  return id;
});
ipcMain.handle("logos-rename", (_e, { id, name }) => { const list = readLogos(); const l = list.find(x => x.id === id); if (l) { l.name = String(name || l.name).slice(0, 60); writeLogos(list); } return true; });
ipcMain.handle("logos-remove", (_e, id) => { writeLogos(readLogos().filter(x => x.id !== id)); try { fs.unlinkSync(logoPath(id)); } catch {} return true; });

/* ---------- who may use this copy ---------- */
// Only real installs ask for a code, so working on Crave with npm start needs none. CRAVE_PC points a dev build at a test site.
let accessMod = null;
function access(){
  return accessMod || (accessMod = require("./access").create({
    file: path.join(app.getPath("userData"), "access.dat"),
    seal: s => safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from("E"), safeStorage.encryptString(s)]) : Buffer.from("P" + s),
    unseal: b => b[0] === 69 ? safeStorage.decryptString(b.subarray(1)) : b.subarray(1).toString("utf8")
  }));
}
function locked(){ return (app.isPackaged || !!process.env.CRAVE_PC) && !access().open(); }
ipcMain.handle("enter-code", async (_e, code) => { const r = await access().enter(code); if (r.ok) { checkUpdates(); downloads().start(); } return r; });
// Asked shortly after opening. Someone removed while watching is not cut off; the lock shows the next time Crave opens.
app.whenReady().then(() => setTimeout(async () => { if (!locked() && accessMod && await access().check() && win && !win.isDestroyed()) win.webContents.reload(); }, 1500));

/* ---------- self-updating, through Crave's own site ---------- */
// Most updates are only Crave's own code (codeupdate.js). The installer's updater is asked when a new installer is needed or the site has no such package.
const PORTABLE = !!process.env.PORTABLE_EXECUTABLE_DIR;
let updState = { state: "idle", current: VERSION };
function setUpd(s){ updState = { ...updState, ...s, current: VERSION }; if (win && !win.isDestroyed()) win.webContents.send("update", updState); }
let autoUpdater = null, codeMod = null, wants = null;   // wants: the version that needs a new installer
const RELEASES = "https://github.com/aduseii/player/releases/latest";
const code = () => codeMod || (BOOT && (app.isPackaged || process.env.CRAVE_PC) ? codeMod = require("./codeupdate").create({ boot: BOOT, version: VERSION, site: access().site, headers: () => access().headers(), say: setUpd }) : null);
function initUpdater(){
  // Only real installs update themselves. CRAVE_UPDATE_TEST lets a dev build try it against a test server.
  if (!app.isPackaged && !process.env.CRAVE_UPDATE_TEST && !process.env.CRAVE_PC) return;
  setTimeout(checkUpdates, 5000);
  setInterval(checkUpdates, 6 * 60 * 60 * 1000);
  if (!app.isPackaged && !process.env.CRAVE_UPDATE_TEST) return;
  try {
    const eu = require("electron-updater");
    // Test mode always exercises the Windows (NSIS) updater, whatever machine it runs on.
    autoUpdater = process.env.CRAVE_UPDATE_TEST ? new eu.NsisUpdater() : eu.autoUpdater;
  } catch (e) { console.error("updater unavailable", e); return; }
  if (process.env.CRAVE_UPDATE_TEST) { autoUpdater.forceDevUpdateConfig = true; autoUpdater.updateConfigPath = process.env.CRAVE_UPDATE_TEST; }
  autoUpdater.autoDownload = !PORTABLE;          // the portable exe can't replace itself; it offers a download link
  autoUpdater.autoInstallOnAppQuit = true;      // a downloaded update also installs next time Crave closes
  autoUpdater.logger = null;
  autoUpdater.on("checking-for-update", () => setUpd({ state: "checking" }));
  autoUpdater.on("update-not-available", () => setUpd({ state: "current", checkedAt: Date.now() }));
  autoUpdater.on("update-available", info => setUpd({ state: PORTABLE ? "manual" : "downloading", version: info.version, percent: 0, url: access().site }));
  autoUpdater.on("download-progress", p => setUpd({ state: "downloading", percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", info => setUpd({ state: "ready", version: info.version }));
  autoUpdater.on("error", err => setUpd(wants ? { state: "manual", version: wants, url: RELEASES } : { state: "error", error: String(err && err.message || err).split("\n")[0].slice(0, 200) }));
}
async function checkUpdates(){
  if (locked()) return;
  const c = code(); wants = null;
  if (c) {
    if (updState.state !== "ready") setUpd({ state: "checking" });
    const r = await c.check();
    if (r.is === "ready") return setUpd({ state: "ready", version: r.version });
    if (r.is === "current") return setUpd({ state: "current", checkedAt: Date.now() });
    if (r.is === "failed") return setUpd({ state: "error", error: r.error });
    if (r.is === "shell") { wants = r.version; if (!autoUpdater) return setUpd({ state: "manual", version: wants, url: RELEASES }); }
  }
  if (!autoUpdater) return setUpd({ state: "unavailable" });
  autoUpdater.requestHeaders = access().headers();   // the updater drops this when the site sends it on to the file itself
  await autoUpdater.checkForUpdates().catch(() => {});
}
ipcMain.handle("update-state", () => { if (BOOT) BOOT.good(); return updState; });   // the page asks this once it is up
ipcMain.handle("update-check", async () => {
  if (!autoUpdater && !code()) return setUpd({ state: "unavailable" });
  await checkUpdates();
});
ipcMain.handle("update-install", async () => { if (updState.state !== "ready") return; if (liveMod) await liveMod.shutdown(); if (codeMod && codeMod.ready()) { app.relaunch(BOOT.portable()); return app.quit(); } setImmediate(() => autoUpdater.quitAndInstall(true, true)); });
ipcMain.handle("open-external", (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
app.whenReady().then(initUpdater);

/* ---------- shutdown ---------- */
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => {
  try { if (previews) previews.stop(); } catch {}
  try { if (dlMod) dlMod.close(); } catch {}
  try { if (scache) scache.shutdown(); } catch {}
  try { if (liveMod) liveMod.stop(); } catch {}
  try { if (tvShots) tvShots.stop(); } catch {}
  try { stopAstreams(); for (const j of sstreams.values()) { j.stopped = true; if (j.proc) j.proc.kill(); } } catch {}
  try { if (clipProc) { clipCancelled = true; clipProc.kill(); } } catch {}
  for (const id of playbackJobs.keys()) stopPlaybackFallback(id);
  try { if (ffProc) ffProc.kill(); } catch {}
  try { if (tclient) tclient.destroy(); } catch {}
  for (const h of fds.values()) h.close().catch(() => {});
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});
