import { Injectable } from '@angular/core';
import { ISession } from '../models/session.model';
import { BehaviorSubject, filter, map } from 'rxjs';
import { ChannelCategory, IChannel } from '../models/channel.model';

@Injectable({ providedIn: 'root' })
export class ElectronService {

  private _session$ = new BehaviorSubject<ISession | null>(null);
  private _channelGroups$ = this._session$.pipe(filter(s => !!s), map(s => s.channels));

  public hasSession$ = this._session$.pipe(map(s => !!s));

  public liveCategories$ = this._channelGroups$
    .pipe(
      filter(v => !!v),
      map(channelGroups => this.toCategories(channelGroups!.live))
    );

  public vodCategories$ = this._channelGroups$
    .pipe(
      filter(v => !!v),
      map(channelGroups => this.toCategories(channelGroups!.vod))
    );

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

  async loadSession() {
    if (!this.isElectron()) {
      console.warn('Electron API não disponível (SSR / browser)');
      return null;
    }

    const session = await (window as any).electronAPI.loadSession();
    this._session$.next(session);

    return session;
  }

  removeSession() {
    this._session$.next(null);
  }

  private toCategories(groups: Record<string, IChannel[]>): ChannelCategory[] {
      return Object.entries(groups)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, channels]) => ({ name, channels: channels.sort((a, b) => a.name.localeCompare(b.name)) }));
    }
}