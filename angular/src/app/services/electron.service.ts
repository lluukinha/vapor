import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ElectronService {
  fetchText(url: string): Promise<string> {
    return window.electronAPI.fetchText(url);
  }
}