# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Vapor** is a cross-platform desktop IPTV player built with Electron (main process) + Angular (renderer). It streams live TV, VOD, series, and radio via a built-in FFmpeg proxy server, with SQLite for data persistence.

## Commands

### Development

```bash
# Start Electron app (compiles TS then launches)
npm run dev          # or: npm start

# Angular dev server (hot reload on :4200, Electron detects and loads it)
npm run dev:ng       # run from repo root, serves angular/ on :4200
```

### Building

```bash
# Compile Electron main process only
npm run electron:build    # tsc → dist-electron/

# Build Angular renderer only
npm run build:renderer    # ng build + copy to renderer/

# Full distributable builds
npm run dist:win
npm run dist:linux
npm run dist:mac
```

### Native Module Rebuild

better-sqlite3 13 ships Node-API prebuilds and does not need an Electron ABI rebuild. To refresh its installation:

```bash
npm run rebuild    # npm rebuild better-sqlite3
```

### Angular (from angular/ directory or via npm scripts)

```bash
cd angular && npx ng serve          # dev server
cd angular && npx ng build          # production build
cd angular && npx ng test           # unit tests (Vitest)
cd angular && npx ng generate ...   # scaffolding
```

## Architecture

### Process Separation (Electron)

```
electron/main.ts          ← Electron main process
electron/preload.ts       ← IPC bridge (contextIsolation)
angular/src/              ← Renderer process (Angular SPA)
electron/util/
  proxy-server.ts         ← loopback HTTP server on a dynamic port (FFmpeg, playlists)
  catalogue-worker.ts     ← SQLite catalogue/import/refresh + EPG processing
  catalogue-worker-client.ts ← Main-process RPC bridge to the worker
  file-storage.ts         ← User data persistence to userData/
```

### IPC Communication

The renderer talks to main via `window.electronAPI` (exposed in `preload.ts`). All IPC handlers are registered in `electron/main.ts`. New IPC channels must be:
1. Added as an `ipcMain.handle(...)` in `main.ts`
2. Exposed via `contextBridge.exposeInMainWorld(...)` in `preload.ts`
3. Declared in `angular/src/types/electron.d.ts`

### Proxy Server

Use `window.electronAPI.proxyBase` for the loopback address and per-launch session path. Never log the base URL or provider URLs.

`electron/util/proxy-server.ts` is a local HTTP server that:
- `/stream?url=&seek=` — spawns FFmpeg to transcode and pipe to response. Also plays **downloaded
  files** Chromium cannot decode itself (see `/local-file`) when `url` is an absolute path; those use
  `getLocalFileFlags` instead of `getFlags`, because the streaming flags carry HTTP-only
  `-reconnect*` options that abort on a local input
- `/local-file?path=` — serves a downloaded video from disk as-is, with HTTP byte ranges (206), for
  files `readMediaHeader()` accepts. `<video>` decodes it natively and seeks by requesting another
  range — no FFmpeg, no restart. Rejects anything outside the Downloads folder
- `/duration?url=` — probes duration via FFmpeg, caches results (remote streams only — local files
  use the `probe-local-duration` IPC, see Downloads)
- `/playlist?url=&name=` — downloads M3U playlist
- `/upload-playlist` — receives multipart file upload
- `/localPlaylist?name=` — returns a saved local playlist
- `/local-image?path=` — serves a downloaded video's poster from disk (rejects anything outside
  the Downloads folder). The renderer runs from `file://`, so it cannot load local images directly
- `/kill-ffmpeg` — terminates active FFmpeg process

Install FFmpeg separately for development, tests and playback. The app checks PATH and common installation directories at startup.

### Database (SQLite)

Database lives at `{userData}/app.db`. Schema and bulk operations are managed in `electron/util/catalogue-worker.ts` via `better-sqlite3`, with WAL enabled. `main.ts` forwards catalogue IPC through `CatalogueWorker`; its small background-settings operations use a separate connection. The worker handles FTS5 trigram indexing and preserves stable channel IDs and user progress during incremental refreshes:
- `playlists` — IPTV sources (URL, host, credentials, or local file flag)
- `channels` — full channel metadata with FK to playlists; indexed on `(playlistId, type)` and `(playlistId, type, category)`
- `settings` — key/value app config (PIN, default playlist)

### Downloads (offline viewing)

`electron/util/downloads.ts` downloads a VOD or series episode to
`{userData}/Downloads/<YYYY-MM-DD>/` and the **Downloads** page
(`angular/src/app/pages/downloads/`, route `/downloads`) plays them back offline. Nothing about
downloads is stored in SQLite — the page reads the folders off disk.

- Entry points, all through the usual Enter → options list: a movie on the Movies grid, a whole show
  on the Series grid, and — inside the fullscreen series dialog — a season (seasons column) or a
  single episode (episode list). The series dialog does not own that logic: the page passes an
  `onOptions` callback in through `SeriesInfoDialogData`, which keeps the option lists together in
  `series.ts` and avoids an import cycle with `DialogService`.
- Anything that opens a popup over the series dialog must gate its `_canInput` flag first —
  `buttonPressed$` is global, so otherwise both dialogs act on the same press.

- **Two attempts per item**: a raw HTTP byte copy first (Node `http`/`https`, follows the provider's
  302 to its tokenized origin, needs a `User-Agent` or the host answers 403), then an FFmpeg
  `-c copy` remux into `.mkv` if that fails. Only then is the item reported as failed.
- Its FFmpeg child is tracked separately from the proxy server's `currentFfmpeg`, so playing a video
  cannot kill a running download and cancelling a download cannot kill playback.
- Each video gets an optional sidecar `<name>.json` (title, poster, duration, resume position,
  season/episode). It is only an optimisation: any video file dropped into a folder under
  `Downloads/` is listed using its filename, with the shared not-found placeholder image, and its
  duration and `directPlay` are read from its header on first play (`local-media-info`) and saved
  into a new sidecar. `probe-local-duration` is only the fallback for a header that can't be read.
- Downloads run behind a blocking modal (`components/download-dialog/`); cancelling asks for
  confirmation, then deletes the in-flight `.part` file while keeping finished episodes.
- **Playback is direct when it can be.** `electron/util/media-header.ts` reads the container header
  in-process (MP4/MOV box tree, Matroska/WebM EBML) for codecs and duration: mp4/mov/mkv/webm
  holding H.264/VP8/VP9/AV1 with AAC/MP3/Opus/Vorbis/FLAC can play directly. The answer goes into
  the sidecar as `directPlay` when a download or recording finishes; the page asks
  `local-media-info`, which answers from the sidecar, or reads the header once and saves it. Those
  set `IChannel.directPlay`, and the player loads `/local-file` instead of `/stream`: `seekOffset`
  stays 0 and `seekTo` just sets `video.currentTime`. Everything else (HEVC, AC3/E-AC3/DTS/MP2
  audio, AVI) still transcodes through `/stream`. AC3 especially must not go direct — Chromium plays
  the picture and silently drops the audio, with no error.
- IPC: `download-vod`, `cancel-download`, `list-downloads`, `get-downloads-count`,
  `delete-download`, `save-download-progress`, `probe-local-duration`, `local-media-info`,
  `open-downloads-folder`, plus `download-progress` — the one main→renderer push channel
  (`webContents.send`).

### Live recording

`electron/util/recording.ts` records the live channel you are watching, into the same
`{userData}/Downloads/<YYYY-MM-DD>/` folder as downloads (`Discovery-Channel-12-30-12.mp4` — colons
are illegal in Windows filenames, hence hyphens). One recording at a time.

- It opens its **own connection** to the provider and copies the original stream
  (`-c copy`, no re-encode), so playback is untouched and the saved file is full quality rather than
  the baseline-profile transcode the browser receives. The account tolerates concurrent streams
  (verified: two on the same channel plus a third, all delivering at once).
- Captures to `<name>.rec.ts` and remuxes to a seekable mp4 on stop (~0.1 s). MPEG-TS while
  recording because it has no trailer to write, so the file survives a crash; **not** `.part`, so
  `cleanupPartials()` does not delete it — `recoverStrayRecordings()` finalizes leftovers at startup.
- Stop writes `q` to FFmpeg's stdin rather than killing it; a SIGKILL truncates the final packet and
  glitches the last frame.
- **The capture is a minute longer than the recording, and finalize trims it.** On connecting, the
  provider flushes its rolling buffer — measured at ~64 s of already-broadcast content arriving in
  the first 4 seconds — before settling to real time, so 20 s of recording captures ~77 s. The
  player's own connection got the same burst, so the screen runs that same minute behind the
  broadcast: the capture *starts* where the picture was when Record was pressed, and its last
  minute is content that was not on screen yet when Stop was pressed. So the remux keeps only the
  first `stop − start` wall-clock seconds (`-t`, counted from the capture's start). Not
  `-sseof` — that keeps the *last* seconds, which drops the moment you pressed Record for and
  keeps the minute you never saw. A capture recovered after a crash has no known stop time and is
  kept whole.
- The renderer never owns the process: the page calls `start-recording` / `stop-recording`, and
  `recording-state` is pushed back so the badge also clears when a recording stops by itself
  (stream ended, disk below 1 GB).
- UI lives in `RecordingService` + one entry in `channels.ts`'s `_channelStartOptions`, shown only
  for the channel currently playing. The REC badge is a presentational `@Input` on
  `components/player/` — that component still has no input handling of its own; the page owns input.
- Any path that ends playback of the recorded channel (zapping, `selectChannel`, `goHome`,
  `ngOnDestroy`) goes through `_confirmStopRecording()` first. The zap guard runs **before** the
  channel index moves, so declining leaves the highlight where it was. Leaving *fullscreen* does not
  stop it — the stream keeps playing in the preview box.

### Angular Frontend

Standalone components (Angular 21, no NgModules). Key structure:
- `angular/src/app/pages/` — route-level page components
- `angular/src/app/components/` — shared UI (player, dialogs, search)
- `angular/src/app/services/` — `electron.service.ts` wraps all `window.electronAPI` calls
- `angular/src/app/models/` — shared TypeScript interfaces
- Styling: Tailwind CSS + Angular Material

Catalogue grids use `components/virtual-grid/` (CDK row virtualization) and `utils/paged-catalogue.ts` (bounded, on-demand IPC pages). Keep controller indices independent of rendered element indices. Series grids load summaries, then fetch all episodes for the selected show. Page-owned replay streams must use reference counting to release data/subscriptions on navigation. Routes/dialogs load lazily; desktop fonts are local system fonts.

See `PERFORMANCE_CHANGES.md` for playback selection and cache behavior, `DEPENDENCY_UPGRADE.md` for the current dependency/runtime requirements, and `CONTROLLER_INPUT.md` for SteamOS input validation. Run `npm run test:native` for native integration tests in Electron and `npm run test:renderer` for Angular regressions.

The experimental remote-native/remux/probing playback changes have been withdrawn after regressions. Preserve the established FFmpeg live/radio/VOD flags and local direct-play distinction. Full movie duration must never be inferred from a transcoded fragment's browser metadata. See `PLAYBACK_RECOVERY.md`. Existing automated tests await redesign and do not establish release readiness.

### Build Output Flow

```
electron/ → tsc → dist-electron/          (main process)
angular/  → ng build → angular/dist/      (renderer)
         → copy-renderer.js → renderer/   (served by Electron)
```

Electron loads `renderer/browser/index.html` in production, or `http://localhost:4200` when the Angular dev server is detected running.
