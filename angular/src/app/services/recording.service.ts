import { inject, Injectable, NgZone } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { BehaviorSubject, interval, map, of, startWith, switchMap } from 'rxjs';
import { IChannel } from '../models/channel.model';
import { RecordingState } from '../../types/electron';
import { DialogService } from './dialog.service';

@Injectable({ providedIn: 'root' })
export class RecordingService {
  private readonly _dialogService = inject(DialogService);
  private readonly _transloco = inject(TranslocoService);
  private readonly _dialog = inject(MatDialog);
  private readonly _router = inject(Router);
  private readonly _zone = inject(NgZone);

  public readonly isRecording$ = new BehaviorSubject<boolean>(false);
  public channelName: string | null = null;
  public startedAt: number | null = null;

  /**
   * Ticks once a second so the badge can show elapsed time without any IPC traffic — but only
   * while recording, so it is not waking change detection on the channels page for nothing.
   */
  public readonly elapsed$ = this.isRecording$.pipe(
    switchMap(recording => recording
      ? interval(1000).pipe(startWith(0), map(() => this._formatElapsed()))
      : of('')),
  );

  constructor() {
    if (!this._isElectron()) return;

    // Restore the badge if the renderer reloaded while a recording was running.
    window.electronAPI.getRecordingState()
      .then(state => this._apply(state))
      .catch(() => {});

    // Recordings can also stop on their own — the stream ended, or the disk filled up.
    // Wrapped in the zone: IPC callbacks land outside it, so the badge would not clear.
    window.electronAPI.onRecordingState(state => this._zone.run(() => {
      const wasRecording = this.isRecording$.value;
      this._apply(state);
      if (wasRecording && !state.recording && state.reason && state.reason !== 'quit') {
        void this._dialogService.openMessage(this._t(`recordings.${state.reason}`));
      }
    }));
  }

  private _isElectron(): boolean {
    return typeof window !== 'undefined' && !!(window as any).electronAPI;
  }

  private _t(key: string, params?: Record<string, unknown>): string {
    return this._transloco.translate(key, params) as string;
  }

  private _apply(state: RecordingState | null) {
    this.channelName = state?.channelName ?? null;
    this.startedAt = state?.startedAt ?? null;
    this.isRecording$.next(!!state?.recording);
  }

  private _formatElapsed(): string {
    if (!this.startedAt) return '';
    const total = Math.max(Math.floor((Date.now() - this.startedAt) / 1000), 0);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  public canRecord(channel: IChannel | null | undefined): boolean {
    return !!channel?.url && /^https?:/i.test(channel.url);
  }

  /** Starts recording the channel being watched. Shows a message if the provider refuses. */
  public async start(channel: IChannel): Promise<void> {
    if (!this._isElectron() || !this.canRecord(channel)) return;
    if (this.isRecording$.value) return;

    const result = await window.electronAPI.startRecording(channel.name, channel.url, channel.logo ?? null);

    if (!result?.ok) {
      const key = result?.error === 'lowDisk' ? 'recordings.lowDisk' : 'recordings.failed';
      await this._dialogService.openMessage(this._t(key));
      this._apply(null);
      return;
    }

    this.channelName = channel.name;
    this.startedAt = Date.now();
    this.isRecording$.next(true);
  }

  /** Stops and saves. `silent` skips the confirmation popup (used when leaving the page). */
  public async stop(silent = false): Promise<void> {
    if (!this._isElectron() || !this.isRecording$.value) return;

    this.isRecording$.next(false);
    const result = await window.electronAPI.stopRecording();
    this._apply(null);

    if (silent) return;

    if (!result?.ok) {
      await this._dialogService.openMessage(this._t('recordings.saveFailed'));
      return;
    }

    // The recording is in Downloads now, so offer to go straight there.
    const goThere = await this._dialogService.openMessageWithAction(
      this._t('recordings.saved', { name: result.fileName }),
      'downloads.goToDownloads',
    );
    if (!goThere) return;

    this._dialog.closeAll();
    await this._router.navigateByUrl('/downloads');
  }
}
