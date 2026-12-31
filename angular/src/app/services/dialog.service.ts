import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { IChannel } from '../models/channel.model';
import type { VodInfoDialogData, VodInfoDialogResult } from '../components/vod-info-dialog/vod-info-dialog';
import type { SeriesInfoDialogData, SeriesInfoDialogResult } from '../components/series-info-dialog/series-info-dialog';
import { VodInfo } from '../../types/electron';

export type { VodInfoDialogResult, SeriesInfoDialogResult };

export interface IDialogOption {
  name: string;
  disabled?: boolean;
  callback: (channel: IChannel | null) => any;
}

@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly _dialog = inject(MatDialog);

  async openPin(): Promise<boolean> {
    const { PinDialog } = await import('../components/pin-dialog/pin-dialog');
    const ref = this._dialog.open(PinDialog, { width: '280px' });
    const result = await firstValueFrom(ref.afterClosed());
    return result === true;
  }

  async openPinEntry(): Promise<string | null> {
    const { PinDialog } = await import('../components/pin-dialog/pin-dialog');
    const ref = this._dialog.open(PinDialog, { width: '280px', data: { mode: 'enter' } });
    const result = await firstValueFrom(ref.afterClosed());
    return typeof result === 'string' ? result : null;
  }

  async openInput(filter: string = '', heading?: string, maxLength?: number, minLength?: number): Promise<string | null> {
    const { InputDialog } = await import('../components/input-dialog/input-dialog');
    const ref = this._dialog.open(InputDialog, {
      data: { filter, heading, maxLength, minLength },
      width: '700px',
    });
    return firstValueFrom(ref.afterClosed());
  }

  async openAbout(): Promise<void> {
    const { AboutDialog } = await import('../components/about-dialog/about-dialog');
    const ref = this._dialog.open(AboutDialog, {
      width: '640px', maxWidth: '95vw', ariaLabelledBy: 'about-title', autoFocus: 'dialog',
    });
    await firstValueFrom(ref.afterClosed());
  }

  async openMultiChoice(categoryName: string, channel: IChannel | null, options: IDialogOption[]): Promise<number | null> {
    const { MultiChoiceDialog } = await import('../components/multi-choice-dialog/multi-choice-dialog');
    const ref = this._dialog.open(MultiChoiceDialog, {
      width: '400px',
      data: { categoryName, channel, options },
    });
    const result = await firstValueFrom(ref.afterClosed());
    return result === null ? null : result as number;
  }

  async openEpgDay(channel: IChannel, playlistId: number): Promise<void> {
    const { EpgDayDialog } = await import('../components/epg-day-dialog/epg-day-dialog');
    const ref = this._dialog.open(EpgDayDialog, {
      width: '500px',
      data: { channel, playlistId },
    });
    await firstValueFrom(ref.afterClosed());
  }

  async openVodInfo(channel: IChannel, savedTime: number, infoPromise: Promise<VodInfo | null>): Promise<VodInfoDialogResult | null> {
    const { VodInfoDialog } = await import('../components/vod-info-dialog/vod-info-dialog');
    const ref = this._dialog.open(VodInfoDialog, {
      width: '100vw',
      height: '100vh',
      maxWidth: '100vw',
      maxHeight: '100vh',
      panelClass: 'vod-info-fullscreen',
      data: { channel, savedTime, infoPromise } as VodInfoDialogData,
    });
    return firstValueFrom(ref.afterClosed());
  }

  async openSeriesInfo(data: SeriesInfoDialogData): Promise<SeriesInfoDialogResult | null> {
    const { SeriesInfoDialog } = await import('../components/series-info-dialog/series-info-dialog');
    const ref = this._dialog.open(SeriesInfoDialog, {
      width: '100vw',
      height: '100vh',
      maxWidth: '100vw',
      maxHeight: '100vh',
      panelClass: 'vod-info-fullscreen',
      data,
    });
    return firstValueFrom(ref.afterClosed());
  }

  async openConfirm(message: string): Promise<boolean> {
    const { ConfirmDialog } = await import('../components/confirm-dialog/confirm-dialog');
    const ref = this._dialog.open(ConfirmDialog, {
      width: '360px',
      data: { message },
    });
    const result = await firstValueFrom(ref.afterClosed());
    return result === true;
  }

  /** Informational popup — same dialog, single OK button. */
  async openMessage(message: string): Promise<void> {
    const { ConfirmDialog } = await import('../components/confirm-dialog/confirm-dialog');
    const ref = this._dialog.open(ConfirmDialog, {
      width: '360px',
      data: { message, okOnly: true },
    });
    await firstValueFrom(ref.afterClosed());
  }

  /**
   * Informational popup with an action next to the dismiss button, e.g. OK / Go to Downloads.
   * Resolves true when the action was picked.
   */
  async openMessageWithAction(message: string, confirmLabelKey: string): Promise<boolean> {
    const { ConfirmDialog } = await import('../components/confirm-dialog/confirm-dialog');
    const ref = this._dialog.open(ConfirmDialog, {
      width: '360px',
      data: { message, confirmLabelKey, cancelLabelKey: 'common.ok', neutral: true },
    });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }
}
