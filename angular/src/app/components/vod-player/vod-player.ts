import { inject, Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, ChangeDetectorRef } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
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

  public isShowingDetails$ = new BehaviorSubject<boolean>(false);
  public isPaused$ = new BehaviorSubject<boolean>(false);
  public videoDuration$ = new BehaviorSubject<number>(0);

  public showDetailsTimeout: NodeJS.Timeout | undefined = undefined;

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
        if (button === null || !this._canInput$.value) return;

        const isShowingDetails = await firstValueFrom(this.isShowingDetails$);
        if (!isShowingDetails) {
          this.showDetails();
          this._cdr.detectChanges();
          return;
        }

        switch (button) {
          case 'confirm': {
            const video = this.playerRef.videoRef.nativeElement;
            const isPaused = video.paused || video.ended || video.currentTime === 0;
            if (isPaused) {
              await video.play();
              this.isPaused$.next(false);
            } else {
              video.pause();
              this.isPaused$.next(true);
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

  private async _openCloseConfirm() {
    this._canInput$.next(false);
    const confirmed = await this._dialogService.openConfirm('Close the player?');
    this._canInput$.next(true);
    if (confirmed) {
      this.close.emit(this.playerRef.videoRef.nativeElement.currentTime);
    }
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
