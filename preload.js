// The small, safe surface the player page gets inside the desktop app (window.craveNative).
const { contextBridge, ipcRenderer, webUtils } = require("electron");

let progressCb = null;
ipcRenderer.on("convert-progress", (_e, p) => { if (progressCb) progressCb(p); });

contextBridge.exposeInMainWorld("craveNative", {
  desktop: true,
  pathFor: f => { try { return webUtils.getPathForFile(f) || null; } catch { return null; } },
  read: (p, a, b) => ipcRenderer.invoke("read", p, a, b),
  statPath: p => ipcRenderer.invoke("stat-path", p),
  convertAudio: (opts, onProgress) => {
    progressCb = onProgress;
    return ipcRenderer.invoke("convert-audio", opts).finally(() => { progressCb = null; });
  },
  cancelConvert: () => ipcRenderer.invoke("convert-cancel"),
  torrentAdd: src => ipcRenderer.invoke("torrent-add", src),
  torrentStats: () => ipcRenderer.invoke("torrent-stats"),
  torrentStop: () => ipcRenderer.invoke("torrent-stop"),
  openShotsFolder: () => ipcRenderer.invoke("open-shots-folder"),
  foldersGet: () => ipcRenderer.invoke("folders-get"),
  thumbSave: (id, dataUrl) => ipcRenderer.invoke("thumb-save", id, dataUrl),
  thumbGet: (id, src, at) => ipcRenderer.invoke("thumb-get", id, src, at),
  logosList: () => ipcRenderer.invoke("logos-list"),
  logosAdd: o => ipcRenderer.invoke("logos-add", o),
  logosRename: o => ipcRenderer.invoke("logos-rename", o),
  logosRemove: id => ipcRenderer.invoke("logos-remove", id),
  folderChoose: kind => ipcRenderer.invoke("folder-choose", kind),
  folderReset: kind => ipcRenderer.invoke("folder-reset", kind),
  folderOpen: kind => ipcRenderer.invoke("folder-open", kind),
  onOpen: cb => ipcRenderer.on("open", (_e, items) => cb(items)),
  onSaved: cb => ipcRenderer.on("saved", (_e, p) => cb(p)),
  updateState: () => ipcRenderer.invoke("update-state"),
  checkForUpdates: () => ipcRenderer.invoke("update-check"),
  installUpdate: () => ipcRenderer.invoke("update-install"),
  openExternal: url => ipcRenderer.invoke("open-external", url),
  onUpdate: cb => ipcRenderer.on("update", (_e, s) => cb(s)),
  playbackFallback: opts => ipcRenderer.invoke("playback-fallback", opts),
  readPlaybackFallback: id => ipcRenderer.invoke("playback-fallback-read", id),
  stopPlaybackFallback: () => ipcRenderer.invoke("playback-fallback-stop"),
  probe: input => ipcRenderer.invoke("probe", input),
  astreamStart: opts => ipcRenderer.invoke("astream-start", opts),
  astreamPause: id => ipcRenderer.invoke("astream-pause", id),
  astreamResume: id => ipcRenderer.invoke("astream-resume", id),
  astreamStop: () => ipcRenderer.invoke("astream-stop"),
  onAstreamData: cb => ipcRenderer.on("astream-data", (_e, id, d) => cb(id, d)),
  onAstreamEnd: cb => ipcRenderer.on("astream-end", (_e, id, code, msg) => cb(id, code, msg)),
  subStart: opts => ipcRenderer.invoke("sub-start", opts),
  subStop: id => ipcRenderer.invoke("sub-stop", id),
  subStopAll: () => ipcRenderer.invoke("sub-stop-all"),
  onSubData: cb => ipcRenderer.on("sub-data", (_e, id, d) => cb(id, d)),
  onSubEnd: cb => ipcRenderer.on("sub-end", (_e, id, code, msg) => cb(id, code, msg)),
  clipExport: (opts, onProgress) => {
    const h = (_e, p) => onProgress && onProgress(p);
    ipcRenderer.on("clip-progress", h);
    return ipcRenderer.invoke("clip-export", opts).finally(() => ipcRenderer.removeListener("clip-progress", h));
  },
  discover: (name, ...args) => ipcRenderer.invoke("discover", name, ...args),
  onDiscoverPart: cb => ipcRenderer.on("discover-part", (_e, p) => cb(p)),
  live: true,
  onLiveRecorded: cb => ipcRenderer.on("live-recorded", (_e, r) => cb(r)),
  onTvShot: cb => ipcRenderer.on("tv-shot", (_e, s) => cb(s)),
  clipCancel: () => ipcRenderer.invoke("clip-cancel"),
  showItem: p => ipcRenderer.invoke("show-item", p),
  openItem: p => ipcRenderer.invoke("open-item", p),
  openClipsFolder: () => ipcRenderer.invoke("open-clips-folder"),
  itemsExist: list => ipcRenderer.invoke("items-exist", list),
  subsCredsGet: () => ipcRenderer.invoke("subs-creds-get"),
  subsCredsSet: patch => ipcRenderer.invoke("subs-creds-set", patch),
  subsSearch: q => ipcRenderer.invoke("subs-search", q),
  subsDownload: o => ipcRenderer.invoke("subs-download", o),
  gpuInfo: () => ipcRenderer.invoke("gpu-info"),
  keepAwake: on => ipcRenderer.invoke("keep-awake", on),
  streamOpen: (u, headers) => ipcRenderer.invoke("stream-open", u, headers),
  streamCloseAll: () => ipcRenderer.invoke("stream-close-all"),
  streamStats: id => ipcRenderer.invoke("stream-stats", id),
  previewWant: (o, wants) => ipcRenderer.invoke("preview-want", o, wants),
  previewStop: () => ipcRenderer.invoke("preview-stop"),
  onPreview: cb => ipcRenderer.on("preview", (_e, m) => cb(m)),
  setTheme: m => ipcRenderer.invoke("set-theme", m),
  subsSync: o => ipcRenderer.invoke("subs-sync", o),
  subsAutoEn: o => ipcRenderer.invoke("subs-auto-en", o),
  sidecarSubs: p => ipcRenderer.invoke("sidecar-subs", p)
});
