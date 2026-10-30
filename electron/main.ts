import { app, BrowserWindow, ipcMain, powerSaveBlocker, session, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { killGlobalProcess, proxyServer } from './util/proxy-server';
import { saveUserData, downloadsDir, ensureDir, isInsideDownloads } from './util/file-storage';
import {
  cancelDownload,
  cleanupPartials,
  countDownloads,
  deleteDownload,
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
import { parseM3U } from './util/m3u-parser';
import { fetchXtreamChannels, parseXtreamJSON } from './util/xtream';
import Database from 'better-sqlite3';

const SESSION_FILE = 'session.json';
const dbDir = app.getPath('userData');
const dbPath = path.join(dbDir, 'app.db');
fs.mkdirSync(dbDir, { recursive: true }); // usually already exists, but safe

const errorLogsDir = path.join(dbDir, 'error-logs');
fs.mkdirSync(errorLogsDir, { recursive: true });

function logError(context: string, error: unknown, extra?: Record<string, string>) {
  try {
    const isTimeout = error instanceof Error && error.name === 'AbortError';
    const message = error instanceof Error ? error.message : String(error);
    const lines = [
      `[${new Date().toISOString()}] ${context}`,
      `Type   : ${isTimeout ? 'TIMEOUT' : 'ERROR'}`,
      `Message: ${message}`,
      ...(extra ? Object.entries(extra).map(([k, v]) => `${k.padEnd(7)}: ${v}`) : []),
      '---',
    ];
    const logFile = path.join(errorLogsDir, `${new Date().toISOString().slice(0, 10)}.txt`);
    fs.appendFileSync(logFile, lines.join('\n') + '\n');
  } catch {}
}

const db = new Database(dbPath);

let win: BrowserWindow | null = null;

function createWindow() {
  const isDev = !app.isPackaged;
  win = new BrowserWindow({
    fullscreen: !isDev,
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

function seedDefaultBackgrounds() {
  const dest = bgDir();
  const src = app.isPackaged
    ? path.join(process.resourcesPath, 'backgrounds')
    : path.join(process.cwd(), 'backgrounds');
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const file of fs.readdirSync(src)) {
    const destFile = path.join(dest, file);
    if (!fs.existsSync(destFile)) {
      fs.copyFileSync(path.join(src, file), destFile);
    }
  }
}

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

ipcMain.handle('get-background', async () => {
  const settings = db.prepare(`SELECT backgroundFile FROM settings`).get() as any;
  if (!settings?.backgroundFile) return null;

  const filePath = path.join(bgDir(), settings.backgroundFile);
  try {
    const buffer = await fs.promises.readFile(filePath);
    return { buffer, filename: settings.backgroundFile };
  } catch {
    return null;
  }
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
      (SELECT COUNT(1) FROM series_info s WHERE s.playlistId = p.id) AS seriesCount,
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
// Live only: while a filter is set, every matching channel regardless of its own category.
const SEARCH_CATEGORY = '__search__';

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

  if (type === 'live') {
    const filterParams = { playlistId, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` }) };
    const favCount = (db.prepare(`
      SELECT COUNT(1) as n FROM channels
      WHERE playlistId = @playlistId AND type = 'live' AND isFavourite = 1
      ${hasFilter ? 'AND LOWER(name) LIKE @filter' : ''}
    `).get(filterParams) as any).n;
    if (favCount > 0) {
      categories.unshift({ name: FAVOURITES_CATEGORY, quantity: favCount, isFullyLocked: 0, isFullyHidden: 0 });
    }

    // Shown even with no matches, so an empty search still says so instead of an empty sidebar.
    if (hasFilter) {
      const matchCount = categories
        .filter(c => c.name !== FAVOURITES_CATEGORY)
        .reduce((sum, c) => sum + c.quantity, 0);
      categories.unshift({ name: SEARCH_CATEGORY, quantity: matchCount, isFullyLocked: 0, isFullyHidden: 0 });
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

  if (category === SEARCH_CATEGORY) {
    // Without a term this would be every live channel — clearing a search briefly asks for exactly that.
    if (!hasFilter) return [];
    return db.prepare(`
      SELECT * FROM channels
      WHERE playlistId = @playlistId
      AND type = @type
      AND LOWER(name) LIKE @filter
    `).all({ playlistId, type, filter: `%${filter.toLowerCase()}%` });
  }

  return db.prepare(`
    SELECT * FROM channels
    WHERE playlistId = @playlistId
    AND type = @type
    ${type !== 'radio' ? 'AND category = @category' : ''}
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

const upsertSeriesInfo = (playlistId: number, seriesList: any[]) => {
  const stmt = db.prepare(`
    INSERT INTO series_info (playlistId, seriesId, name, cover, backdrop, plot, cast, director, genre, releaseDate, rating, episodesFetched)
    VALUES (@playlistId, @seriesId, @name, @cover, @backdrop, @plot, @cast, @director, @genre, @releaseDate, @rating, 0)
    ON CONFLICT(playlistId, seriesId) DO UPDATE SET
      name = excluded.name, cover = excluded.cover, backdrop = excluded.backdrop,
      plot = excluded.plot, cast = excluded.cast, director = excluded.director,
      genre = excluded.genre, releaseDate = excluded.releaseDate, rating = excluded.rating,
      episodesFetched = 0
  `);
  db.transaction(() => {
    for (const s of seriesList) {
      stmt.run({
        playlistId,
        seriesId: s.series_id,
        name: s.name ?? '',
        cover: s.cover ?? '',
        backdrop: (s.backdrop_path?.[0]) ?? '',
        plot: s.plot ?? '',
        cast: s.cast ?? '',
        director: s.director ?? '',
        genre: s.genre ?? '',
        releaseDate: s.releaseDate ?? '',
        rating: s.rating ?? '',
      });
    }
  })();
};

ipcMain.handle('get-series-info-map', (_, playlistId: number) => {
  const rows = db.prepare(`SELECT * FROM series_info WHERE playlistId = ?`).all(playlistId) as any[];
  const map: Record<string, any> = {};
  for (const r of rows) map[r.name] = r;
  return map;
});

ipcMain.handle('fetch-series-episodes', async (_, playlistId: number, channelId: number) => {
  const playlist = db.prepare(`SELECT * FROM playlists WHERE id = ?`).get(playlistId) as any;
  const channel = db.prepare(`SELECT * FROM channels WHERE id = ?`).get(channelId) as any;
  if (!playlist || !channel) return { success: false };

  const seriesId = channel.url?.split('/').pop();
  if (!seriesId) return { success: false };

  const base = (playlist.host ?? '').replace(/\/$/, '');
  const url = `${base}/player_api.php?username=${playlist.login}&password=${playlist.password}&action=get_series_info&series_id=${seriesId}`;

  let info: any;
  try {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 15000);
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: abort.signal });
    clearTimeout(timeout);
    if (!res.ok) return { success: false };
    info = await res.json();
  } catch (e) {
    logError('fetch-series-episodes', e, { url });
    return { success: false };
  }

  if (!info?.episodes) {
    logError('fetch-series-episodes', new Error('no episodes in response'), { url, show: channel.show ?? '' });
    return { success: false };
  }

  const insertChannel = db.prepare(`
    INSERT INTO channels
    (name, tvgId, tvgName, logo, category, url, type, show, season, episode, duration, isBlocked, isHidden, isFavourite, plot, thumbnail, playlistId)
    VALUES
    (@name, @tvgId, @tvgName, @logo, @category, @url, @type, @show, @season, @episode, @duration, 0, 0, 0, @plot, @thumbnail, ${playlistId})
  `);

  try {
    db.transaction(() => {
      db.prepare(`DELETE FROM channels WHERE id = ?`).run(channelId);
      for (const [seasonKey, eps] of Object.entries(info.episodes) as [string, any[]][]) {
        if (!Array.isArray(eps)) continue;
        for (const ep of eps) {
          const season = ep.season ?? (parseInt(seasonKey, 10) || 0);
          const episode = ep.episode_num ?? ep.num ?? 0;
          const ext = ep.container_extension ?? 'mkv';
          insertChannel.run({
            name: ep.title || `${channel.show} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`,
            tvgId: '',
            tvgName: channel.show,
            logo: channel.logo || '',
            thumbnail: ep.info?.movie_image || null,
            category: channel.category ?? '',
            url: `${base}/series/${playlist.login}/${playlist.password}/${ep.id}.${ext}`,
            type: 'series',
            show: channel.show,
            season,
            episode,
            duration: ep.info?.duration_secs || 0,
            plot: ep.info?.plot || null,
          });
        }
      }
      db.prepare(`UPDATE series_info SET episodesFetched = 1 WHERE playlistId = ? AND name = ?`).run(playlistId, channel.show);
    })();
  } catch (e) {
    logError('fetch-series-episodes:db', e, { url, show: channel.show ?? '', seriesId });
    return { success: false };
  }

  return { success: true };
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

  db.prepare("DELETE FROM series_info WHERE playlistId = ?").run(playlistId);
  db.prepare("DELETE FROM channels WHERE playlistId = ?").run(playlistId);
  db.prepare("DELETE FROM playlists WHERE id = ?").run(playlistId);
  try { fs.unlinkSync(epgPath(playlistId)); } catch {}

  return true;
});

ipcMain.handle('update-playlist', (_, playlistId: number, playlistInfo: any) => {
  db.prepare(`UPDATE playlists SET name = ?, url = ?, host = ?, login = ?, password = ? WHERE id = ?`)
    .run(playlistInfo.name, playlistInfo.url, playlistInfo.host, playlistInfo.login, playlistInfo.password, playlistId);
  return true;
});

ipcMain.handle('refresh-playlist', async (_, playlistId: number, force = false) => {
  const playlist = db.prepare(`SELECT * FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return { success: false };

  if (!force && playlist.last_refreshed && (Date.now() - playlist.last_refreshed) < 24 * 60 * 60 * 1000) {
    console.log(`[refresh-playlist] skipping — last refreshed ${Math.round((Date.now() - playlist.last_refreshed) / 3600000)}h ago`);
    return { success: false };
  }

  // Cache per-channel metadata keyed by name
  const existing = db.prepare(`SELECT name, isBlocked, isHidden, isFavourite, currentTime, duration FROM channels WHERE playlistId = ?`).all(playlistId) as any[];
  const cache: Record<string, { isBlocked: number; isHidden: number; isFavourite: number; currentTime: number; duration: number }> = {};
  for (const ch of existing) {
    cache[ch.name] = { isBlocked: ch.isBlocked, isHidden: ch.isHidden, isFavourite: ch.isFavourite, currentTime: ch.currentTime, duration: ch.duration };
  }

  let channels: any[] | null = null;
  try {
    if (playlist.host && playlist.login) {
      console.log(`[refresh-playlist] trying Xtream API for ${playlist.host}`);
      const result = await fetchXtreamChannels(playlist.host, playlist.login, playlist.password);
      if (result) {
        channels = result.channels;
        upsertSeriesInfo(playlistId, result.seriesInfo);
        console.log(`[refresh-playlist] Xtream API: ${channels.length} channels`);
      } else {
        console.error(`[refresh-playlist] Xtream API failed — falling back to direct URL`);
      }
    }

    if (!channels) {
      console.log(`[refresh-playlist] fetching direct URL: ${playlist.url}`);
      const response = await fetch(playlist.url, { headers: { 'User-Agent': 'okhttp/4.9.2' } });
      console.log(`[refresh-playlist] response status: ${response.status}`);
      if (response.ok) {
        const data = await response.text();
        console.log(`[refresh-playlist] got ${data.length} bytes`);
        if (data.trimStart().startsWith('#EXTM3U')) {
          channels = parseM3U(data);
          console.log(`[refresh-playlist] parsed M3U: ${channels.length} channels`);
        } else {
          try {
            const json = JSON.parse(data);
            if (Array.isArray(json)) {
              channels = parseXtreamJSON(json, playlist.host, playlist.login, playlist.password, 'live');
              console.log(`[refresh-playlist] parsed Xtream JSON: ${channels.length} channels`);
            } else {
              console.error(`[refresh-playlist] response is not an array:`, json);
            }
          } catch (e) {
            console.error(`[refresh-playlist] failed to parse response as JSON:`, e);
            logError('refresh-playlist: JSON parse', e, { url: playlist.url });
          }
        }
      } else {
        console.error(`[refresh-playlist] direct URL failed with status ${response.status}`);
      }
    }
  } catch (e) {
    console.error(`[refresh-playlist] unexpected error:`, e);
    logError('refresh-playlist', e, { url: playlist.url ?? '' });
    return { success: false };
  }

  if (!channels) {
    console.error(`[refresh-playlist] no channels resolved — aborting`);
    return { success: false };
  }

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
  db.prepare(`UPDATE playlists SET last_refreshed = ? WHERE id = ?`).run(Date.now(), playlistId);
  return { success: true };
});


ipcMain.handle('save-playlist', async (_, playlistInfo, data) => {
  let channels: any[] | null = null;
  let xtreamSeriesInfo: any[] = [];

  if (!playlistInfo.isFile) {
    try {
      if (playlistInfo.host && playlistInfo.login) {
        console.log(`[save-playlist] trying Xtream API for ${playlistInfo.host}`);
        const result = await fetchXtreamChannels(playlistInfo.host, playlistInfo.login, playlistInfo.password);
        if (result) {
          channels = result.channels;
          xtreamSeriesInfo = result.seriesInfo;
          console.log(`[save-playlist] Xtream API: ${channels.length} channels`);
        } else {
          console.error(`[save-playlist] Xtream API failed — falling back to direct URL`);
        }
      }

      if (!channels) {
        console.log(`[save-playlist] fetching direct URL: ${playlistInfo.url}`);
        const response = await fetch(playlistInfo.url, { headers: { 'User-Agent': 'okhttp/4.9.2' } });
        console.log(`[save-playlist] response status: ${response.status}`);
        if (response.ok) {
          data = await response.text();
          console.log(`[save-playlist] got ${data.length} bytes`);
          if (data.trimStart().startsWith('#EXTM3U')) {
            channels = parseM3U(data);
            console.log(`[save-playlist] parsed M3U: ${channels.length} channels`);
          } else {
            try {
              const json = JSON.parse(data);
              if (Array.isArray(json)) {
                channels = parseXtreamJSON(json, playlistInfo.host, playlistInfo.login, playlistInfo.password, 'live');
                console.log(`[save-playlist] parsed Xtream JSON: ${channels.length} channels`);
              } else {
                console.error(`[save-playlist] response is not an array:`, json);
              }
            } catch (e) {
              console.error(`[save-playlist] failed to parse response as JSON:`, e);
              logError('save-playlist: JSON parse', e, { url: playlistInfo.url ?? '' });
            }
          }
        } else {
          console.error(`[save-playlist] direct URL failed with status ${response.status}`);
        }
      }
    } catch (e) {
      console.error(`[save-playlist] unexpected error:`, e);
      logError('save-playlist', e, { url: playlistInfo.url ?? '' });
    }
  }

  if (!channels) {
    if (!data) {
      console.error(`[save-playlist] no channels and no raw data — aborting`);
      return null;
    }
    channels = parseM3U(data);
  }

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

  if (xtreamSeriesInfo.length > 0) {
    upsertSeriesInfo(playlistId as number, xtreamSeriesInfo);
  }

  return playlistId;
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
      isFavourite INTEGER NOT NULL DEFAULT 0,
      plot TEXT,
      thumbnail TEXT,
      playlistId INTEGER,
      FOREIGN KEY(playlistId) REFERENCES playlists(id)
    )
  `).run();
  try { db.prepare(`ALTER TABLE channels ADD COLUMN currentTime INTEGER NOT NULL DEFAULT 0`).run(); } catch {}
  try { db.prepare(`ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`).run(); } catch {}
  try { db.prepare(`ALTER TABLE playlists ADD COLUMN epg_last_downloaded INTEGER DEFAULT NULL`).run(); } catch {}
  try { db.prepare(`ALTER TABLE playlists ADD COLUMN last_refreshed INTEGER DEFAULT NULL`).run(); } catch {}
  db.prepare(`
    CREATE TABLE IF NOT EXISTS series_info (
      id INTEGER PRIMARY KEY,
      playlistId INTEGER NOT NULL,
      seriesId INTEGER NOT NULL,
      name TEXT NOT NULL,
      cover TEXT DEFAULT '',
      backdrop TEXT DEFAULT '',
      plot TEXT DEFAULT '',
      cast TEXT DEFAULT '',
      director TEXT DEFAULT '',
      genre TEXT DEFAULT '',
      releaseDate TEXT DEFAULT '',
      rating TEXT DEFAULT '',
      episodesFetched INTEGER NOT NULL DEFAULT 0,
      UNIQUE(playlistId, seriesId),
      FOREIGN KEY(playlistId) REFERENCES playlists(id)
    )
  `).run();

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
  db.prepare(`CREATE INDEX IF NOT EXISTS idx_channels_playlist_type_fav ON channels(playlistId, type, isFavourite)`).run();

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
  setImmediate(() => seedDefaultBackgrounds());
  // A hard quit mid-download leaves *.part behind — clear it before the Downloads page reads the folder.
  setImmediate(() => cleanupPartials());
  // An interrupted recording is salvageable, so it is finalized rather than deleted.
  setImmediate(() => void recoverStrayRecordings());

  // The renderer needs to know when a recording stops on its own (stream ended, disk full).
  // The destroyed check matters on the quit path: closing the window destroys it before
  // before-quit runs, and sending to a destroyed webContents throws — which would abort the
  // stopRecording() that is trying to save the capture.
  onRecordingStateChange(state => {
    if (win && !win.isDestroyed()) win.webContents.send('recording-state', state);
  });
});


// ─── EPG ─────────────────────────────────────────────────────────────────────

const epgPath = (playlistId: number) => path.join(dbDir, `epg-${playlistId}.xml`);

// Cache raw parsed entries per channel (not time-windowed) so both handlers share one parse.
const epgCache = new Map<number, { mtime: number; byChannel: Record<string, EpgEntry[]> }>();

function getEpgByChannel(playlistId: number): Record<string, EpgEntry[]> | null {
  const file = epgPath(playlistId);
  try {
    const mtime = fs.statSync(file).mtimeMs;
    const cached = epgCache.get(playlistId);
    if (cached && cached.mtime === mtime) return cached.byChannel;
    const byChannel = parseEpgXmlToChannels(fs.readFileSync(file, 'utf-8'));
    epgCache.set(playlistId, { mtime, byChannel });
    return byChannel;
  } catch {
    return null;
  }
}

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
interface EpgProgram { previous: EpgEntry | null; current: EpgEntry | null; upcoming: EpgEntry[]; }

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

function parseEpgXmlToChannels(xml: string): Record<string, EpgEntry[]> {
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
  for (const ch of Object.keys(byChannel)) {
    byChannel[ch].sort((a, b) => a.start - b.start);
  }
  return byChannel;
}

function computeEpgPrograms(byChannel: Record<string, EpgEntry[]>): Record<string, EpgProgram> {
  const now = Date.now();
  const twoHoursLater = now + 2 * 60 * 60 * 1000;
  const result: Record<string, EpgProgram> = {};
  for (const [ch, programs] of Object.entries(byChannel)) {
    const idx = programs.findIndex(p => p.start <= now && now < p.stop);
    if (idx === -1) continue;
    const upcoming = programs.filter(p => p.start >= now && p.start < twoHoursLater);
    result[ch] = { previous: programs[idx - 1] ?? null, current: programs[idx], upcoming };
  }
  return result;
}

ipcMain.handle('download-epg', async (_, playlistId: number) => {
  const playlist = db.prepare(`SELECT host, login, password, isFile, epg_last_downloaded FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return;
  const now = Date.now();
  if (playlist.epg_last_downloaded && (now - playlist.epg_last_downloaded) < 24 * 60 * 60 * 1000) {
    console.log(`[download-epg] skipping — last downloaded ${Math.round((now - playlist.epg_last_downloaded) / 3600000)}h ago (cache valid for 24h)`);
    return;
  }
  const host = (playlist.host ?? '').replace(/\/$/, '');
  if (!host || !playlist.login || !playlist.password) {
    console.error(`[download-epg] missing host/login/password for playlist ${playlistId}`);
    return;
  }
  const url = `${host}/xmltv.php?username=${playlist.login}&password=${playlist.password}`;
  console.log(`[download-epg] fetching ${url}`);
  try {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 120000);
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: abort.signal });
    clearTimeout(timeout);
    console.log(`[download-epg] response status: ${res.status}`);
    if (!res.ok) {
      console.error(`[download-epg] failed with status ${res.status}`);
      return;
    }
    const xml = await res.text();
    console.log(`[download-epg] got ${xml.length} bytes, saving to ${epgPath(playlistId)}`);
    fs.writeFileSync(epgPath(playlistId), xml, 'utf-8');
    db.prepare(`UPDATE playlists SET epg_last_downloaded = ? WHERE id = ?`).run(now, playlistId);
    console.log(`[download-epg] done`);
  } catch (e) {
    console.error(`[download-epg] unexpected error:`, e);
    logError('download-epg', e, { url });
  }
});

ipcMain.handle('force-download-epg', async (_, playlistId: number) => {
  const playlist = db.prepare(`SELECT host, login, password, isFile FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile) return { success: false };
  const host = (playlist.host ?? '').replace(/\/$/, '');
  if (!host || !playlist.login || !playlist.password) {
    console.error(`[force-download-epg] missing host/login/password for playlist ${playlistId}`);
    return { success: false };
  }
  const url = `${host}/xmltv.php?username=${playlist.login}&password=${playlist.password}`;
  console.log(`[force-download-epg] fetching ${url}`);
  try {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 120000);
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: abort.signal });
    clearTimeout(timeout);
    console.log(`[force-download-epg] response status: ${res.status}`);
    if (!res.ok) {
      console.error(`[force-download-epg] failed with status ${res.status}`);
      return { success: false };
    }
    const xml = await res.text();
    console.log(`[force-download-epg] got ${xml.length} bytes, saving to ${epgPath(playlistId)}`);
    fs.writeFileSync(epgPath(playlistId), xml, 'utf-8');
    db.prepare(`UPDATE playlists SET epg_last_downloaded = ? WHERE id = ?`).run(Date.now(), playlistId);
    console.log(`[force-download-epg] done`);
    return { success: true };
  } catch (e) {
    console.error(`[force-download-epg] unexpected error:`, e);
    logError('force-download-epg', e, { url });
    return { success: false };
  }
});

ipcMain.handle('get-vod-info', async (_, playlistId: number, vodUrl: string) => {
  const playlist = db.prepare(`SELECT host, login, password, isFile FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile || !playlist.host || !playlist.login) return null;
  const filename = vodUrl.split('/').pop() ?? '';
  const streamId = filename.split('.')[0];
  if (!streamId || isNaN(Number(streamId))) return null;
  const host = (playlist.host as string).replace(/\/$/, '');
  const url = `${host}/player_api.php?username=${playlist.login}&password=${playlist.password}&action=get_vod_info&vod_id=${streamId}`;
  try {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 15000);
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: abort.signal });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = await res.json() as any;
    return data?.info ?? null;
  } catch (e) {
    logError('get-vod-info', e, { url });
    return null;
  }
});

ipcMain.handle('get-epg-programs', (_, playlistId: number) => {
  const byChannel = getEpgByChannel(playlistId);
  if (!byChannel) return null;
  return computeEpgPrograms(byChannel);
});

ipcMain.handle('get-epg-day', (_, playlistId: number, channelKey: string) => {
  const byChannel = getEpgByChannel(playlistId);
  if (!byChannel) return null;
  const programs = byChannel[channelKey];
  if (!programs) return null;
  const today = new Date();
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const endOfDay = startOfDay + 86_400_000;
  return programs.filter(p => p.stop > startOfDay && p.start < endOfDay);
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
    logError('download-vod', e);
    return { completed: [], failed: items.map(i => i.meta?.name ?? i.fileName), cancelled: false };
  }
});

ipcMain.handle('cancel-download', () => {
  cancelDownload();
});

ipcMain.handle('list-downloads', () => listDownloads());

ipcMain.handle('get-downloads-count', () => countDownloads());

ipcMain.handle('delete-download', (_, filePath: string) => deleteDownload(filePath));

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
    logError('start-recording', e, { url });
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('stop-recording', async () => {
  try {
    return await stopRecording();
  } catch (e) {
    logError('stop-recording', e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('get-recording-state', () => getRecordingState());

