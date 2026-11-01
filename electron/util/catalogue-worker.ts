import { parentPort, workerData } from 'worker_threads';
import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import { parseM3U } from './m3u-parser';
import { fetchXtreamChannels, parseXtreamJSON } from './xtream';

const dbDir: string = workerData.dbDir;
const db = new Database(path.join(dbDir, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
const handlers = new Map<string, (event: any, ...args: any[]) => any>();
const ipcMain = { handle: (name: string, handler: (event: any, ...args: any[]) => any) => handlers.set(name, handler) };
const categoryCache = new Map<string, any[]>();
const refreshJobs = new Map<number, Promise<any>>();
const readOnly = new Set(['get-channel-page','get-series-info','get-playlists','get-settings','get-home','get-categories','get-channels','get-show-episodes','get-series-info-map','get-resume-channels','get-epg-programs','get-epg-day','get-vod-info']);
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


  try { db.prepare(`ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`).run(); } catch {}
  db.exec('CREATE INDEX IF NOT EXISTS idx_channels_resume ON channels(playlistId,type,show,id) WHERE currentTime>0 AND isHidden=0 AND isBlocked=0');
  db.exec('CREATE INDEX IF NOT EXISTS idx_channels_show ON channels(playlistId,type,show,season,episode)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_channels_category_cover ON channels(playlistId,type,category,isBlocked,isHidden)');

// Contains search keeps its existing LIKE semantics; trigrams accelerate 3+ character terms.
const hadSearch = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='channels_search'").get();
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS channels_search USING fts5(name, content='channels', content_rowid='id', tokenize='trigram');
  CREATE TRIGGER IF NOT EXISTS channels_search_insert AFTER INSERT ON channels BEGIN
    INSERT INTO channels_search(rowid,name) VALUES(new.id,new.name);
  END;
  CREATE TRIGGER IF NOT EXISTS channels_search_delete AFTER DELETE ON channels BEGIN
    INSERT INTO channels_search(channels_search,rowid,name) VALUES('delete',old.id,old.name);
  END;
  CREATE TRIGGER IF NOT EXISTS channels_search_update AFTER UPDATE OF name ON channels BEGIN
    INSERT INTO channels_search(channels_search,rowid,name) VALUES('delete',old.id,old.name);
    INSERT INTO channels_search(rowid,name) VALUES(new.id,new.name);
  END;
`);
if (!hadSearch) db.prepare("INSERT INTO channels_search(channels_search) VALUES('rebuild')").run();
try { db.exec("ALTER TABLE series_info ADD COLUMN lastModified TEXT NOT NULL DEFAULT ''"); } catch {}

const searchClause = (term?: string) => !term ? '' : term.length >= 3
  ? 'AND id IN (SELECT rowid FROM channels_search WHERE name LIKE @filter)'
  : 'AND LOWER(name) LIKE @filter';

// Channel lists retain their import order. The existing playlist/type/category indexes
// already include the row ID; remove the alphabetical index added with pagination.
db.exec('DROP INDEX IF EXISTS idx_channels_page');
db.exec('CREATE INDEX IF NOT EXISTS idx_series_name ON series_info(playlistId,name)');

ipcMain.handle('get-channel-page', (_, playlistId: number, type: string, category: string, filter = '', showHidden = false, offset = 0, limit = 150) => {
  const size = Math.max(1, Math.min(300, Math.floor(limit) || 150));
  const start = Math.max(0, Math.floor(offset) || 0);
  if (category === '__search__' && !filter) return { items: [], hasMore: false };
  const where = `playlistId=@playlistId AND type=@type
    ${category==='__favourites__' ? 'AND isFavourite=1' : category==='__search__' || type==='radio' ? '' : 'AND category=@category'}
    ${showHidden ? '' : 'AND isHidden=0'} ${searchClause(filter)}`;
  // A grid needs one representative per show; opening it requests the actual episode list.
  const select = type==='series'
    ? `id IN (SELECT MIN(id) FROM channels WHERE ${where} GROUP BY show)`
    : where;
  const order = type === 'series' ? 'show COLLATE NOCASE,id' : 'id';
  const items = db.prepare(`SELECT id,name,tvgId,tvgName,logo,category,url,type,show,season,episode,duration,currentTime,isBlocked,isHidden,isFavourite
    FROM channels WHERE ${select} ORDER BY ${order} LIMIT @limit OFFSET @offset`)
    .all({ playlistId,type,category,filter:`%${filter.toLowerCase()}%`,limit:size+1,offset:start });
  return { items: items.slice(0,size), hasMore: items.length>size };
});

ipcMain.handle('get-series-info', (_, playlistId: number, name: string) => db.prepare('SELECT * FROM series_info WHERE playlistId=? AND name=?').get(playlistId,name) ?? null);

function channelKey(channel: any, provider: boolean): string {
  // Provider IDs survive account/password changes; arbitrary M3U URLs retain their full identity.
  const identity = provider ? channel.url.split('/').pop()?.split('?')[0].split('.')[0] : channel.url;
  return `${channel.type}:${identity}`;
}

function syncChannels(playlistId: number, channels: any[], provider: boolean, scopeShow?: string): void {
  const existing = db.prepare(`SELECT * FROM channels WHERE playlistId=? ${scopeShow !== undefined ? "AND type='series' AND show=?" : ''}`)
    .all(...(scopeShow !== undefined ? [playlistId, scopeShow] : [playlistId])) as any[];
  const byKey = new Map(existing.map(c => [channelKey(c, provider), c]));
  const seen = new Set<number>();
  const byShow = new Map<string, any[]>();
  for (const c of existing) {
    if (c.type !== 'series') continue;
    const rows = byShow.get(c.show) ?? [];
    rows.push(c); byShow.set(c.show, rows);
  }
  const fields = ['name','tvgId','tvgName','logo','category','url','type','show','season','episode','plot','thumbnail'];
  const insert = db.prepare(`INSERT INTO channels(playlistId,${fields.join(',')},duration,isBlocked,isHidden,isFavourite) VALUES(@playlistId,${fields.map(f=>'@'+f).join(',')},@duration,@isBlocked,@isHidden,@isFavourite)`);
  const update = db.prepare(`UPDATE channels SET ${fields.map(f=>`${f}=@${f}`).join(',')},duration=CASE WHEN @duration>0 THEN @duration ELSE duration END WHERE id=@id`);
  const remove = db.prepare('DELETE FROM channels WHERE id=?');
  for (const channel of channels) {
    // Keep downloaded episode metadata and progress until the selected show's fresh response arrives.
    if (scopeShow === undefined && provider && channel.type==='series' && channel.season===0 && channel.episode===0) {
      const episodes = byShow.get(channel.show);
      if (episodes?.some(c => c.season > 0 || c.episode > 0)) {
        for (const ep of episodes) seen.add(ep.id);
        continue;
      }
    }
    const flags = scopeShow !== undefined ? existing[0] : undefined;
    const values: any = { playlistId, duration: channel.duration ?? 0,
      isBlocked: flags?.isBlocked ?? 0, isHidden: flags?.isHidden ?? 0, isFavourite: flags?.isFavourite ?? 0 };
    for (const field of fields) values[field] = channel[field] ?? (field==='season'||field==='episode' ? 0 : '');
    const previous = byKey.get(channelKey(channel, provider));
    if (previous) {
      seen.add(previous.id);
      if (fields.some(f => (previous[f] ?? '') !== values[f]) || (values.duration > 0 && previous.duration !== values.duration)) {
        update.run({ ...values, id: previous.id });
      }
    } else {
      const id = Number(insert.run(values).lastInsertRowid);
      seen.add(id);
      byKey.set(channelKey(channel, provider), { ...values, id });
    }
  }
  for (const row of existing) if (!seen.has(row.id)) remove.run(row.id);
}

ipcMain.handle('update-settings', (_, name: string, pin: string, language: string) => {
  return db.prepare(`UPDATE settings SET name = @name, pin = @pin, language = @language`).run({ name, pin, language });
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



const FAVOURITES_CATEGORY = '__favourites__';
// Live only: while a filter is set, every matching channel regardless of its own category.
const SEARCH_CATEGORY = '__search__';

ipcMain.handle('get-categories', (_, playlistId: number, type: string, filter?: string) => {
  const hasFilter = !!filter?.length;
  const cacheKey = `${playlistId}:${type}`;
  if (!hasFilter && categoryCache.has(cacheKey)) return categoryCache.get(cacheKey);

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
    ${searchClause(filter)}
    GROUP BY category
    `).all({ playlistId, type, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` })}) as any[];

  if (type === 'live') {
    const filterParams = { playlistId, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` }) };
    const favCount = (db.prepare(`
      SELECT COUNT(1) as n FROM channels
      WHERE playlistId = @playlistId AND type = 'live' AND isFavourite = 1
      ${searchClause(filter)}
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

  if (!hasFilter) {
    if (categoryCache.size >= 24) categoryCache.delete(categoryCache.keys().next().value!);
    categoryCache.set(cacheKey, categories);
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
      ${searchClause(filter)}
      ORDER BY id
    `).all({ playlistId, type, ...(hasFilter && { filter: `%${filter.toLowerCase()}%` })});
  }

  if (category === SEARCH_CATEGORY) {
    // Without a term this would be every live channel — clearing a search briefly asks for exactly that.
    if (!hasFilter) return [];
    return db.prepare(`
      SELECT * FROM channels
      WHERE playlistId = @playlistId
      AND type = @type
      ${searchClause(filter)}
      ORDER BY id
    `).all({ playlistId, type, filter: `%${filter.toLowerCase()}%` });
  }

  return db.prepare(`
    SELECT * FROM channels
    WHERE playlistId = @playlistId
    AND type = @type
    ${type !== 'radio' ? 'AND category = @category' : ''}
    ${searchClause(filter)}
    ORDER BY id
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
    INSERT INTO series_info (playlistId, seriesId, name, cover, backdrop, plot, cast, director, genre, releaseDate, rating, episodesFetched, lastModified)
    VALUES (@playlistId, @seriesId, @name, @cover, @backdrop, @plot, @cast, @director, @genre, @releaseDate, @rating, 0, @lastModified)
    ON CONFLICT(playlistId, seriesId) DO UPDATE SET
      name = excluded.name, cover = excluded.cover, backdrop = excluded.backdrop,
      plot = excluded.plot, cast = excluded.cast, director = excluded.director,
      genre = excluded.genre, releaseDate = excluded.releaseDate, rating = excluded.rating,
      episodesFetched = CASE WHEN series_info.lastModified = excluded.lastModified THEN series_info.episodesFetched ELSE 0 END,
      lastModified = excluded.lastModified
  `);
  db.transaction(() => {
    const incoming = new Set(seriesList.map(s => Number(s.series_id)));
    const remove = db.prepare('DELETE FROM series_info WHERE playlistId=? AND seriesId=?');
    for (const row of db.prepare('SELECT seriesId FROM series_info WHERE playlistId=?').all(playlistId) as any[]) {
      if (!incoming.has(row.seriesId)) remove.run(playlistId,row.seriesId);
    }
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
        lastModified: s.last_modified ?? '',
      });
    }
  })();
};

ipcMain.handle('get-series-info-map', (_, playlistId: number) => {
  const rows = db.prepare(`SELECT seriesId,name,episodesFetched FROM series_info WHERE playlistId = ?`).all(playlistId) as any[];
  const map: Record<string, any> = {};
  for (const r of rows) map[r.name] = r;
  return map;
});

ipcMain.handle('fetch-series-episodes', async (_, playlistId: number, channelId: number) => {
  const playlist = db.prepare(`SELECT * FROM playlists WHERE id = ?`).get(playlistId) as any;
  const channel = db.prepare(`SELECT * FROM channels WHERE id = ?`).get(channelId) as any;
  if (!playlist || !channel) return { success: false };

  const seriesMetadata = db.prepare('SELECT seriesId FROM series_info WHERE playlistId=? AND name=?').get(playlistId,channel.show) as any;
  const seriesId = seriesMetadata?.seriesId ?? channel.url?.split('/').pop();
  if (!seriesId) return { success: false };

  const base = (playlist.host ?? '').replace(/\/$/, '');
  const url = `${base}/player_api.php?username=${playlist.login}&password=${playlist.password}&action=get_series_info&series_id=${seriesId}`;

  let info: any;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(15000) });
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

  try {
    db.transaction(() => {
      const episodes: any[] = [];
      for (const [seasonKey, eps] of Object.entries(info.episodes) as [string, any[]][]) {
        if (!Array.isArray(eps)) continue;
        for (const ep of eps) {
          const season = ep.season ?? (parseInt(seasonKey, 10) || 0);
          const episode = ep.episode_num ?? ep.num ?? 0;
          const ext = ep.container_extension ?? 'mkv';
          episodes.push({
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
      if (!episodes.length) throw new Error('Provider returned no episodes');
      syncChannels(playlistId, episodes, true, channel.show);
      db.prepare('UPDATE series_info SET episodesFetched=1 WHERE playlistId=? AND seriesId=?').run(playlistId,seriesId);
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

  let channels: any[] | null = null;
  let seriesInfo: any[] | undefined;
  try {
    if (playlist.host && playlist.login) {
      console.log(`[refresh-playlist] trying Xtream API for ${playlist.host}`);
      const result = await fetchXtreamChannels(playlist.host, playlist.login, playlist.password);
      if (result) {
        if (!result.complete) return { success: false };
        channels = result.channels;
        seriesInfo = result.seriesInfo;
        console.log(`[refresh-playlist] Xtream API: ${channels.length} channels`);
      } else {
        console.error(`[refresh-playlist] Xtream API failed — falling back to direct URL`);
      }
    }

    if (!channels) {
      console.log(`[refresh-playlist] fetching direct URL: ${playlist.url}`);
      const response = await fetch(playlist.url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(60000) });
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

  if (!channels.length) return { success: false }; // Do not replace a working catalogue with an empty provider response.
  db.transaction(() => {
    // The playlist may have been removed while its network request was pending.
    if (!db.prepare('SELECT 1 FROM playlists WHERE id=?').get(playlistId)) throw new Error('Playlist no longer exists');
    if (seriesInfo) upsertSeriesInfo(playlistId, seriesInfo);
    syncChannels(playlistId, channels!, !!(playlist.host && playlist.login));
    db.prepare('UPDATE playlists SET last_refreshed=? WHERE id=?').run(Date.now(),playlistId);
  })();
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
        const response = await fetch(playlistInfo.url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(60000) });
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

  if (!channels.length) return null;
  return db.transaction(() => {
    const playlistId = Number(db.prepare(`INSERT INTO playlists(name,url,host,login,password,isFile,last_refreshed) VALUES(?,?,?,?,?,?,?)`)
      .run(playlistInfo.name,playlistInfo.url ?? '',playlistInfo.host ?? '',playlistInfo.login ?? '',playlistInfo.password ?? '',playlistInfo.isFile ? 1 : 0,Date.now()).lastInsertRowid);
    syncChannels(playlistId, channels!, !!(playlistInfo.host && playlistInfo.login));
    if (xtreamSeriesInfo.length) upsertSeriesInfo(playlistId,xtreamSeriesInfo);
    db.prepare('UPDATE settings SET defaultPlaylistId=?').run(playlistId);
    return playlistId;
  })();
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
    if (epgCache.size >= 2) epgCache.delete(epgCache.keys().next().value!);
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

function computeEpgPrograms(byChannel: Record<string, EpgEntry[]>, keys?: string[]): Record<string, EpgProgram> {
  const now = Date.now();
  const twoHoursLater = now + 2 * 60 * 60 * 1000;
  const result: Record<string, EpgProgram> = {};
  const entries: [string, EpgEntry[]][] = keys
    ? [...new Set(keys)].filter(key => !!byChannel[key]).map(key => [key, byChannel[key]])
    : Object.entries(byChannel);
  for (const [ch, programs] of entries) {
    let low=0, high=programs.length;
    while (low<high) {
      const mid=(low+high)>>>1;
      if (programs[mid].start<=now) low=mid+1; else high=mid;
    }
    const idx=low-1;
    if (idx<0 || programs[idx].stop<=now) continue;
    const upcoming: EpgEntry[]=[];
    for (let i=low;i<programs.length && programs[i].start<twoHoursLater;i++) upcoming.push(programs[i]);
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
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(120000) });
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
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(120000) });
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

const vodInfoCache = new Map<string, { expires: number; value: any }>();
ipcMain.handle('get-vod-info', async (_, playlistId: number, vodUrl: string) => {
  const cacheKey = `${playlistId}:${vodUrl}`;
  const cached = vodInfoCache.get(cacheKey);
  if (cached && cached.expires>Date.now()) return cached.value;
  const playlist = db.prepare(`SELECT host, login, password, isFile FROM playlists WHERE id = ?`).get(playlistId) as any;
  if (!playlist || playlist.isFile || !playlist.host || !playlist.login) return null;
  const filename = vodUrl.split('/').pop() ?? '';
  const streamId = filename.split('.')[0];
  if (!streamId || isNaN(Number(streamId))) return null;
  const host = (playlist.host as string).replace(/\/$/, '');
  const url = `${host}/player_api.php?username=${playlist.login}&password=${playlist.password}&action=get_vod_info&vod_id=${streamId}`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.2' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const data = await res.json() as any;
    const value=data?.info ?? null;
    if (vodInfoCache.size>=128) vodInfoCache.delete(vodInfoCache.keys().next().value!);
    vodInfoCache.set(cacheKey,{ value,expires:Date.now()+(value ? 600000 : 10000) });
    return value;
  } catch (e) {
    logError('get-vod-info', e, { url });
    return null;
  }
});

ipcMain.handle('get-epg-programs', (_, playlistId: number, keys?: string[]) => {
  const byChannel = getEpgByChannel(playlistId);
  if (!byChannel) return null;
  return computeEpgPrograms(byChannel, keys);
});

ipcMain.handle('get-epg-day', (_, playlistId: number, channelKey: string) => {
  const byChannel = getEpgByChannel(playlistId);
  if (!byChannel) return null;
  const programs = byChannel[channelKey];
  if (!programs) return null;
  const today = new Date();
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()+1).getTime();
  return programs.filter(p => p.stop > startOfDay && p.start < endOfDay);
});


parentPort!.on('message', async ({ id, method, args }) => {
  try {
    const handler = handlers.get(method);
    if (!handler) throw new Error(`Unknown catalogue operation: ${method}`);
    let result: any;
    if (method === 'refresh-playlist') {
      const key = args[0];
      let job = refreshJobs.get(key);
      if (!job) {
        job = Promise.resolve(handler(null, ...args)).finally(() => refreshJobs.delete(key));
        refreshJobs.set(key, job);
      }
      result = await job;
    } else result = await handler(null, ...args);
    if (!readOnly.has(method)) categoryCache.clear();
    parentPort!.postMessage({ id, result });
  } catch (error) {
    categoryCache.clear();
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
parentPort!.postMessage({ ready: true });
