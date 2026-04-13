import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { killGlobalProcess, proxyServer } from './util/proxy-server';
import { saveUserData } from './util/file-storage';
import Database from 'better-sqlite3';

const SESSION_FILE = 'session.json';
const dbDir = app.getPath('userData');
const dbPath = path.join(dbDir, 'app.db');
fs.mkdirSync(dbDir, { recursive: true }); // usually already exists, but safe

const db = new Database(dbPath);

let win: BrowserWindow | null = null;

function createWindow() {
  const isDev = !app.isPackaged;
  win = new BrowserWindow({
    fullscreen: true,
    autoHideMenuBar: true,
    title: 'MT-TV IPTV',
    icon: path.join(__dirname, '..', 'logo.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: true
    }
  });

  if (isDev) {
    win.loadURL('http://localhost:4200');
  } else {
    win.loadFile(
      path.join(process.resourcesPath, 'app.asar', 'renderer', 'browser', 'index.html')
    );
  }

  // Keep the app fullscreen at all times
  win.on('leave-full-screen', () => win?.setFullScreen(true));

  // Prevent F11 from toggling fullscreen
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11') event.preventDefault();
  });
}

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
    console.log('🗑️ Sessão removida:', filePath);
  }

  return true;
});

ipcMain.handle('update-settings', (_, name: string, pin: string, language: string) => {
  return db.prepare(`UPDATE settings SET name = @name, pin = @pin, language = @language`).run({ name, pin, language });
});

const bgDir = () => path.join(app.getPath('userData'), 'backgrounds');

ipcMain.handle('save-background', (_, filename: string, buffer: ArrayBuffer) => {
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });

  const existing = db.prepare(`SELECT backgroundFile FROM settings`).get() as any;
  if (existing?.backgroundFile) {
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

ipcMain.handle('get-background', () => {
  const settings = db.prepare(`SELECT backgroundFile FROM settings`).get() as any;
  if (!settings?.backgroundFile) return null;

  const filePath = path.join(bgDir(), settings.backgroundFile);
  if (!fs.existsSync(filePath)) return null;

  return { buffer: fs.readFileSync(filePath), filename: settings.backgroundFile };
});

ipcMain.handle('open-backgrounds-folder', () => {
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
});

ipcMain.handle('list-backgrounds', () => {
  const dir = bgDir();
  fs.mkdirSync(dir, { recursive: true });
  const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
  const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mkv', '.avi', '.mov', '.m4v']);
  return fs.readdirSync(dir).filter(f => {
    const ext = path.extname(f).toLowerCase();
    return IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext);
  });
});

ipcMain.handle('set-background', (_, filename: string) => {
  db.prepare(`UPDATE settings SET backgroundFile = ?`).run(filename);
  return true;
});

ipcMain.handle('set-default-playlist', (_, playlistId: number) => {
  return db.prepare(`UPDATE settings SET defaultPlaylistId = @playlistId`).run({ playlistId });
});

ipcMain.handle('get-playlists', () => {
  const query = `
    SELECT
      p.id,
      p.name,
      p.isFile,
      p.url,
      p.host,
      p.login,
      p.password,
      COUNT(CASE WHEN c.type = 'live' THEN 1 END) as liveCount,
      COUNT(CASE WHEN c.type = 'series' THEN 1 END) as seriesCount,
      COUNT(CASE WHEN c.type = 'vod' THEN 1 END) as vodCount,
      COUNT(CASE WHEN c.type = 'radio' THEN 1 END) as radioCount
    FROM playlists p
    LEFT JOIN channels c ON c.playlistId = p.id
    GROUP BY p.id
  `;
  return db.prepare(query).all();
});

ipcMain.handle('get-settings', () => {
  return db.prepare(`SELECT * FROM settings`).get();
});

ipcMain.handle('get-home', (_, playlistId: number) => {
  return db.prepare(`SELECT count(1) quantity, type FROM channels WHERE playlistId = ? GROUP BY type`).all(playlistId);
});

ipcMain.handle('kill-process', () => {
  killGlobalProcess();
});

const FAVOURITES_CATEGORY = '__favourites__';

ipcMain.handle('get-categories', (_, playlistId: number, type: string, filter?: string) => {
  const hasFilter = !!filter?.length;

  const quantityCount = type === "series" ? "COUNT(DISTINCT show)" : "count(1)";

  const categories = db.prepare(`
    SELECT
      category as name,
      ${quantityCount} quantity,
      CASE WHEN SUM(isBlocked) = COUNT(*) AND COUNT(*) > 0 THEN 1 ELSE 0 END as isFullyLocked,
      CASE WHEN SUM(isHidden) = COUNT(*) AND COUNT(*) > 0 THEN 1 ELSE 0 END as isFullyHidden
    FROM channels
    WHERE playlistId = @playlistId
    AND type = @type
    ${hasFilter ? 'AND LOWER(name) LIKE @filter' : ''}
    GROUP BY category
    `).all({ playlistId, type, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` })}) as any[];

  if (type === 'live' && !hasFilter) {
    const favCount = (db.prepare(`SELECT COUNT(1) as n FROM channels WHERE playlistId = ? AND type = 'live' AND isFavourite = 1`).get(playlistId) as any).n;
    if (favCount > 0) {
      categories.unshift({ name: FAVOURITES_CATEGORY, quantity: favCount, isFullyLocked: 0, isFullyHidden: 0 });
    }
  }

  return categories;
});

ipcMain.handle('favourite-channel', (_, channelId: number, isFavourite: boolean) => {
  return db.prepare(`UPDATE channels SET isFavourite = @isFavourite WHERE id = @channelId`)
    .run({ channelId, isFavourite: isFavourite ? 1 : 0 });
});

ipcMain.handle('get-channels', (_, playlistId: number, type: string, category: string, filter?: string) => {
  const hasFilter = !!filter?.length;

  if (category === FAVOURITES_CATEGORY) {
    return db.prepare(`
      SELECT * FROM channels
      WHERE playlistId = @playlistId
      AND type = @type
      AND isFavourite = 1
      ${hasFilter ? 'AND LOWER(name) LIKE @filter' : ''}
    `).all({ playlistId, type, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` })});
  }

  return db.prepare(`
    SELECT * FROM channels
    WHERE playlistId = @playlistId
    AND type = @type
    AND category = @category
    ${hasFilter ? 'AND LOWER(name) LIKE @filter' : ''}
  `).all({ playlistId, type, category, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` })});
});

ipcMain.handle('get-show-episodes', (_, playlistId: number, showName: string) => {
  return db.prepare(`
    SELECT * FROM channels
    WHERE playlistId = @playlistId
    AND type = 'series'
    AND show = @showName
    ORDER BY season, episode
  `).all({ playlistId, showName });
});

ipcMain.handle('update-channel-duration', (_, channelId: number, duration: number) => {
  return db
    .prepare(`UPDATE channels SET duration = @duration WHERE id = @channelId`)
    .run({ channelId, duration });
});

ipcMain.handle('get-resume-channels', (_, playlistId: number, type: string) => {

  const seriesQuery = `
    SELECT c.* FROM channels c
    INNER JOIN (
      SELECT show, MAX(id) AS lastId
      FROM channels
      WHERE playlistId = @playlistId
      AND type = @type
      AND currentTime > 0
      AND IsHidden = 0
      AND IsBlocked = 0
      GROUP BY show
    ) watched ON c.id = watched.lastId
    ORDER BY watched.lastId DESC
  `;

  const vodQuery = `
    SELECT * FROM channels
    WHERE playlistId = @playlistId
    AND type = @type
    AND currentTime > 0
    AND IsHidden = 0
    AND IsBlocked = 0
  `;

  return db.prepare(type === 'series' ? seriesQuery : vodQuery).all({ playlistId, type });
});

ipcMain.handle('update-channel-current-time', (_, channelId: number, currentTime: number) => {
  return db
    .prepare(`UPDATE channels SET currentTime = @currentTime WHERE id = @channelId`)
    .run({ channelId, currentTime: Math.floor(currentTime) });
});

ipcMain.handle('clear-series-progress', (_, playlistId: number, show: string) => {
  return db
    .prepare(`UPDATE channels SET currentTime = 0 WHERE playlistId = @playlistId AND show = @show`)
    .run({ playlistId, show });
});

ipcMain.handle('clear-all-progress', (_, playlistId: number, type: string) => {
  return db
    .prepare(`UPDATE channels SET currentTime = 0 WHERE playlistId = @playlistId AND type = @type`)
    .run({ playlistId, type });
});

ipcMain.handle('hide-category', (_, playlistId: number, type: string, category: string, isHidden: boolean) => {
  return db
    .prepare(`UPDATE channels SET isHidden = @isHidden WHERE playlistId = @playlistId AND type = @type AND category = @category`)
    .run({ playlistId, type, category, isHidden: isHidden ? 1 : 0 });
});

ipcMain.handle('hide-channel', (_, channelId: number, isHidden: boolean) => {
  return db
    .prepare(`UPDATE channels SET isHidden = @isHidden WHERE id = @channelId`)
    .run({ channelId, isHidden: isHidden ? 1 : 0 });
});

ipcMain.handle('block-category', (_, playlistId: number, type: string, category: string, isBlocked: boolean) => {
  return db
    .prepare(`UPDATE channels SET isBlocked = @isBlocked WHERE playlistId = @playlistId AND type = @type AND category = @category`)
    .run({ playlistId, type, category, isBlocked: isBlocked ? 1 : 0 });
});

ipcMain.handle('block-channel', (_, channelId: number, isBlocked: boolean) => {
  return db
    .prepare(`UPDATE channels SET isBlocked = @isBlocked WHERE id = @channelId`)
    .run({ channelId, isBlocked: isBlocked ? 1 : 0 });
});

ipcMain.handle('delete-playlist', (_, playlistId: number) => {
  const result = db.prepare(`SELECT defaultPlaylistId FROM settings`).get() as any;
  if (result.defaultPlaylistId === playlistId) {
    db.prepare(`UPDATE settings SET defaultPlaylistId = (SELECT id FROM playlists WHERE id <> ? limit 1)`).run(playlistId);
  }

  db.prepare("DELETE FROM channels WHERE playlistId = ?").run(playlistId);
  db.prepare("DELETE FROM playlists WHERE id = ?").run(playlistId);

  return true;
});

ipcMain.handle('update-playlist', (_, playlistId: number, playlistInfo: any) => {
  db.prepare(`UPDATE playlists SET name = ?, url = ?, host = ?, login = ?, password = ? WHERE id = ?`)
    .run(playlistInfo.name, playlistInfo.url, playlistInfo.host, playlistInfo.login, playlistInfo.password, playlistId);
  return true;
});

ipcMain.handle('refresh-playlist', async (_, playlistId: number) => {
  const playlist = db.prepare(`SELECT * FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return { success: false };

  // Cache per-channel metadata keyed by name
  const existing = db.prepare(`SELECT name, isBlocked, isHidden, isFavourite, currentTime, duration FROM channels WHERE playlistId = ?`).all(playlistId) as any[];
  const cache: Record<string, { isBlocked: number; isHidden: number; isFavourite: number; currentTime: number; duration: number }> = {};
  for (const ch of existing) {
    cache[ch.name] = { isBlocked: ch.isBlocked, isHidden: ch.isHidden, isFavourite: ch.isFavourite, currentTime: ch.currentTime, duration: ch.duration };
  }

  let data: string;
  try {
    const response = await fetch(playlist.url);
    if (!response.ok) return { success: false };
    data = await response.text();
  } catch {
    return { success: false };
  }

  const channels = parseM3U(data);

  db.prepare(`DELETE FROM channels WHERE playlistId = ?`).run(playlistId);

  const insertChannel = db.prepare(`
    INSERT INTO channels
    (name, tvgId, tvgName, logo, category, url, type, show, season, episode, duration, isBlocked, isHidden, isFavourite, currentTime, playlistId)
    VALUES
    (@name, @tvgId, @tvgName, @logo, @category, @url, @type, @show, @season, @episode, @duration, @isBlocked, @isHidden, @isFavourite, @currentTime, ${playlistId})
  `);

  const insertMany = db.transaction((chs: any[]) => {
    for (const ch of chs) {
      const c = cache[ch.name];
      insertChannel.run({
        name: ch.name, tvgId: ch.tvgId, tvgName: ch.tvgName, logo: ch.logo,
        category: ch.category, url: ch.url, type: ch.type,
        show: ch.show, season: ch.season, episode: ch.episode,
        duration: c?.duration ?? 0,
        isBlocked: c?.isBlocked ?? 0,
        isHidden: c?.isHidden ?? 0,
        isFavourite: c?.isFavourite ?? 0,
        currentTime: c?.currentTime ?? 0,
      });
    }
  });

  insertMany(channels);
  return { success: true };
});

ipcMain.handle('save-playlist', async (_, playlistInfo, data) => {
  if (!playlistInfo.isFile) {
    const response = await fetch(playlistInfo.url);
    if (response.ok) {
      data = await response.text();
    }
  }

  if (!data) {
    return null;
  }

  const channels = parseM3U(data);

  const stmt = db.prepare(`
    INSERT INTO playlists
    (name, url, host, login, password, isFile)
    VALUES
    (?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    playlistInfo.name,
    playlistInfo.url,
    playlistInfo.host,
    playlistInfo.login,
    playlistInfo.password,
    playlistInfo.isFile ? 1 : 0
  );

  const playlistId = result.lastInsertRowid;
  db.prepare("UPDATE settings SET defaultPlaylistId = ?").run(playlistId);

  const insertChannel = db.prepare(`
    INSERT INTO channels
    (name, tvgId, tvgName, logo, category, url, type, show, season, episode, duration, isBlocked, isHidden, playlistId)
    VALUES
    (@name, @tvgId, @tvgName, @logo, @category, @url, @type, @show, @season, @episode, 0, 0, 0, ${playlistId}
  )
  `);

  const insertManyChannels = db.transaction((channels) => {
    for (const channel of channels) {
      insertChannel.run({
        name: channel.name,
        tvgId: channel.tvgId,
        tvgName: channel.tvgName,
        logo: channel.logo,
        category: channel.category,
        url: channel.url,
        type: channel.type,
        isBlocked: channel.isBlocked ?? 0,
        isHidden: channel.isHidden ?? 0,
        playlistId: channel.playlistId,
        show: channel.show,
        season: channel.season,
        episode: channel.episode
      });
    }
  });

  insertManyChannels(channels);

  return playlistId;
});

ipcMain.handle('quit', () => {
  app.quit();
});

app.on('before-quit', async (event) => {
  event.preventDefault();
  await session.defaultSession.clearCache();
  app.exit(0);
});

proxyServer.listen(3333, () => {
  console.log(`🎥 FFmpeg stream proxy em http://localhost:${3333}`);
});

app.whenReady().then(() => {
  db.prepare(`PRAGMA foreign_keys = ON;`).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT,
      host TEXT,
      login TEXT,
      password TEXT,
      isFile INTEGER DEFAULT 0
    )`).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY,
      name TEXT,
      tvgId TEXT,
      tvgName TEXT,
      logo TEXT,
      category TEXT,
      url TEXT,
      type TEXT,
      show TEXT,
      season INTEGER,
      episode INTEGER,
      duration INTEGER,
      currentTime INTEGER NOT NULL DEFAULT 0,
      isBlocked INTEGER DEFAULT 0,
      isHidden INTEGER DEFAULT 0,
      playlistId INTEGER,
      FOREIGN KEY(playlistId) REFERENCES playlists(id)
    )
  `).run();
  try { db.prepare(`ALTER TABLE channels ADD COLUMN currentTime INTEGER NOT NULL DEFAULT 0`).run(); } catch {}
  try { db.prepare(`ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`).run(); } catch {}
  try { db.prepare(`ALTER TABLE playlists ADD COLUMN epg_last_downloaded INTEGER DEFAULT NULL`).run(); } catch {}
  try { db.prepare(`ALTER TABLE channels ADD COLUMN isFavourite INTEGER NOT NULL DEFAULT 0`).run(); } catch {}
  db.prepare(`
    CREATE TABLE IF NOT EXISTS settings
    (
      id INTEGER PRIMARY KEY,
      name TEXT DEFAULT 'My-tv',
      pin TEXT DEFAULT '0000',
      defaultPlaylistId INTEGER NULL,
      backgroundFile TEXT DEFAULT NULL,
      FOREIGN KEY(defaultPlaylistId) REFERENCES playlists(id)
    )
    `).run();

  db.prepare(`CREATE INDEX IF NOT EXISTS idx_channels_playlist_type ON channels(playlistId, type)`).run();
  db.prepare(`CREATE INDEX IF NOT EXISTS idx_channels_playlist_type_cat ON channels(playlistId, type, category)`).run();

  const settingsResult = db.prepare(`SELECT COUNT(1) quantity FROM settings`).get() as any;
  if (settingsResult.quantity == 0) {
    db.prepare(`
      INSERT INTO settings
      (name, pin, defaultPlaylistId)
      VALUES
      ('My-tv', '0000', NULL)
    `).run();
  }

  createWindow();
});

const extract = (text: string, regex: RegExp): string | undefined => {
  const match = text.match(regex);
  return match ? match[1] : undefined;
}

const getName = (extinf: string): string => {
  const parts = extinf.split(',');
  return parts.length > 1 ? parts[parts.length - 1].trim() : 'Unknown';
}

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

const isRadio = (category: string): boolean => {
  const c = category.trim().toLowerCase();
  return c === 'radio' || c === 'radios';
}

// ─── EPG ─────────────────────────────────────────────────────────────────────

const epgPath = (playlistId: number) => path.join(dbDir, `epg-${playlistId}.xml`);

function parseXmltvDate(dateStr: string, offset?: string): Date {
  const year = parseInt(dateStr.slice(0, 4));
  const month = parseInt(dateStr.slice(4, 6)) - 1;
  const day = parseInt(dateStr.slice(6, 8));
  const hour = parseInt(dateStr.slice(8, 10));
  const min = parseInt(dateStr.slice(10, 12));
  const sec = parseInt(dateStr.slice(12, 14));
  const utc = new Date(Date.UTC(year, month, day, hour, min, sec));
  if (offset && offset.length >= 5) {
    const sign = offset[0] === '+' ? 1 : -1;
    const oh = parseInt(offset.slice(1, 3));
    const om = parseInt(offset.slice(3, 5));
    return new Date(utc.getTime() - sign * (oh * 60 + om) * 60000);
  }
  return utc;
}

interface EpgEntry { title: string; start: number; stop: number; }
interface EpgProgram { previous: EpgEntry | null; current: EpgEntry | null; next: EpgEntry | null; }

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseEpgXml(xml: string): Record<string, EpgProgram> {
  const byChannel: Record<string, EpgEntry[]> = {};
  const re = /<programme\s([^>]+)>([\s\S]*?)<\/programme>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const body  = m[2];
    const ch       = /channel="([^"]+)"/.exec(attrs)?.[1];
    const startRaw = /start="(\d{14})\s*([+-]\d{4})?"/.exec(attrs);
    const stopRaw  = /stop="(\d{14})\s*([+-]\d{4})?"/.exec(attrs);
    const rawTitle = /<title[^>]*>([^<]+)<\/title>/i.exec(body)?.[1]?.trim();
    if (!ch || !startRaw || !stopRaw || !rawTitle) continue;
    const title = decodeXmlEntities(rawTitle);
    const start = parseXmltvDate(startRaw[1], startRaw[2]).getTime();
    const stop  = parseXmltvDate(stopRaw[1],  stopRaw[2]).getTime();
    if (!byChannel[ch]) byChannel[ch] = [];
    byChannel[ch].push({ title, start, stop });
  }
  const now = Date.now();
  const result: Record<string, EpgProgram> = {};
  for (const [ch, programs] of Object.entries(byChannel)) {
    programs.sort((a, b) => a.start - b.start);
    const idx = programs.findIndex(p => p.start <= now && now < p.stop);
    if (idx === -1) continue;
    result[ch] = { previous: programs[idx - 1] ?? null, current: programs[idx], next: programs[idx + 1] ?? null };
  }
  return result;
}

ipcMain.handle('download-epg', async (_, playlistId: number) => {
  const playlist = db.prepare(`SELECT host, login, password, isFile, epg_last_downloaded FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return;
  const now = Date.now();
  if (playlist.epg_last_downloaded && (now - playlist.epg_last_downloaded) < 24 * 60 * 60 * 1000) return;
  const host = (playlist.host ?? '').replace(/\/$/, '');
  if (!host || !playlist.login || !playlist.password) return;
  const url = `${host}/xmltv.php?username=${playlist.login}&password=${playlist.password}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const xml = await res.text();
    fs.writeFileSync(epgPath(playlistId), xml, 'utf-8');
    db.prepare(`UPDATE playlists SET epg_last_downloaded = ? WHERE id = ?`).run(now, playlistId);
  } catch { /* silent */ }
});

ipcMain.handle('force-download-epg', async (_, playlistId: number) => {
  const playlist = db.prepare(`SELECT host, login, password, isFile FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return;
  const host = (playlist.host ?? '').replace(/\/$/, '');
  if (!host || !playlist.login || !playlist.password) return;
  const url = `${host}/xmltv.php?username=${playlist.login}&password=${playlist.password}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const xml = await res.text();
    fs.writeFileSync(epgPath(playlistId), xml, 'utf-8');
    db.prepare(`UPDATE playlists SET epg_last_downloaded = ? WHERE id = ?`).run(Date.now(), playlistId);
  } catch { /* silent */ }
});

ipcMain.handle('get-epg-programs', (_, playlistId: number) => {
  const file = epgPath(playlistId);
  if (!fs.existsSync(file)) return null;
  try {
    return parseEpgXml(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
});

ipcMain.handle('get-epg-day', (_, playlistId: number, channelKey: string) => {
  const file = epgPath(playlistId);
  if (!fs.existsSync(file)) return null;
  try {
    const today = new Date();
    const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const endOfDay = startOfDay + 86_400_000;
    const xml = fs.readFileSync(file, 'utf-8');
    const programs: EpgEntry[] = [];
    const re = /<programme\s([^>]+)>([\s\S]*?)<\/programme>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      const attrs = m[1];
      const ch = /channel="([^"]+)"/.exec(attrs)?.[1];
      if (ch !== channelKey) continue;
      const startRaw = /start="(\d{14})\s*([+-]\d{4})?"/.exec(attrs);
      const stopRaw  = /stop="(\d{14})\s*([+-]\d{4})?"/.exec(attrs);
      const rawTitle = /<title[^>]*>([^<]+)<\/title>/i.exec(m[2])?.[1]?.trim();
      if (!startRaw || !stopRaw || !rawTitle) continue;
      const title = decodeXmlEntities(rawTitle);
      const start = parseXmltvDate(startRaw[1], startRaw[2]).getTime();
      const stop  = parseXmltvDate(stopRaw[1],  stopRaw[2]).getTime();
      if (stop <= startOfDay || start >= endOfDay) continue;
      programs.push({ title, start, stop });
    }
    return programs.sort((a, b) => a.start - b.start);
  } catch {
    return null;
  }
});

// ─────────────────────────────────────────────────────────────────────────────

const isVod = (url: string): boolean => {
  const lower = url.toLowerCase();
  return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
}

const isSeries = (name: string): boolean => {
  const n = name.toLowerCase();
  return (
    /s\d{1,2}e\d{1,2}/i.test(n) ||   // S01E01, S1E1
    /s\d{1,2} e\d{1,2}/i.test(n) ||   // S01 E01, S1 E1
    /\d{1,2}x\d{1,2}/i.test(n) ||    // 1x01
    /season\s?\d+/i.test(n)          // Season 1
  );
}

const parseSeriesInfo = (name: string): { show: string; season: number; episode: number; } | null => {
  const match =
    name.match(/(.+?)\s*[Ss](\d{1,2})[Ee](\d{1,2})/) ||
    name.match(/(.+?)\s*[Ss](\d{1,2}) [Ee](\d{1,2})/) ||
    name.match(/(.+?)\s*(\d{1,2})x(\d{1,2})/);

  if (!match) return null;

  return {
    show: match[1].trim(),
    season: Number(match[2]),
    episode: Number(match[3])
  };
}

const parseM3U = (text: string) => {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  const channels = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('#EXTINF')) continue;
    const url = lines[i + 1];
    if (!url || url.startsWith('#')) continue;

    const tvgId = extract(line, /tvg-id="([^"]*)"/);
    const logo = extract(line, /tvg-logo="([^"]*)"/) || '';
    const name = getName(line);
    const category = extract(line, /group-title="([^"]*)"/) || 'Outros';
    const tvgName = extract(line, /tvg-name="([^"]*)"/);
    let type = null;

    let show: string = "";
    let season: number = 0;
    let episode: number = 0;

    if (isRadio(category)) {
      type = "radio";
    } else if (isSeries(name)) {
      type = "series";
      const info = parseSeriesInfo(name);
      show = info!.show;
      season = info!.season;
      episode = info!.episode;
    } else if (isVod(url)) {
      type = "vod";
    } else {
      type = "live";
    }

    const channel = { name, tvgId, tvgName, logo, category, url, type, show, season, episode };
    channels.push(channel);
  }

  return channels;
}