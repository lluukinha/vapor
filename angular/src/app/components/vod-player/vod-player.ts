import { inject, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, ChangeDetectorRef } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../player/player';
import { GamepadService } from '../../services/gamepad.service';
import { DurationFormatPipe } from '../../pipes/duration-format-pipe';

enum CancelStatusEnum {
  Cancel = 'cancel',
  Confirm = 'confirm'
};

@Component({
  standalone: true,
  selector: 'app-vod-player',
  imports: [CommonModule, PlayerComponent, DurationFormatPipe],
  templateUrl: './vod-player.html',
  styleUrl: './vod-player.scss',
})
export class VodPlayerComponent implements OnDestroy {
  @ViewChild('player', { static: true }) playerRef!: PlayerComponent;

  @Output() close = new EventEmitter<number>();

  @Input({ required: true }) vod: IChannel | null = null;
  @Input() currentPlayerTime: number = 0;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();

  public isShowingDetails$ = new BehaviorSubject<boolean>(false);
  public isClosing$ = new BehaviorSubject<boolean>(false);
  public isPaused$ = new BehaviorSubject<boolean>(false);
  public closePopupSelectedId$ = new BehaviorSubject<CancelStatusEnum>(CancelStatusEnum.Confirm);
  public videoDuration$ = new BehaviorSubject<number>(0);

  public showDetailsTimeout: NodeJS.Timeout | undefined = undefined;

  public closePopupButtons = [
    {
      id: CancelStatusEnum.Cancel,
      text: 'No, CANCEL',
      classList: 'bg-slate-700',
      method: () => {
        this.isClosing$.next(false);
      }
    },
    {
      id: CancelStatusEnum.Confirm,
      text: 'Yes, CLOSE',
      classList: 'bg-green-600',
      method: () => {
        this.close.emit(this.playerRef.videoRef.nativeElement.currentTime);
      }
    }
  ]

  private showDetails() {
    this.isShowingDetails$.next(true);
    this.showDetailsTimeout = setTimeout(() => {
      this.isShowingDetails$.next(false);
    }, 5000);
  }

  ngOnInit() {
    this.showDetails();

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null) return;

        const isShowingDetails = await firstValueFrom(this.isShowingDetails$);
        if (!isShowingDetails) {
          // this.isShowingDetails$.next(!isShowingDetails);
          this.showDetails();
          this._cdr.detectChanges();
          return;
        }

        const isClosing = await firstValueFrom(this.isClosing$);
        const closePopupSelectedId = await firstValueFrom(this.closePopupSelectedId$);

        switch (button) {
          case 'left':
            if (isClosing) {
              if (closePopupSelectedId === CancelStatusEnum.Cancel) break;
              if (closePopupSelectedId === CancelStatusEnum.Confirm) {
                this.closePopupSelectedId$.next(CancelStatusEnum.Cancel);
              }
            }
          break;
          case 'right':
            if (isClosing) {
              if (closePopupSelectedId === CancelStatusEnum.Confirm) break;
              if (closePopupSelectedId === CancelStatusEnum.Cancel) {
                this.closePopupSelectedId$.next(CancelStatusEnum.Confirm);
              }
            }
          break;
          case 'down':
          break;
          case 'up':
          break;
          case 'confirm': {
            if (isClosing) {
              if (closePopupSelectedId === CancelStatusEnum.Cancel) this.isClosing$.next(false);
              if (closePopupSelectedId === CancelStatusEnum.Confirm) this.close.emit();
            } else {
              const video = this.playerRef.videoRef.nativeElement;
              const isPaused = video.paused || video.ended || video.currentTime === 0;

              if (isPaused) {
                await video.play();
                this.isPaused$.next(false);
              } else {
                video.pause();
                this.isPaused$.next(true);
              }
            }
          }
          break;
          case 'cancel':
            this.isClosing$.next(!isClosing);
            break;
          }

          this._cdr.detectChanges();
        });
    }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

