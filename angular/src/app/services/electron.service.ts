import { Injectable } from '@angular/core';
import { ISession } from '../models/session.model';

@Injectable({ providedIn: 'root' })
export class ElectronService {
  fetchText(url: string): Promise<string> {
    return window.electronAPI.fetchText(url);
  }

  saveSession(data: ISession): Promise<boolean> {
    return window.electronAPI.saveSession(data);
  }

  private isElectron(): boolean {
    return typeof window !== 'undefined'
      && !!(window as any).electronAPI;
  }

  // loadSession(): Promise<ISession> {
  //   return window.electronAPI.loadSession();
  // }
  async loadSession() {
    if (!this.isElectron()) {
      console.warn('Electron API não disponível (SSR / browser)');
      return null;
    }

    return (window as any).electronAPI.loadSession();
  }
}