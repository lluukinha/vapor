import { inject, Injectable } from '@angular/core';
import { IChannel, MediaTypeEnum, ParsedPlaylist, SeriesGroups } from '../models/channel.model';
import { HttpClient } from '@angular/common/http';
import { map } from 'rxjs';

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

@Injectable({ providedIn: 'root' })
export class IptvService {
  private _http = inject(HttpClient);

  public isVod(url: string): boolean {
    const lower = url.toLowerCase();
    return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
  }

  private isSeries(name: string): boolean {
    const n = name.toLowerCase();
    return (
      /s\d{1,2}e\d{1,2}/i.test(n) ||   // S01E01, S1E1
      /s\d{1,2} e\d{1,2}/i.test(n) ||   // S01 E01, S1 E1
      /\d{1,2}x\d{1,2}/i.test(n) ||    // 1x01
      /season\s?\d+/i.test(n)          // Season 1
    );
  }

  private parseSeriesInfo(name: string): { show: string; season: number; episode: number; } | null {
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

  parseM3U(text: string): ParsedPlaylist {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const result: ParsedPlaylist = {
      [MediaTypeEnum.LIVE]: {},
      [MediaTypeEnum.VOD]: {},
      [MediaTypeEnum.SERIES]: {}
    };

    const setSeasonFromSeries = (line: string, group: string, channel: Partial<IChannel>) => {
      const info = this.parseSeriesInfo(this.getName(line));
      if (!info) return null;

      const { show, season, episode } = info;

      if (!result[MediaTypeEnum.SERIES][group]) {
        result[MediaTypeEnum.SERIES][group] = [];
      }

      let series = result[MediaTypeEnum.SERIES][group]?.find(s => s.name === show);

      // if there is series but without logo and current line has logo, change to current one
      if (!!series && series.logo.length === 0 && channel.logo!.length > 0) {
        series.logo = channel.logo!;
      }
      // 🔎 find or create series
      else if (!series) {
        series = { name: show, seasons: [], logo: channel.logo! };
        result[MediaTypeEnum.SERIES][group].push(series);
      }

        // 🔎 find or create season
        let seasonObj = series.seasons.find(s => s.season === season);
        if (!seasonObj) {
          seasonObj = { season, episodes: [] };
          series.seasons!.push(seasonObj);
        }

        seasonObj.episodes.push({
          ...{ ...channel, type: MediaTypeEnum.SERIES } as IChannel,
          episode
        });

        return seasonObj;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith('#EXTINF')) continue;

      const url = lines[i + 1];
      if (!url || url.startsWith('#')) continue;

      const tvgId = this.extract(line, /tvg-id="([^"]*)"/);
      const id = `${tvgId}_${i}`;
      const logo = this.extract(line, /tvg-logo="([^"]*)"/) || '';
      const name = this.getName(line);
      const group = this.extract(line, /group-title="([^"]*)"/) || 'Outros';
      const tvgName = this.extract(line, /tvg-name="([^"]*)"/);
      const channel: Partial<IChannel> = { id, name, tvgId, tvgName, logo, group, url };

      if (this.isSeries(name)) {
        setSeasonFromSeries(line, group, channel);
        continue;
      }

      const type = this.isVod(url) ? MediaTypeEnum.VOD : MediaTypeEnum.LIVE;
      const bucket = result[type];
      if (!bucket[group]) bucket[group] = [];
      bucket[group].push({ ...channel, type } as IChannel);
    }

    return result;
  }

  getDuration(url: string) {
    return this._http.get<{ duration: number; live: boolean }>(`http://localhost:3333/duration`, { params: { url } });
  }

  killCurrent() {
    return this._http.get<void>(`http://localhost:3333/kill-ffmpeg`);
  }

  private extract(text: string, regex: RegExp): string | undefined {
    const match = text.match(regex);
    return match ? match[1] : undefined;
  }

  private getName(extinf: string): string {
    const parts = extinf.split(',');
    return parts.length > 1
      ? parts[parts.length - 1].trim()
      : 'Unknown';
  }
}