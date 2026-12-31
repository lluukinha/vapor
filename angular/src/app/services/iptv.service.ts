import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

@Injectable({ providedIn: 'root' })
export class IptvService {
  private _http = inject(HttpClient);

  public isVod(url: string): boolean {
    const lower = url.toLowerCase();
    return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
  }

  getDuration(url: string) {
    return this._http.get<{ duration: number; live: boolean }>(`${window.electronAPI.proxyBase}/duration`, { params: { url } });
  }
}