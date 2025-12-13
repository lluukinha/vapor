import { Injectable } from '@angular/core';
import { IChannel, MediaTypeEnum, ParsedPlaylist } from '../models/channel.model';

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

@Injectable({ providedIn: 'root' })
export class IptvService {

  private isVod(url: string): boolean {
    const lower = url.toLowerCase();
    return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
  }

  parseM3U(text: string): ParsedPlaylist {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  const result: ParsedPlaylist = {
    [MediaTypeEnum.LIVE]: {},
    [MediaTypeEnum.VOD]: {}
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!line.startsWith('#EXTINF')) continue;

    const url = lines[i + 1];
    if (!url || url.startsWith('#')) continue;

    const name = this.getName(line);
    const group = this.extract(line, /group-title="([^"]*)"/) || 'Outros';

    const type: MediaTypeEnum = this.isVod(url) ? MediaTypeEnum.VOD : MediaTypeEnum.LIVE;

    const channel: IChannel = {
      name,
      tvgId: this.extract(line, /tvg-id="([^"]*)"/),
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