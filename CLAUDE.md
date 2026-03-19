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

After changing Electron version or Node version, rebuild native modules:

```bash
npm run rebuild    # electron-rebuild for better-sqlite3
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
  proxy-server.ts         ← HTTP server on :3333 (FFmpeg, playlists)
  file-storage.ts         ← User data persistence to userData/
```

### IPC Communication

The renderer talks to main via `window.electronAPI` (exposed in `preload.ts`). All IPC handlers are registered in `electron/main.ts`. New IPC channels must be:
1. Added as an `ipcMain.handle(...)` in `main.ts`
2. Exposed via `contextBridge.exposeInMainWorld(...)` in `preload.ts`
3. Declared in `angular/src/types/electron.d.ts`

### Proxy Server (`:3333`)

`electron/util/proxy-server.ts` is a local HTTP server that:
- `/stream?url=&seek=` — spawns FFmpeg to transcode and pipe to response
- `/duration?url=` — probes duration via FFmpeg, caches results
- `/playlist?url=&name=` — downloads M3U playlist
- `/upload-playlist` — receives multipart file upload
- `/localPlaylist?name=` — returns a saved local playlist
- `/kill-ffmpeg` — terminates active FFmpeg process

FFmpeg binaries are bundled in `resources/ffmpeg-win/` and `resources/ffmpeg-mac/`, then placed in `process.resourcesPath` at build time.

### Database (SQLite)

Database lives at `{userData}/app.db`. Schema managed directly in `electron/main.ts` via `better-sqlite3`:
- `playlists` — IPTV sources (URL, host, credentials, or local file flag)
- `channels` — full channel metadata with FK to playlists; indexed on `(playlistId, type)` and `(playlistId, type, category)`
- `settings` — key/value app config (PIN, default playlist)

### Angular Frontend

Standalone components (Angular 21, no NgModules). Key structure:
- `angular/src/app/pages/` — route-level page components
- `angular/src/app/components/` — shared UI (player, dialogs, search)
- `angular/src/app/services/` — `electron.service.ts` wraps all `window.electronAPI` calls
- `angular/src/app/models/` — shared TypeScript interfaces
- Styling: Tailwind CSS + Angular Material

### Build Output Flow

```
electron/ → tsc → dist-electron/          (main process)
angular/  → ng build → angular/dist/      (renderer)
         → copy-renderer.js → renderer/   (served by Electron)
```

Electron loads `renderer/browser/index.html` in production, or `http://localhost:4200` when the Angular dev server is detected running.
