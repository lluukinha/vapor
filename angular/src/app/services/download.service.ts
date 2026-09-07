import { inject, Injectable, NgZone } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { IChannel, ISeriesSeason, ISeriesShow } from '../models/channel.model';
import { DownloadItem, DownloadResult } from '../../types/electron';
import { DownloadDialog } from '../components/download-dialog/download-dialog';
import { DialogService } from './dialog.service';

@Injectable({ providedIn: 'root' })
export class DownloadService {
  private readonly _dialog = inject(MatDialog);
  private readonly _dialogService = inject(DialogService);
  private readonly _transloco = inject(TranslocoService);
  private readonly _router = inject(Router);
  private readonly _zone = inject(NgZone);

  private _isRunning = false;

  private get _t() {
    return (key: string, params?: Record<string, unknown>) =>
      this._transloco.translate(key, params) as string;
  }

  private _isElectron(): boolean {
    return typeof window !== 'undefined' && !!(window as any).electronAPI;
  }

  /** Only remote sources can be downloaded — a local-file playlist has nothing to fetch. */
  public canDownload(channel: IChannel | null | undefined): boolean {
    return !!channel?.url && /^https?:/i.test(channel.url);
  }

  private _padded(value: number | undefined): string {
    return (value ?? 0).toString().padStart(2, '0');
  }

  private _itemFor(channel: IChannel): DownloadItem {
    const isEpisode = !!channel.show && (channel.season != null || channel.episode != null);

    const fileName = isEpisode
      ? `${channel.show} - S${this._padded(channel.season)}E${this._padded(channel.episode)} - ${channel.name}`
      : channel.name;

    return {
      url: channel.url,
      fileName,
      // Episodes collect under their series, so a show downloaded across several days stays in
      // one folder and already-downloaded episodes are recognised. Movies keep the date folder.
      folder: isEpisode ? channel.show! : undefined,
      meta: {
        name: channel.name,
        logo: channel.logo ?? channel.thumbnail ?? null,
        duration: channel.duration ?? 0,
        plot: channel.plot ?? null,
        show: channel.show ?? null,
        season: channel.season ?? null,
        episode: channel.episode ?? null,
      },
    };
  }

  public downloadMovie(channel: IChannel): Promise<void> {
    if (!this.canDownload(channel)) return Promise.resolve();
    return this._run([this._itemFor(channel)]);
  }

  public downloadEpisode(episode: IChannel): Promise<void> {
    if (!this.canDownload(episode)) return Promise.resolve();
    return this._run([this._itemFor(episode)]);
  }

  /** Whole series, episode by episode, in season/episode order. */
  public downloadShow(show: ISeriesShow): Promise<void> {
    const seasons = (show.seasons ?? []).slice().sort((a, b) => a.season - b.season);
    return this._runEpisodes(seasons.flatMap(season => this._episodesOf(season)));
  }

  /** One season, episode by episode. */
  public downloadSeason(season: ISeriesSeason): Promise<void> {
    return this._runEpisodes(this._episodesOf(season));
  }

  private _episodesOf(season: ISeriesSeason): IChannel[] {
    return (season?.episodes ?? [])
      .slice()
      .sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0))
      .filter(episode => this.canDownload(episode));
  }

  private _runEpisodes(episodes: IChannel[]): Promise<void> {
    if (!episodes.length) return this._dialogService.openMessage(this._t('downloads.noEpisodes'));
    return this._run(episodes.map(episode => this._itemFor(episode)));
  }

  private async _run(items: DownloadItem[]): Promise<void> {
    if (!this._isElectron() || !items.length) return;

    if (this._isRunning) {
      await this._dialogService.openMessage(this._t('downloads.busy'));
      return;
    }

    this._isRunning = true;

    const ref = this._dialog.open(DownloadDialog, {
      width: '440px',
      disableClose: true,
      data: { total: items.length, firstName: items[0].meta.name },
    });

    // IPC callbacks arrive outside Angular's zone, so without this the progress bar never
    // repaints — nothing else is ticking change detection while a download runs.
    const unsubscribe = window.electronAPI.onDownloadProgress(progress => {
      this._zone.run(() => ref.componentInstance?.setProgress(progress));
    });

    let result: DownloadResult;
    try {
      result = await window.electronAPI.downloadVod(items);
    } catch {
      result = { completed: [], failed: items.map(item => item.meta.name), skipped: [], cancelled: false };
    } finally {
      unsubscribe();
      ref.close();
      this._isRunning = false;
    }

    await this._reportResult(result, items.length);
  }

  private async _reportResult(result: DownloadResult, requested: number): Promise<void> {
    if (result.busy) return this._dialogService.openMessage(this._t('downloads.busy'));

    const skipped = result.skipped?.length ?? 0;
    const skippedNote = skipped ? `\n\n${this._t('downloads.skipped', { count: skipped })}` : '';

    if (result.cancelled) {
      // Anything already finished stays on disk, so say so when it is not just a plain cancel.
      return result.completed.length
        ? this._reportSaved(this._t('downloads.finishedPartial', { count: result.completed.length }) + skippedNote)
        : this._dialogService.openMessage(this._t('downloads.cancelled'));
    }

    if (!result.completed.length) {
      // Nothing new, but everything asked for is already on disk — that is a success, not a failure.
      if (skipped && !result.failed.length) {
        return this._reportSaved(this._t('downloads.allSkipped', { count: skipped }));
      }

      const message = requested === 1
        ? this._t('downloads.failedAll')
        : this._t('downloads.failed', { names: result.failed.join(', ') });
      return this._dialogService.openMessage(message + skippedNote);
    }

    // One popup, whether or not part of a batch failed.
    const done = requested === 1
      ? this._t('downloads.finished')
      : this._t('downloads.finishedPartial', { count: result.completed.length });

    const message = (result.failed.length
      ? `${done}\n\n${this._t('downloads.failed', { names: result.failed.join(', ') })}`
      : done) + skippedNote;

    return this._reportSaved(message);
  }

  /** Something landed in Downloads, so offer to go straight there. */
  private async _reportSaved(message: string): Promise<void> {
    const goThere = await this._dialogService.openMessageWithAction(message, 'downloads.goToDownloads');
    if (!goThere) return;

    // A download started from the series dialog leaves it open behind the popup, and MatDialog is
    // not tied to routing — without this it would hang over the Downloads page.
    this._dialog.closeAll();
    await this._router.navigateByUrl('/downloads');
  }
}
