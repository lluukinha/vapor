import { ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, Output, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';

enum VideoStatus {
  LOADING,
  ERROR,
  SUCCESS
}

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [CommonModule],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class PlayerComponent implements OnDestroy {
  @ViewChild('video', { static: true }) videoRef!: ElementRef<HTMLVideoElement>;
  @Output() playerClicked = new EventEmitter();

  private readonly _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();
  private _playerUrl: string = "";
  private readonly attempts = 3;
  private remainingAttempts = this.attempts;

  public isShowingDetails: boolean = false;
  public channelName: string = "";

  public videoStatus: VideoStatus = VideoStatus.SUCCESS;

  get hasError() {
    return this.videoStatus === VideoStatus.ERROR;
  }

  get isLoading() {
    return this.videoStatus === VideoStatus.LOADING;
  }

  get isPlayable() {
    return this.videoStatus === VideoStatus.SUCCESS;
  }

  public isPlayerFullscreen: boolean = false;

  public isFullscreen$ = new BehaviorSubject<boolean>(false);

  public showDetailsTimeout: NodeJS.Timeout | undefined = undefined;

  @Input({ required: true }) set channel(v: IChannel | null) {
    if (!v) return;
    this._playerUrl = v.url;
    this.channelName = v.name;

    this.showDetails();
    this.play(v.url);
  };

  @Input() set isFullscreen(v: boolean) {
    this.isFullscreen$.next(!!v);
  }

  @Input() isVod: boolean = false;

  ngOnInit() {
    this.isFullscreen$
      .pipe(takeUntil(this._destroy$))
      .subscribe(isFullscreen => {
        if (!isFullscreen) {
          this.isShowingDetails = false;
          this.showDetailsTimeout = undefined;
        }
        if (isFullscreen) {
          this.showDetails();
        }
      });
  }

  private showDetails() {
    this.isShowingDetails = true;
    this.showDetailsTimeout = setTimeout(() => {
      this.isShowingDetails = false;
      this._cdr.detectChanges();
    }, 2000);
    this._cdr.detectChanges();
  }

  play(url: string) {
    this.remainingAttempts = this.attempts;
    const video = this.videoRef.nativeElement;
    console.log('▶️ Tocando via proxy:', this._playerUrl);
    this.videoStatus = VideoStatus.LOADING;

    const proxyUrl = `http://localhost:3333/stream?url=${encodeURIComponent(url)}`;
    const sourceUrl = proxyUrl;

    video.src = sourceUrl;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = false;

    video.load();

    this._cdr.detectChanges();

    video.addEventListener('loadedmetadata', () => {
      console.log('✅ loadedmetadata');
    });

    video.addEventListener('canplay', () => {
      console.log('✅ canplay');
      this.videoStatus = VideoStatus.SUCCESS;
      this._cdr.detectChanges();
    });

    video.addEventListener('playing', () => {
      console.log('▶️ playing');
    });

    video.addEventListener('error', () => {
      console.error('❌ video error', video.error);

      if (this.remainingAttempts === 0) {
        this.videoStatus = VideoStatus.ERROR;
        this._cdr.detectChanges();
      } else {
        console.log('Retrying to play')
        this.videoStatus = VideoStatus.LOADING;
        this.remainingAttempts -= 1;
        // video.src = proxyUrl;
        video.load();
        video.play().catch(console.error);
      }
    });

    video.play()
      .then(() => {
        // 🔊 libera áudio logo após iniciar
        video.muted = false;
      })
    .catch(err => {
      console.error('❌ play() failed', err);
      // video.src = proxyUrl;
      // video.load();
      // video.play().catch(console.error);
    });
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

