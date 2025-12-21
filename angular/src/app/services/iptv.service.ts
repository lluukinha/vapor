import { inject, Injectable } from '@angular/core';
import { IChannel, MediaTypeEnum, ParsedPlaylist } from '../models/channel.model';
import { HttpClient } from '@angular/common/http';

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

@Injectable({ providedIn: 'root' })
export class IptvService {
  private _http = inject(HttpClient);

  private isVod(url: string): boolean {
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

  parseM3U(text: string): ParsedPlaylist {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

    const result: ParsedPlaylist = {
      [MediaTypeEnum.LIVE]: {},
      [MediaTypeEnum.VOD]: {},
      [MediaTypeEnum.SERIES]: {}
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith('#EXTINF')) continue;

      const url = lines[i + 1];
      if (!url || url.startsWith('#')) continue;

      const name = this.getName(line);
      const group = this.extract(line, /group-title="([^"]*)"/) || 'Outros';

      let type: MediaTypeEnum;

      if (this.isVod(url)) {
        type = this.isSeries(name) ? MediaTypeEnum.SERIES : MediaTypeEnum.VOD;
      } else {
        type = MediaTypeEnum.LIVE;
      }

      const tvgId = this.extract(line, /tvg-id="([^"]*)"/);

      const channel: IChannel = {
        id: `${tvgId}_${i}`,
        name,
        tvgId,
        tvgName: this.extract(line, /tvg-name="([^"]*)"/),
        logo: this.extract(line, /tvg-logo="([^"]*)"/),
        group,
        url,
        type
      };

      const bucket = result[type];

      if (!bucket[group]) {
        bucket[group] = [];
      }

      bucket[group].push(channel);
    }

    return result;
  }

  getDuration(url: string) {
    return this._http.get<{ duration: number; live: boolean }>(`http://localhost:3333/duration`, { params: { url } });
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