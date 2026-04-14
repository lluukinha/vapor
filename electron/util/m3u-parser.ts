export interface Channel {
  name: string;
  tvgId: string | undefined;
  tvgName: string | undefined;
  logo: string;
  category: string;
  url: string;
  type: string | null;
  show: string;
  season: number;
  episode: number;
}

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

const extract = (text: string, regex: RegExp): string | undefined => {
  const match = text.match(regex);
  return match ? match[1] : undefined;
};

const getName = (extinf: string): string => {
  const parts = extinf.split(',');
  return parts.length > 1 ? parts[parts.length - 1].trim() : 'Unknown';
};

const isRadio = (category: string): boolean => {
  const c = category.trim().toLowerCase();
  return c === 'radio' || c === 'radios';
};

const isVod = (url: string): boolean => {
  const lower = url.toLowerCase();
  return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
};

const isSeries = (name: string): boolean => {
  const n = name.toLowerCase();
  return (
    /s\d{1,2}e\d{1,2}/i.test(n) ||
    /s\d{1,2} e\d{1,2}/i.test(n) ||
    /\d{1,2}x\d{1,2}/i.test(n) ||
    /season\s?\d+/i.test(n)
  );
};

const parseSeriesInfo = (name: string): { show: string; season: number; episode: number } | null => {
  const match =
    name.match(/(.+?)\s*[Ss](\d{1,2})[Ee](\d{1,2})/) ||
    name.match(/(.+?)\s*[Ss](\d{1,2}) [Ee](\d{1,2})/) ||
    name.match(/(.+?)\s*(\d{1,2})x(\d{1,2})/);
  if (!match) return null;
  return { show: match[1].trim(), season: Number(match[2]), episode: Number(match[3]) };
};

export const parseM3U = (text: string): Channel[] => {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const channels: Channel[] = [];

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
    let type: string | null = null;
    let show = '';
    let season = 0;
    let episode = 0;

    if (isRadio(category)) {
      type = 'radio';
    } else if (isSeries(name)) {
      const info = parseSeriesInfo(name);
      if (info) {
        type = 'series';
        show = info.show;
        season = info.season;
        episode = info.episode;
      } else {
        type = 'live';
      }
    } else if (isVod(url)) {
      type = 'vod';
    } else {
      type = 'live';
    }

    channels.push({ name, tvgId, tvgName, logo, category, url, type, show, season, episode });
  }

  return channels;
};
