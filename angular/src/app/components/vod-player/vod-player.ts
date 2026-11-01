import { inject, Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, ChangeDetectorRef, ChangeDetectionStrategy } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { PlayerComponent } from '../player/player';
import { GamepadService } from '../../services/gamepad.service';
import { DurationFormatPipe } from '../../pipes/duration-format-pipe';
import { DialogService } from '../../services/dialog.service';
import { ActionBarComponent } from '../action-bar/action-bar';
import { ControllerActionComponent } from '../controller-action/controller-action';

type ButtonType = 'prev' | 'pausePlay' | 'next' | 'fit';

@Component({
  standalone: true,
  selector: 'app-vod-player',
  imports: [CommonModule, TranslocoModule, PlayerComponent, DurationFormatPipe, ActionBarComponent, ControllerActionComponent],
  templateUrl: './vod-player.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './vod-player.scss',
})
export class VodPlayerComponent implements OnInit, OnDestroy {
  @ViewChild('player', { static: true }) playerRef!: PlayerComponent;
  @ViewChild('episodeStrip') episodeStripRef?: ElementRef<HTMLElement>;

  @Output() close = new EventEmitter<number>();
  @Output() nextRequested = new EventEmitter<number>();
  @Output() previousRequested = new EventEmitter<number>();

  @Input({ required: true }) set vod(v: IChannel | null) {
    this._vod = v;
    this._nextPromptShown = false;
    this.isShowingNextPrompt = false;
    clearTimeout(this._nextPromptTimeout);
    this.currentTime = 0;
    this._activeRow = 'progress';
    this._activeButtonIndex = 0;
    clearTimeout(this._seekDebounce);
    this._pendingSeekTime = null;
    if (this.playerRef) {
      this.playerRef.currentPlayerTime = this.currentPlayerTime;
    }
  }
  get vod(): IChannel | null { return this._vod; }
  private _vod: IChannel | null = null;

  @Input() currentPlayerTime: number = 0;
  @Input() hasNext: boolean = false;
  @Input() hasPrevious: boolean = false;
  @Input() showPausePlay: boolean = true;
  @Input() showNext: boolean = false;
  @Input() plot: string | null = null;
  @Input() episodeCount: number = 0;
  @Input() currentEpisodeIndex: number = 0;
  @Output() episodeSelected = new EventEmitter<number>();

  public activeEpisodeIndex: number = 0;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _dialogService = inject(DialogService);
  private readonly _transloco = inject(TranslocoService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  private _hideTimeout: ReturnType<typeof setTimeout> | undefined;
  private _nextPromptTimeout: ReturnType<typeof setTimeout> | undefined;
  private _tickInterval: ReturnType<typeof setInterval> | undefined;
  private _seekDebounce: ReturnType<typeof setTimeout> | undefined;
  private _pendingSeekTime: number | null = null;
  private _nextPromptShown = false;

  private readonly _allButtons: ButtonType[] = ['prev', 'pausePlay', 'next'];

  public isShowingDetails = false;
  public isShowingNextPrompt = false;
  public isPaused = false;
  public videoFit: 'cover' | 'contain' = 'contain';
  public videoDuration$ = new BehaviorSubject<number>(0);
  public currentTime = 0;
  public _activeRow: 'top' | 'progress' | 'buttons' | 'episodes' = 'progress';
  public _activeButtonIndex: number = 0;

  get displayProgressPercent(): number {
    const duration = this.videoDuration$.value;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(this.currentTime)) return 0;
    return Math.max(0, Math.min(100, (this.currentTime / duration) * 100));
  }

  // Buttons enabled for navigation (subset of all 3)
  private get _enabledButtons(): ButtonType[] {
    const buttons: ButtonType[] = [];
    if (this.hasPrevious) buttons.push('prev');
    if (this.showPausePlay) buttons.push('pausePlay');
    if (this.hasNext) buttons.push('next');
    buttons.push('fit');
    return buttons;
  }

  get _showButtonsRow(): boolean {
    return this.showPausePlay || this.hasPrevious || this.hasNext;
  }

  pausePlay() {
    const isPaused = this.playerRef.videoRef.nativeElement.paused;

    if (isPaused) {
      this.playerRef.videoRef.nativeElement.play();
      this.isPaused = false;
    } else {
      this.playerRef.videoRef.nativeElement.pause();
      this.isPaused = true;
    }
  }

  isButtonEnabled(btn: ButtonType): boolean {
    if (btn === 'prev') return this.hasPrevious;
    if (btn === 'next') return this.hasNext;
    return this.showPausePlay;
  }

  isButtonActive(btn: ButtonType): boolean {
    return this._activeRow === 'buttons' && this._enabledButtons[this._activeButtonIndex] === btn;
  }

  toggleFit() {
    this.videoFit = this.videoFit === 'cover' ? 'contain' : 'cover';
  }

  videoEnded() {
    if (this.hasNext && this.showPausePlay && this.showNext) {
      this.nextRequested.emit(this.playerRef.getLogicalCurrentTime());
    }
  }

  private _findButtonIndex(button: ButtonType) : number {
    return this._enabledButtons.findIndex(b => b === button);
  }

  ngOnInit() {
    this.currentTime = this.currentPlayerTime;
    this._startTick();
    this._showDetails();

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null || !this._canInput$.value) return;

        if (this.isShowingNextPrompt) {
          if (button === 'confirm') {
            this.isShowingNextPrompt = false;
            clearTimeout(this._nextPromptTimeout);
            this.nextRequested.emit(this.playerRef.getLogicalCurrentTime());
          } else {
            this.isShowingNextPrompt = false;
            clearTimeout(this._nextPromptTimeout);
          }
          this._cdr.detectChanges();
          return;
        }

        if (!this.isShowingDetails) {
          this._showDetails();
          this._cdr.detectChanges();
          return;
        }

        const togglePausePlay = async () => {
          const video = this.playerRef.videoRef.nativeElement;
          const paused = video.paused || video.ended || video.currentTime === 0;
          if (paused) {
            await video.play();
            this.isPaused = false;
          } else {
            video.pause();
            this.isPaused = true;
          }
        }

        this._resetHideTimer();

        switch (button) {
          case 'up':
            if (this._activeRow === 'episodes') {
              this._activeRow = 'buttons';
              this._cdr.markForCheck();
            } else if (this._activeRow === 'buttons') {
              this._activeRow = 'progress';
            } else if (this._activeRow === 'progress') {
              this._activeRow = 'top';
            } else if (this._activeRow === 'top') {
              this._hideDetails();
            }
            break;

          case 'down':
            if (this._activeRow === 'top') {
              this._activeRow = 'progress';
            } else if (this._activeRow === 'progress' && this._showButtonsRow) {
              this._activeRow = 'buttons';
              this._activeButtonIndex = 0;
            } else if (this._activeRow === 'buttons' && this.episodeCount > 0) {
              this._activeRow = 'episodes';
              this.activeEpisodeIndex = this.currentEpisodeIndex;
              this._scrollEpisodeIntoView();
              this._cdr.markForCheck();
            }
            break;

          case 'left':
            if (this._activeRow === 'progress') {
              this._seekBy(-30);
            } else if (this._activeRow === 'buttons') {
              if (this._activeButtonIndex > 0) {
                this._activeButtonIndex--;
              }
            } else if (this._activeRow === 'episodes') {
              if (this.activeEpisodeIndex > 0) {
                this.activeEpisodeIndex--;
                this._scrollEpisodeIntoView();
                this._cdr.markForCheck();
              }
            }
            break;

          case 'right':
            if (this._activeRow === 'progress') {
              this._seekBy(30);
            } else if (this._activeRow === 'buttons') {
              if (this._activeButtonIndex < this._enabledButtons.length - 1) {
                this._activeButtonIndex++;
              }
            } else if (this._activeRow === 'episodes') {
              if (this.activeEpisodeIndex < this.episodeCount - 1) {
                this.activeEpisodeIndex++;
                this._scrollEpisodeIntoView();
                this._cdr.markForCheck();
              }
            }
            break;

          case 'secondary': {
            this.toggleFit();
          }
          break;

          case 'confirm': {
            if (this._activeRow === 'episodes') {
              this.episodeSelected.emit(this.activeEpisodeIndex);
              break;
            }
            if (this._activeRow === 'top') {
              this._openCloseConfirm();
            } else if (this._activeRow === 'buttons') {
              const btn = this._enabledButtons[this._activeButtonIndex];
              if (btn === 'prev') {
                this.previousRequested.emit(this.playerRef.getLogicalCurrentTime());
              } else if (btn === 'next') {
                this.nextRequested.emit(this.playerRef.getLogicalCurrentTime());
              } else if (btn === 'fit') {
                this.toggleFit();
              } else if (btn === 'pausePlay') {
                togglePausePlay();
              }
            } else if (this._activeRow === 'progress') {
              togglePausePlay();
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
  }

  private _hideDetails() {
    this._resetHideTimer(100);
  }

  private _resetHideTimer(timeout: number = 10000) {
    clearTimeout(this._hideTimeout);
    this._hideTimeout = setTimeout(() => {
      this.isShowingDetails = false;
      this._activeRow = 'buttons';
      this._activeButtonIndex = this._findButtonIndex('pausePlay');
      this._cdr.detectChanges();
    }, timeout);
  }

  private _startTick() {
    clearInterval(this._tickInterval);
    this._tickInterval = setInterval(() => {
      if (this._pendingSeekTime === null) {
        this.currentTime = this.playerRef.getLogicalCurrentTime();
      }

      const duration = this.videoDuration$.value;
      if (this.hasNext && !this._nextPromptShown && duration > 0 && this._pendingSeekTime === null && this.currentTime >= duration - 60) {
        this._nextPromptShown = true;
        this.isShowingNextPrompt = true;
        if (this.isShowingDetails) {
          this._hideDetails();
        }

        clearTimeout(this._nextPromptTimeout);
        this._nextPromptTimeout = setTimeout(() => {
          this.fakePress('confirm');
        }, 15000);
      }
      this._cdr.detectChanges();
    }, 500);
  }

  private _stopTick() {
    clearInterval(this._tickInterval);
    this._tickInterval = undefined;
  }

  private _scrollEpisodeIntoView() {
    const strip = this.episodeStripRef?.nativeElement;
    if (!strip) return;
    const cardWidth = 288 + 12; // w-72 + gap-3
    strip.scrollTo({ left: this.activeEpisodeIndex * cardWidth, behavior: 'smooth' });
  }

  private _seekBy(delta: number) {
    const duration = this.playerRef.videoDuration$.value;
    const base = this._pendingSeekTime ?? this.playerRef.getLogicalCurrentTime();
    const newTime = Math.max(0, Math.min(duration, base + delta));
    this._pendingSeekTime = newTime;
    this.currentTime = newTime;

    clearTimeout(this._seekDebounce);
    this._seekDebounce = setTimeout(() => {
      this.playerRef.seekTo(this._pendingSeekTime!);
      this._pendingSeekTime = null;
    }, 500);
  }

  onProgressBarClick(event: MouseEvent) {
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const duration = this.playerRef.videoDuration$.value;
    if (rect.width <= 0 || !Number.isFinite(duration) || duration <= 0) return;
    const percent = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const targetTime = Math.floor(percent * duration);
    this.playerRef.seekTo(targetTime);
    this._resetHideTimer();
  }

  fakePress(action: 'confirm' | 'cancel') {
    this._gamepad.setButtonPressed(action);
  }

  async _openCloseConfirm() {
    this._canInput$.next(false);
    clearTimeout(this._hideTimeout);
    const confirmed = await this._dialogService.openConfirm(this._transloco.translate('vodPlayer.closePlayer'));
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
    clearTimeout(this._nextPromptTimeout);
    this._stopTick();
    this._destroy$.next();
    this._destroy$.complete();
  }
}
