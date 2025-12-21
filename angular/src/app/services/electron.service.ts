import { inject, Injectable } from '@angular/core';
import { ISession } from '../models/session.model';
import { BehaviorSubject, filter, map } from 'rxjs';
import { ChannelCategory, ChannelGroups, IChannel, ISeriesShow, MediaTypeEnum } from '../models/channel.model';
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
      map(channelGroups => this.groupSeries(channelGroups!.series))
    );

  fetchText(url: string): Promise<string> {
    return window.electronAPI.fetchText(url);
  }

  saveSession(data: ISession): Promise<boolean> {
    return window.electronAPI.saveSession(data);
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

  private groupSeries(seriesByCategory: ChannelGroups): Record<string, ISeriesShow[]> {
    const result: Record<string, ISeriesShow[]> = {};

    Object.entries(seriesByCategory).forEach(([category, channels]) => {
      result[category] = [];

      channels.forEach(channel => {
        const info = this.parseSeriesInfo(channel.name);
        if (!info) return;

        const { show, season, episode } = info;

        // 🔎 encontra ou cria a série
        let series = result[category].find(s => s.name === show);
        if (!series) {
          series = { name: show, seasons: [] };
          result[category].push(series);
        }

        // 🔎 encontra ou cria a temporada
        let seasonObj = series.seasons.find(s => s.season === season);
        if (!seasonObj) {
          seasonObj = { season, episodes: [] };
          series.seasons.push(seasonObj);
        }

        seasonObj.episodes.push({
          ...channel,
          episode
        });
      });

      // 🔢 ordenar temporadas e episódios
      result[category].forEach(series => {
        series.seasons.sort((a, b) => a.season - b.season);
        series.seasons.forEach(season => season.episodes.sort((a: any, b: any) => a.episode - b.episode));
      });
    });

    return result;
  }
}