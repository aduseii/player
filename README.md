# Crave

Crave is a video player for links, HLS/DASH streams, torrents and files on your computer, with built-in subtitle detection, audio fixing, marks and screenshots.

## How updates work

Installed copies look for a new version on launch and every six hours, get it quietly, and show **"Crave x.y.z is ready · Restart now"**. They only ask `crave-live-tv.vercel.app/pc`, which wants the password's pass, so this repository can be private. There are two kinds of update:

**Crave's own code (nearly every update).** A signed package of about 500 KB, kept in aduseii/crave-live-tv. No installer, no GitHub key.

1. Raise `"version"` in `package.json` (and `package-lock.json`), leave `"shell"` as it is, commit and push to main. GitHub builds nothing.
2. `git fetch --tags`, then `CRAVE_PC_KEY=<path of crave-pc-update-key.pem> node scripts/release-code.js ../crave-live-tv`. The key is in the project files' secrets folder; never put it in a repository.
3. Commit and push crave-live-tv. PCs pick it up within six hours, or when Crave is opened.

`boot.js` starts the newest package from `%APPDATA%\Crave\code`. One that fails to start, or shows no page within 45 seconds, is put aside by itself and the version before it runs again (noted in `crash-log.txt`).

**A new installer (rare).** Needed when Electron, another installed package, FFmpeg, `boot.js`, the fonts or other files in `app/vendor`, or the installer itself changes; `release-code.js` refuses most of those. Set `"shell"` to the new `"version"`, push to main, and GitHub builds it in about 5 to 10 minutes (**Actions** tab). Then run steps 2 and 3 as well. While this repository is private and the site has no `RELEASES_KEY`, PCs cannot fetch an installer themselves: they show a Download button that leads to the **Releases** page here, for the owner, signed in to GitHub.

If a build fails, open it in the Actions tab; the red step shows what went wrong.

## Building on your own computer (optional)

You need [Node.js](https://nodejs.org) 20 or newer.

1. Run `npm install` in this folder.
2. With 7-Zip on your PATH, run `pwsh -File scripts/install-ffmpeg.ps1` to install the same verified Windows FFmpeg build used for releases.
3. Run `npm run dist:win`. The installer appears in `dist`. To try the app without building, run `npm start`.

## Where things live

- `src/crave.html` is the player itself, the same page as the web version. Almost every feature is in this file.
- `scripts/prepare.js` turns it into `app/index.html`, swapping online libraries for local copies so the app works offline.
- `main.js` runs the window, local file server, bundled ffmpeg, torrent engine, screenshot saving and updates.
- `livetv.js` is the live TV engine: one connection to the provider, playback, and recording. `scripts/test-live.js` checks it, and the release build runs that before publishing.
- `addons.js` is the engine for Movies & shows: it speaks the Stremio add-on protocol to the add-ons you add, and lists the files in your own Real-Debrid or TorBox account. `streams.js` reads, merges, filters and sorts what they find. `src/discover.js` and `src/discover.css` are the screens. `scripts/test-addons.js` checks the engine against pretend add-ons (`scripts/mock-addons.js`), and the release build runs it.
- `tvshots.js` collects screenshots taken on the Fire TV over the home network while Crave is open. The TV's half is `Shots.java` in aduseii/crave-live-tv; `player/test/shots.js` there checks both together.
- `access.js` and `src/lock.html` ask for the password the first time an installed copy opens. It is checked by aduseii/crave-live-tv (`web/server/password.js`), where the owner chooses it. A site that is down locks nobody out. `npm start` asks for nothing.
- `boot.js` starts Crave, `codeupdate.js` fetches and checks updates of its code, `scripts/release-code.js` makes them.
- `live/` holds the Live TV screens, built from `player/` in aduseii/crave-live-tv. Change them there, then copy the build here.
- `preload.js` is the small bridge the page uses to reach those (`window.craveNative`).
- `build/icon.ico` and `build/icon.png` are the app icon; replace both to change it.
- `scripts/after-pack.js` stamps the icon and version details into `Crave.exe`.
- `.github/workflows/release.yml` is the automatic build.

## Notes

- Movies & shows comes with no sources, only Cinemeta (Stremio's public list of titles). Your add-on links and debrid keys are kept in `%APPDATA%\Crave\addons.dat`, encrypted by Windows for your account; the page and the library never hold them, so a saved film finds a fresh link each time it is resumed.
- The installer isn't code-signed, so Windows SmartScreen warns on first install ("More info → Run anyway"). Updates install without that prompt.
- The portable exe updates Crave's own code too, but shows a download link when a new installer is needed.
- Screenshots save to `Pictures\Crave` and clips to `Videos\Crave Clips` (both changeable in Settings).
- Screenshots from the Fire TV save to the same folder. Both must be signed in to the same IPTV line and on the same network. Crave keeps a key made from the login (`tv-shots.json`), never the login itself.
- Live TV recordings save to the clips folder. While recording, the file ends in `(recording).ts`; it becomes an MP4 when you stop. Your IPTV login stays on this computer.
- Network logos you add in Settings are stored as PNG files in `%APPDATA%\Crave\logos`. Crave ships no logos of its own. Torrent downloads are temporary and cleared when Crave closes.
- HDR video (HDR10, HLG, Dolby Vision) plays in true HDR when Windows HDR is on. HDR mode (Natural / Vivid) is a live GPU enhancement for standard videos; on PCs without GPU acceleration it uses a lighter filter.
- The Windows app tries its built-in decoder first. Its compatibility decoder streams H.264/AAC into a bounded memory buffer for local files, direct links and torrents with a known duration. Seeking outside that buffer restarts decoding near the requested position. HDR10 and HLG are tone-mapped to SDR in this mode.
- Direct links with byte-range support use a 256 MiB RAM cache budget for recent and upcoming video data. Crave retries interrupted range downloads and re-resolves expired redirects when the original link still works.
- Crave bundles the [Gyan FFmpeg 9.1 full Windows build](https://github.com/GyanD/codexffmpeg/releases/tag/9.1), built from [FFmpeg source](https://github.com/FFmpeg/FFmpeg/commit/74e4393595). Its GPL license ships beside it as `ffmpeg-LICENSE.txt`.
