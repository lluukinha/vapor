import { inject, Component, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, ChangeDetectorRef } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../player/player';
import { GamepadService } from '../../services/gamepad.service';
import { DurationFormatPipe } from '../../pipes/duration-format-pipe';
import { DialogService } from '../../services/dialog.service';

@Component({
  standalone: true,
  selector: 'app-vod-player',
  imports: [CommonModule, PlayerComponent, DurationFormatPipe],
  templateUrl: './vod-player.html',
  styleUrl: './vod-player.scss',
})
export class VodPlayerComponent implements OnInit, OnDestroy {
  @ViewChild('player', { static: true }) playerRef!: PlayerComponent;

  @Output() close = new EventEmitter<number>();

  @Input({ required: true }) vod: IChannel | null = null;
  @Input() currentPlayerTime: number = 0;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _dialogService = inject(DialogService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  private _hideTimeout: ReturnType<typeof setTimeout> | undefined;
  private _tickInterval: ReturnType<typeof setInterval> | undefined;
  private _seekDebounce: ReturnType<typeof setTimeout> | undefined;
  private _pendingSeekTime: number | null = null;

  public isShowingDetails = false;
  public isPaused = false;
  public videoDuration$ = new BehaviorSubject<number>(0);
  public currentTime = 0;

  get displayProgressPercent(): number {
    const duration = this.videoDuration$.value;
    return duration ? (this.currentTime / duration) * 100 : 0;
  }

  ngOnInit() {
    this.currentTime = this.currentPlayerTime;
    this._showDetails();

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null || !this._canInput$.value) return;

        if (!this.isShowingDetails) {
          this._showDetails();
          this._cdr.detectChanges();
          return;
        }

        this._resetHideTimer();

        switch (button) {
          case 'left':
            this._seekBy(-30);
            break;
          case 'right':
            this._seekBy(30);
            break;
          case 'confirm': {
            const video = this.playerRef.videoRef.nativeElement;
            const isPaused = video.paused || video.ended || video.currentTime === 0;
            if (isPaused) {
              await video.play();
              this.isPaused = false;
            } else {
              video.pause();
              this.isPaused = true;
            }
            break;
          }
          case 'cancel':
            this._openCloseConfirm();
            break;
        }

        this._cdr.detectChanges();
      });
  }

  _showDetails() {
    this.isShowingDetails = true;
    this._resetHideTimer();
    this._startTick();
  }

  private _resetHideTimer() {
    clearTimeout(this._hideTimeout);
    this._hideTimeout = setTimeout(() => {
      this.isShowingDetails = false;
      this._stopTick();
      this._cdr.detectChanges();
    }, 5000);
  }

  private _startTick() {
    clearInterval(this._tickInterval);
    this._tickInterval = setInterval(() => {
      if (this._pendingSeekTime === null) {
        this.currentTime = this.playerRef.getLogicalCurrentTime();
      }
      this._cdr.detectChanges();
    }, 500);
  }

  private _stopTick() {
    clearInterval(this._tickInterval);
    this._tickInterval = undefined;
  }

  private _seekBy(delta: number) {
    const duration = this.playerRef.videoDuration$.value;
    const base = this._pendingSeekTime ?? this.playerRef.getLogicalCurrentTime();
    const newTime = Math.max(0, Math.min(duration, base + delta));
    this._pendingSeekTime = newTime;
    this.currentTime = newTime; // update progress bar immediately

    clearTimeout(this._seekDebounce);
    this._seekDebounce = setTimeout(() => {
      this.playerRef.seekTo(this._pendingSeekTime!);
      this._pendingSeekTime = null;
    }, 500);
  }

  onProgressBarClick(event: MouseEvent) {
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const percent = (event.clientX - rect.left) / rect.width;
    const targetTime = Math.floor(percent * this.playerRef.videoDuration$.value);
    this.playerRef.seekTo(targetTime);
    this._resetHideTimer();
  }

  async _openCloseConfirm() {
    this._canInput$.next(false);
    clearTimeout(this._hideTimeout);
    const confirmed = await this._dialogService.openConfirm('Close the player?');
    this._canInput$.next(true);
    if (confirmed) {
      this.close.emit(this.playerRef.getLogicalCurrentTime());
    } else {
      this._resetHideTimer();
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this._hideTimeout);
    clearTimeout(this._seekDebounce);
    this._stopTick();
    this._destroy$.next();
    this._destroy$.complete();
  }
}
