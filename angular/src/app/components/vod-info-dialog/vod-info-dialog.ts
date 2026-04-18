import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, AfterViewInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { TranslocoModule } from '@jsverse/transloco';
import { GamepadService } from '../../services/gamepad.service';
import { IChannel } from '../../models/channel.model';
import { VodInfo } from '../../../types/electron';

export interface VodInfoDialogData {
  channel: IChannel;
  savedTime: number;
  infoPromise: Promise<VodInfo | null>;
}

export type VodInfoDialogResult = { startTime: number } | { fallback: true };

@Component({
  standalone: true,
  selector: 'app-vod-info-dialog',
  imports: [CommonModule, TranslocoModule],
  templateUrl: './vod-info-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VodInfoDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public isLoading = true;
  public info: VodInfo | null = null;

  // 0 = cancel, 1 = resume (if applicable), 2 = play from start
  public activeIndex = 1;

  get channel(): IChannel { return this._data.channel; }
  get savedTime(): number { return this._data.savedTime; }
  get hasResume(): boolean { return this.savedTime > 0; }

  get poster(): string {
    return this.info?.cover_big || this.info?.movie_image || this.channel.logo || '';
  }

  get backdrop(): string {
    return this.info?.backdrop_path?.[0] || '';
  }

  get year(): string {
    return this.info?.releasedate?.split('-')[0] || '';
  }

  get duration(): string {
    if (this.info?.duration) return this.info.duration;
    if (this.info?.episode_run_time) {
      const mins = parseInt(this.info.episode_run_time, 10);
      if (!isNaN(mins)) {
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return h > 0 ? `${h}h ${m}m` : `${m}m`;
      }
    }
    return '';
  }

  get rating(): string {
    return this.info?.rating ? parseFloat(this.info.rating).toFixed(1) : '';
  }

  get plot(): string {
    return this.info?.plot || this.info?.description || '';
  }

  formatTime(seconds: number): string {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  constructor(
    public dialogRef: MatDialogRef<VodInfoDialog>,
    @Inject(MAT_DIALOG_DATA) private _data: VodInfoDialogData,
  ) {
    this._data.infoPromise.then(info => {
      if (info === null) {
        this.dialogRef.close({ fallback: true } as VodInfoDialogResult);
        return;
      }
      this.info = info;
      this.isLoading = false;
      this.activeIndex = this.hasResume ? 1 : 1;
      this._cdr.markForCheck();
    }).catch(() => {
      this.dialogRef.close({ fallback: true } as VodInfoDialogResult);
    });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (this.isLoading) return;
        const maxIndex = this.hasResume ? 2 : 1;
        switch (button) {
          case 'left':  this.activeIndex = Math.max(0, this.activeIndex - 1); break;
          case 'right': this.activeIndex = Math.min(maxIndex, this.activeIndex + 1); break;
          case 'confirm': this._close(); break;
          case 'cancel':  this.dialogRef.close(null); break;
        }
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  private _close() {
    if (this.activeIndex === 0) {
      this.dialogRef.close(null);
    } else if (this.activeIndex === 1 && this.hasResume) {
      this.dialogRef.close({ startTime: this.savedTime } as VodInfoDialogResult);
    } else {
      this.dialogRef.close({ startTime: 0 } as VodInfoDialogResult);
    }
  }

  play(startTime: number) {
    this.dialogRef.close({ startTime } as VodInfoDialogResult);
  }

  cancel() {
    this.dialogRef.close(null);
  }

  onKeyDown(event: KeyboardEvent) {
    if (this.isLoading) return;
    const maxIndex = this.hasResume ? 2 : 1;
    if (event.key === 'Escape')      { event.stopPropagation(); this.dialogRef.close(null); }
    else if (event.key === 'Enter')  { event.stopPropagation(); this._close(); }
    else if (event.key === 'ArrowLeft')  { event.stopPropagation(); this.activeIndex = Math.max(0, this.activeIndex - 1); this._cdr.markForCheck(); }
    else if (event.key === 'ArrowRight') { event.stopPropagation(); this.activeIndex = Math.min(maxIndex, this.activeIndex + 1); this._cdr.markForCheck(); }
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
