// This side-effect import must stay first: GTK reads its IM module during startup.
import './util/steam-text-input';
import { app, BrowserWindow, dialog, screen, ipcMain, powerSaveBlocker, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { fitWidescreen, layoutResolutions } from './util/resolution';
import { detectLaunchContext } from './util/launch-context';
import { systemFfmpeg } from './util/ffmpeg';
import { killGlobalProcess, startProxy } from './util/proxy-server';
import { saveUserData, downloadsDir, ensureDir, isInsideDownloads } from './util/file-storage';
import {
  cancelDownload,
  cleanupPartials,
  countDownloads,
  deleteDownload,
  deleteDownloadFolder,
  DownloadItem,
  getLocalMediaInfo,
  isDownloading,
  listDownloads,
  probeLocalDuration,
  saveDownloadProgress,
  startDownload,
} from './util/downloads';
import {
  getRecordingState,
  isRecording,
  onRecordingStateChange,
  recoverStrayRecordings,
  startRecording,
  stopRecording,
} from './util/recording';
import Database from 'better-sqlite3';
import { CatalogueWorker, CATALOGUE_CHANNELS } from './util/catalogue-worker-client';
import { NativeInput } from './util/native-input';

// Avoid provider URLs, credentials and raw exception text even in development.
function reportFailure(operation: string) {
  if (!app.isPackaged) console.warn(`[${operation}] failed`);
}

const SESSION_FILE = 'session.json';
const dbDir = app.getPath('userData');
const dbPath = path.join(dbDir, 'app.db');
fs.mkdirSync(dbDir, { recursive: true }); // usually already exists, but safe

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
const catalogue = new CatalogueWorker(dbDir, !app.isPackaged);
for (const channel of CATALOGUE_CHANNELS) {
  ipcMain.handle(channel, (_event, ...args) => catalogue.call(channel, ...args));
}

let win: BrowserWindow | null = null;
const nativeInput = new NativeInput(app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'resources'), app.isPackaged, state => {
  if (win && !win.isDestroyed()) win.webContents.send('native-input-state', state);
});
ipcMain.handle('get-native-input-state', () => nativeInput.state);
let textInputActive = false;
const updateNativeInputActivity = () => nativeInput.setActive(!!win && !win.isDestroyed() && win.isFocused() && !textInputActive);
ipcMain.on('text-input-active', (event, active: unknown) => {
  if (event.sender !== win?.webContents || typeof active !== 'boolean') return;
  textInputActive = active;
  updateNativeInputActivity();
});

function configureResolution(window: BrowserWindow) {
  const file = path.join(app.getPath('userData'), 'layout-height');
  let preferred = 0;
  if (fs.existsSync(file)) {
    try { preferred = Number(fs.readFileSync(file, 'utf8')); }
    catch { /* Use the automatic layout. */ }
  }
  const state = () => {
    const display = screen.getDisplayMatching(window.getBounds());
    return layoutResolutions(display.size, display.scaleFactor, preferred,
      window.isFullScreen() ? undefined : window.getContentSize()[1]);
  };
  const apply = () => {
    const layout = state();
    const [, height] = window.getContentSize();
    if (height > 0) {
      window.webContents.setZoomFactor(height / (layout.selected || layout.automatic.height));
    }
    window.webContents.send('resolution-changed', layout);
    return layout;
  };
  ipcMain.handle('get-resolution', state);
  ipcMain.handle('set-resolution', (event, height: number) => {
    if (event.sender !== window.webContents ||
        (height !== 0 && !state().options.some(option => option.height === height))) return state();
    fs.writeFileSync(file, String(height));
    preferred = height;
    return apply();
  });
  window.webContents.on('did-finish-load', apply);
  // Some compositors ignore aspect hints. Correct the content size after
  // a resize without fighting the compositor during the drag.
  let timer: NodeJS.Timeout | undefined;
  let previous = window.getContentSize();
  const resize = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const [width, height] = window.getContentSize();
      if (!window.isFullScreen() && !window.isMaximized() && Math.abs(width - height * 16 / 9) > 1) {
        const byWidth = Math.abs(width - previous[0]) >= Math.abs(height - previous[1]) * 16 / 9;
        const display = screen.getDisplayMatching(window.getBounds());
        const limit = fitWidescreen(display.workAreaSize);
        const units = Math.min(limit.height / 9, Math.max(1, Math.round(byWidth ? width / 16 : height / 9)));
        window.setContentSize(units * 16, units * 9);
      }
      previous = window.getContentSize();
      apply();
    }, 100);
  };
  window.on('resize', resize);
  window.on('enter-full-screen', apply);
  window.on('leave-full-screen', resize);
  window.on('move', resize);
  screen.on('display-metrics-changed', apply);
  window.once('closed', () => {
    clearTimeout(timer);
    screen.off('display-metrics-changed', apply);
    ipcMain.removeHandler('get-resolution');
    ipcMain.removeHandler('set-resolution');
  });
}

let proxyBase: string;

function createWindow() {
  const isDev = !app.isPackaged;
  const area = screen.getPrimaryDisplay().workAreaSize;
  const initial = fitWidescreen({ width: Math.min(1280, area.width), height: area.height - 60 });
  win = new BrowserWindow({
    ...initial,
    useContentSize: true,
    maximizable: !isDev,
    fullscreen: !isDev,
    autoHideMenuBar: true,
    title: 'MT-TV IPTV',
    icon: path.join(__dirname, '..', 'logo.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // The sandboxed preload cannot read files or load local Node modules.
  let osRelease = '';
  if (process.platform === 'linux') {
    try { osRelease = fs.readFileSync('/etc/os-release', 'utf8'); } catch {}
  }
  const launchContext = detectLaunchContext(process.platform, process.env, osRelease);
  ipcMain.on('renderer-bootstrap', event => {
    event.returnValue = event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame
      ? { launchContext, proxyBase } : null;
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-redirect', event => event.preventDefault());

  if (isDev) win.setAspectRatio(16 / 9);
  configureResolution(win);
  win.on('focus', updateNativeInputActivity);
  win.on('blur', () => nativeInput.setActive(false));
  win.on('closed', () => nativeInput.setActive(false));
  nativeInput.setActive(win.isFocused());
  win.webContents.on('did-start-loading', () => {
    textInputActive = false;
    updateNativeInputActivity();
  });

  if (isDev) {
    win.loadURL('http://localhost:4200');
  } else {
    win.loadFile(
      path.join(process.resourcesPath, 'app.asar', 'renderer', 'browser', 'index.html')
    );
  }

  // Keep the app fullscreen at all times
  if (!isDev) {
      win.on('leave-full-screen', () => win?.setFullScreen(true));
  }

  // Prevent F11 from toggling fullscreen
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11') event.preventDefault();
    if (isDev && input.key === 'F12' && input.type === 'keyDown') win?.webContents.toggleDevTools();
  });

  if (isDev) {
    win.webContents.on('context-menu', (_, params) => {
      win?.webContents.inspectElement(params.x, params.y);
    });
  }
}

ipcMain.handle('open-external', (event, url: string) => {
  if (event.sender !== win?.webContents ||
      !['https://www.my-tv.app', 'https://www.lucasd.com.br'].includes(url)) return;
  return shell.openExternal(url);
});

ipcMain.handle('fetch-text', async (_, url: string) => {
  const res = await fetch(url);
  return res.text();
});

ipcMain.handle('save-session', async (_, data) => {
  saveUserData(data);
  return true;
});

ipcMain.handle('load-session', async () => {
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);
  if (!fs.existsSync(filePath)) return null;

  const content = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(content);
});

ipcMain.handle('remove-session', async () => {
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  return true;
});



const bgDir = () => path.join(app.getPath('userData'), 'backgrounds');

function installBackgroundInstructions() {
  const root = app.isPackaged ? process.resourcesPath : process.cwd();
  const source = path.join(root, 'backgrounds', 'readme.txt');
  for (const dir of [bgDir(), downloadsDir()]) {
    try {
      fs.copyFileSync(source, path.join(ensureDir(dir), 'readme.txt'), fs.constants.COPYFILE_EXCL);
    } catch (error) {
      // Preserve existing files and allow startup even if a folder is read-only.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') reportFailure('Installing background instructions');
    }
  }
}

const backgroundExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.mp4', '.webm', '.mkv', '.avi', '.mov', '.m4v']);
function validBackground(name: unknown): name is string {
  return typeof name === 'string' && path.basename(name) === name && backgroundExtensions.has(path.extname(name).toLowerCase());
}

ipcMain.handle('save-background', (_, filename: string, buffer: ArrayBuffer) => {
  if (!validBackground(filename)) return false;
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });

  const existing = db.prepare(`SELECT backgroundFile FROM settings`).get() as any;
  if (validBackground(existing?.backgroundFile)) {
    const oldPath = path.join(dir, existing.backgroundFile);
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }

  fs.writeFileSync(path.join(dir, filename), Buffer.from(buffer));
  db.prepare(`UPDATE settings SET backgroundFile = ?`).run(filename);
  return true;
});

ipcMain.handle('remove-background', () => {
  db.prepare(`UPDATE settings SET backgroundFile = NULL`).run();
  return true;
});

ipcMain.handle('get-background', async () => {
  const settings = db.prepare('SELECT backgroundFile FROM settings').get() as any;
  const name = settings?.backgroundFile;
  if (!validBackground(name)) return null;
  try {
    const stat = await fs.promises.stat(path.join(bgDir(),name));
    return { filename:name, url:`${proxyBase}/background?name=${encodeURIComponent(name)}&v=${stat.mtimeMs}` };
  } catch { return null; }
});

ipcMain.handle('open-backgrounds-folder', () => {
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
});

ipcMain.handle('list-backgrounds', () => {
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });
  return fs.readdirSync(dir).filter(validBackground);
});

ipcMain.handle('set-background', (_, filename: string) => {
  if (!validBackground(filename)) return false;
  db.prepare(`UPDATE settings SET backgroundFile = ?`).run(filename);
  return true;
});

ipcMain.handle('kill-process', () => {
  killGlobalProcess();
});

ipcMain.handle('quit', () => {
  app.quit();
});

let powerSaveId: number | null = null;
ipcMain.handle('power-save-start', () => {
  if (powerSaveId === null) powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
});
ipcMain.handle('power-save-stop', () => {
  if (powerSaveId !== null) { powerSaveBlocker.stop(powerSaveId); powerSaveId = null; }
});

app.on('before-quit', async (event) => {
  event.preventDefault();
  cancelDownload();
  // Best effort: save what was recorded. Anything left over is recovered on the next start.
  if (isRecording()) {
    try { await stopRecording('quit'); } catch {}
  }
  await catalogue.stop();
  await nativeInput.stop();
  db.close();
  app.exit(0);
});

async function warnMissingFfmpeg(parent: BrowserWindow) {
  const url = 'https://ffmpeg.org/download.html';
  const { response } = await dialog.showMessageBox(parent, {
    type: 'warning',
    message: 'FFmpeg is missing or could not start',
    detail: 'Streaming, recording and some downloads require FFmpeg. Install it, add its folder to your PATH and restart My-tv.\n\n' + url,
    buttons: ['Open download page', 'Continue without FFmpeg'],
    cancelId: 1,
  });
  if (response === 0) await shell.openExternal(url);
}

app.whenReady().then(async () => {
  await catalogue.ready;
  installBackgroundInstructions();
  proxyBase = await startProxy(!app.isPackaged);
  createWindow();
  nativeInput.start();
  // A hard quit mid-download leaves *.part behind — clear it before the Downloads page reads the folder.
  setImmediate(() => cleanupPartials());
  // Leave interrupted captures untouched until FFmpeg is available to finalize them.
  if (systemFfmpeg()) {
    setImmediate(() => void recoverStrayRecordings().catch(() => reportFailure('Recording recovery')));
  } else if (win) {
    void warnMissingFfmpeg(win).catch(() => reportFailure('FFmpeg help'));
  }

  // The renderer needs to know when a recording stops on its own (stream ended, disk full).
  // The destroyed check matters on the quit path: closing the window destroys it before
  // before-quit runs, and sending to a destroyed webContents throws — which would abort the
  // stopRecording() that is trying to save the capture.
  onRecordingStateChange(state => {
    if (win && !win.isDestroyed()) win.webContents.send('recording-state', state);
  });
});


/* DOWNLOADS — files only, nothing is persisted to the database */

ipcMain.handle('download-vod', async (_, items: DownloadItem[]) => {
  if (!Array.isArray(items) || items.length === 0) return { completed: [], failed: [], cancelled: false };
  if (isDownloading()) return { completed: [], failed: [], cancelled: false, busy: true };

  try {
    return await startDownload(items, progress => {
      if (win && !win.isDestroyed()) win.webContents.send('download-progress', progress);
    });
  } catch (e) {
    reportFailure('download-vod');
    return { completed: [], failed: items.map(i => i.meta?.name ?? i.fileName), cancelled: false };
  }
});

ipcMain.handle('cancel-download', () => {
  cancelDownload();
});

ipcMain.handle('list-downloads', () => listDownloads());

ipcMain.handle('get-downloads-count', () => countDownloads());

ipcMain.handle('delete-download', (_, filePath: string) => deleteDownload(filePath));

ipcMain.handle('delete-download-folder', (_, name: string) => {
  if (isRecording()) return false;
  return deleteDownloadFolder(name);
});

ipcMain.handle('save-download-progress', (_, filePath: string, currentTime: number, duration?: number) => {
  saveDownloadProgress(filePath, currentTime, duration);
});

// For files copied into Downloads by hand, which have no sidecar to read a duration from.
ipcMain.handle('probe-local-duration', async (_, filePath: string, currentTime = 0) => {
  if (!isInsideDownloads(filePath)) return 0;
  const duration = await probeLocalDuration(filePath);
  // Cache it so the probe only ever runs once per file.
  if (duration > 0) saveDownloadProgress(filePath, currentTime, duration);
  return duration;
});

// Whether a download can play from disk as-is, or has to be transcoded through /stream, and its length.
ipcMain.handle('local-media-info', (_, filePath: string) => {
  if (!isInsideDownloads(filePath)) return { directPlay: false, duration: 0 };
  return getLocalMediaInfo(filePath);
});

ipcMain.handle('open-downloads-folder', () => {
  shell.openPath(ensureDir(downloadsDir()));
});

/* LIVE RECORDING — its own FFmpeg, independent of playback */

ipcMain.handle('start-recording', async (_, channelName: string, url: string, logo?: string | null) => {
  try {
    return await startRecording(channelName, url, logo);
  } catch (e) {
    reportFailure('start-recording');
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('stop-recording', async () => {
  try {
    return await stopRecording();
  } catch (e) {
    reportFailure('stop-recording');
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('get-recording-state', () => getRecordingState());

