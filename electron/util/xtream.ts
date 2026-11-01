import type { Channel } from './m3u-parser';

// ─── API response types ───────────────────────────────────────────────────────

export interface XtreamCategory {
  category_id: string;
  category_name: string;
  parent_id: number;
}

export interface XtreamLiveStream {
  num: number;
  name: string;
  stream_type: 'live' | 'radio_streams';
  stream_id: number;
  stream_icon: string;
  epg_channel_id: string;
  added: string;
  is_adult: number;
  category_id: string;
  category_ids: number[];
  custom_sid: string | null;
  tv_archive: number;
  direct_source: string;
  tv_archive_duration: number;
}

export interface XtreamVodStream {
  num: number;
  name: string;
  stream_type: 'movie';
  stream_id: number;
  stream_icon: string;
  rating: string;
  rating_5based: number;
  tmdb: string;
  trailer: string;
  added: string;
  is_adult: number;
  category_id: string;
  category_ids: number[];
  container_extension: string;
  custom_sid: string | null;
  direct_source: string;
}

export interface XtreamRadioStream {
  num: number;
  name: string;
  stream_type: 'radio';
  stream_id: number;
  stream_icon: string;
  added: string;
  category_id: string;
  category_ids: number[];
  custom_sid: string | null;
  direct_source: string;
}

export interface XtreamSeriesListItem {
  num: number;
  name: string;
  series_id: number;
  cover: string;
  plot: string;
  cast: string;
  director: string;
  genre: string;
  releaseDate: string;
  release_date: string;
  last_modified: string;
  rating: string;
  rating_5based: string;
  backdrop_path: string[];
  youtube_trailer: string;
  tmdb: string;
  episode_run_time: string;
  category_id: string;
  category_ids: number[];
}

export interface XtreamSeriesEpisode {
  id: string;
  episode_num: number;
  title: string;
  container_extension: string;
  custom_sid: string | null;
  added: string;
  season: number;
  direct_source: string;
  info: {
    duration_secs: number;
    duration: string;
    bitrate: number;
    movie_image?: string;
    plot?: string;
  };
}

export interface XtreamSeriesInfo {
  info: {
    name: string;
    cover: string;
    plot: string;
    cast: string;
    director: string;
    genre: string;
    releaseDate: string;
    rating: string;
    category_id: string;
  };
  episodes: Record<string, XtreamSeriesEpisode[]>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const HEADERS = { 'User-Agent': 'okhttp/4.9.2' };

const toMap = async (res: Response): Promise<Record<string, string>> => {
  if (!res.ok) return {};
  try {
    const arr = await res.json();
    if (!Array.isArray(arr)) return {};
    return Object.fromEntries((arr as XtreamCategory[]).map(c => [c.category_id, c.category_name ?? '']));
  } catch {
    return {};
  }
};

// ─── Exports ──────────────────────────────────────────────────────────────────

/**
 * Parse a raw JSON array from a direct Xtream Codes API URL response
 * (e.g. player_api.php?action=get_live_streams returned directly)
 */
export const parseXtreamJSON = (
  arr: XtreamLiveStream[] | XtreamVodStream[],
  host: string,
  username: string,
  password: string,
  type: 'live' | 'vod',
  catMap: Record<string, string> = {}
): Channel[] => {
  const base = host.replace(/\/$/, '');
  return arr.map(s => {
    const cat = catMap[s.category_id] ?? '';
    const url = type === 'vod'
      ? `${base}/movie/${username}/${password}/${s.stream_id}.${ (s as XtreamVodStream).container_extension ?? 'mp4'}`
      : `${base}/${username}/${password}/${s.stream_id}`;
    return {
      name: s.name,
      tvgId: (s as XtreamLiveStream).epg_channel_id ?? '',
      tvgName: s.name,
      logo: s.stream_icon ?? '',
      category: cat,
      url,
      type,
      show: '', season: 0, episode: 0,
    };
  });
};

/**
 * Full Xtream Codes import: fetches live, VOD and series via player_api.php.
 * Used as fallback when the direct M3U URL fails (e.g. trial account 884).
 */
export interface XtreamFetchResult {
  channels: Channel[];
  seriesInfo: XtreamSeriesListItem[];
  complete: boolean;
}

export const fetchXtreamChannels = async (
  host: string,
  username: string,
  password: string
): Promise<XtreamFetchResult | null> => {
  const base = host.replace(/\/$/, '');
  const api = (action: string) =>
    `${base}/player_api.php?username=${username}&password=${password}&action=${action}`;

  const [liveCatRes, vodCatRes, seriesCatRes, liveRes, vodRes, seriesRes] = await Promise.all([
    fetch(api('get_live_categories'), { headers: HEADERS, signal: AbortSignal.timeout(60000) }),
    fetch(api('get_vod_categories'), { headers: HEADERS, signal: AbortSignal.timeout(60000) }),
    fetch(api('get_series_categories'), { headers: HEADERS, signal: AbortSignal.timeout(60000) }),
    fetch(api('get_live_streams'), { headers: HEADERS, signal: AbortSignal.timeout(60000) }),
    fetch(api('get_vod_streams'), { headers: HEADERS, signal: AbortSignal.timeout(60000) }),
    fetch(api('get_series'), { headers: HEADERS, signal: AbortSignal.timeout(60000) })
  ]);

  if (!liveRes.ok && !vodRes.ok && !seriesRes.ok) return null;

  const [liveCats, vodCats, seriesCats] = await Promise.all([
    toMap(liveCatRes), toMap(vodCatRes), toMap(seriesCatRes)
  ]);

  const channels: Channel[] = [];

  if (liveRes.ok) {
    const live = await liveRes.json() as XtreamLiveStream[];
    for (const s of live) {
      const category = liveCats[s.category_id] ?? 'Outros';
      channels.push({
        name: s.name,
        tvgId: s.epg_channel_id,
        tvgName: s.name,
        logo: s.stream_icon,
        category: category,
        url: `${base}/${username}/${password}/${s.stream_id}`,
        type: s.stream_type === 'radio_streams' || isRadio(category) ? 'radio' : 'live',
        show: '', season: 0, episode: 0,
      });
    }
  }

  if (vodRes.ok) {
    const vod = await vodRes.json() as XtreamVodStream[];
    for (const s of vod) {
      channels.push({
        name: s.name,
        tvgId: '',
        tvgName: s.name,
        logo: s.stream_icon,
        category: vodCats[s.category_id] ?? 'Outros',
        url: `${base}/movie/${username}/${password}/${s.stream_id}.${s.container_extension ?? 'mp4'}`,
        type: 'vod',
        show: '', season: 0, episode: 0,
      });
    }
  }

  const seriesInfo: XtreamSeriesListItem[] = [];

  if (seriesRes.ok) {
    const seriesList = await seriesRes.json() as XtreamSeriesListItem[];
    for (const s of seriesList) {
      seriesInfo.push(s);
      channels.push({
        name: s.name,
        tvgId: '',
        tvgName: s.name,
        logo: s.cover,
        category: seriesCats[s.category_id] ?? 'Outros',
        url: `${base}/series/${username}/${password}/${s.series_id}`,
        type: 'series',
        show: s.name,
        season: 0,
        episode: 0,
      });
    }
  }

  return { channels, seriesInfo, complete: [liveCatRes,vodCatRes,seriesCatRes,liveRes,vodRes,seriesRes].every(res=>res.ok) };
};

const isRadio = (category: string): boolean => {
  const c = category.trim().toLowerCase();
  return c === 'radio' || c === 'radios' || c === 'rádios' || c === 'rádio';
};