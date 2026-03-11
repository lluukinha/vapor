import { inject, Injectable } from '@angular/core';
import { ISession } from '../models/session.model';
import { BehaviorSubject, filter, map } from 'rxjs';
import { ChannelCategory, IChannel } from '../models/channel.model';
import { Router } from '@angular/router';

@Injectable({ providedIn: 'root' })
export class ElectronService {

  private readonly _router = inject(Router);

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

  public seriesCategories$ = this._channelGroups$
    .pipe(
      filter(v => !!v),
      map(channelGroups => channelGroups!.series)
    );

  fetchText(url: string): Promise<Response> {
    return fetch(`http://localhost:3333/playlist?name=teste&url=${encodeURIComponent(url)}`);
  }

  getPlaylist(name: string): Promise<Response> {
    return fetch(`http://localhost:3333/localPlaylist?name=${name}`);
  }

  saveFile(name: string, file: any) : Promise<Response> {
    const formData = new FormData();
    formData.append('name', name);
    formData.append('file', file);

    return fetch('http://localhost:3333/upload-playlist', {
      method: 'POST',
      body: formData,
    });
  }

  saveSession(data: ISession): Promise<boolean> {
    return window.electronAPI.saveSession(data);
  }

  savePlaylist(playlistInfo: any, data: any) {
    return window.electronAPI.savePlaylist(playlistInfo, data);
  }

  deletePlaylist(playlistId: number) {
    return window.electronAPI.deletePlaylist(playlistId);
  }

  setDefaultPlaylist(playlistId: number) {
    return window.electronAPI.setDefaultPlaylist(playlistId);
  }

  getPlaylists() {
    return window.electronAPI.getPlaylists();
  }

  quit() {
    return window.electronAPI.quit();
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

  async logout() {
    await (window as any).electronAPI.removeSession();
    this._router.navigateByUrl('/login');
  }

  private toCategories(groups: Record<string, IChannel[]>): ChannelCategory[] {
    return Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, channels]) => ({ name, channels: channels.sort((a, b) => a.name.localeCompare(b.name)) }));
  }
}