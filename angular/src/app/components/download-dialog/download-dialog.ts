import { ChangeDetectorRef, Component, inject, Inject, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { GamepadService } from '../../services/gamepad.service';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { DownloadProgress } from '../../../types/electron';

export interface DownloadDialogData {
  total: number;
  firstName: string;
}

@Component({
  standalone: true,
  selector: 'app-download-dialog',
  imports: [CommonModule, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './download-dialog.html',
})
export class DownloadDialog implements OnDestroy {
  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _dialog = inject(MatDialog);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroy$ = new Subject<void>();

  // buttonPressed$ is global, so while the cancel confirmation is open this dialog must stop
  // reacting or both would act on the same press.
  private _canInput = true;

  private _confirmRef: MatDialogRef<ConfirmDialog> | null = null;

  public progress: DownloadProgress | null = null;
  public isCancelling = false;

  get total(): number { return this.progress?.total ?? this._data.total; }
  get current(): number { return (this.progress?.index ?? 0) + 1; }
  get isBatch(): boolean { return this.total > 1; }
  get name(): string { return this.progress?.name || this._data.firstName; }
  get percent(): number { return this.progress?.percent ?? -1; }
  get isIndeterminate(): boolean { return this.percent < 0; }
  get isRemux(): boolean { return this.progress?.mode === 'remux'; }

  get receivedLabel(): string {
    if (!this.progress?.received) return '';
    const received = this._toMb(this.progress.received);
    if (this.progress.size > 0) return `${received} / ${this._toMb(this.progress.size)} MB`;
    return `${received} MB`;
  }

  private _toMb(bytes: number): string {
    return (bytes / 1024 / 1024).toFixed(1);
  }

  constructor(
    public dialogRef: MatDialogRef<DownloadDialog>,
    @Inject(MAT_DIALOG_DATA) private _data: DownloadDialogData,
  ) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput) return;
        if (button === 'cancel' || button === 'confirm') this.requestCancel();
      });
  }

  /** Called by DownloadService as progress events arrive from the main process. */
  setProgress(progress: DownloadProgress) {
    this.progress = progress;
    this._cdr.markForCheck();
  }

  async requestCancel() {
    if (this.isCancelling) return;

    this._canInput = false;
    this._confirmRef = this._dialog.open(ConfirmDialog, {
      width: '360px',
      data: { message: this._transloco.translate('downloads.cancelConfirm') as string },
    });

    const confirmed = await firstValueFrom(this._confirmRef.afterClosed());
    this._confirmRef = null;
    this._canInput = true;

    if (confirmed !== true) return;

    this.isCancelling = true;
    this._cdr.markForCheck();
    await window.electronAPI.cancelDownload();
  }

  ngOnDestroy() {
    // The batch can finish while the cancel confirmation is up; closing this dialog has to take
    // its child with it, or the confirmation is left orphaned on screen.
    this._confirmRef?.close();
    this._destroy$.next();
    this._destroy$.complete();
  }
}
