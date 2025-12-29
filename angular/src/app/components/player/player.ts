import { ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, Output, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, distinctUntilChanged, filter, firstValueFrom, interval, Subject, switchMap, take, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { IptvService } from '../../services/iptv.service';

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
  @Output() videoDuration = new EventEmitter<number>();

  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _iptv = inject(IptvService);

  private readonly _destroy$ = new Subject<void>();
  private _playerUrl: string = "";
  private readonly attempts = 5;
  private remainingAttempts = this.attempts;
  private durationRequested = false;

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

  public isFullscreen$ = new BehaviorSubject<boolean>(false);
  public videoDuration$ = new BehaviorSubject<number>(0);

  public isPaused: boolean = false;
  public isPlayerFullscreen: boolean = false;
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
  @Input() currentPlayerTime: number = 0;

  ngOnInit() {
    this.videoDuration$
      .pipe(
        distinctUntilChanged(),
        takeUntil(this._destroy$)
      ).subscribe(duration => {
        this.videoDuration.emit(duration);
      });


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

  private getVideoDuration() {
    if (this.durationRequested) return;
    this.durationRequested = true;

    interval(500)
      .pipe(
        switchMap(() => this._iptv.getDuration(this._playerUrl)),
        filter(res => res.duration != null),
        take(1)
      )
      .subscribe(res => {
        this.videoDuration$.next(res.duration);

        if (!!this.currentPlayerTime) {
          this.videoRef.nativeElement.pause();
          this.videoRef.nativeElement.currentTime = this.currentPlayerTime;
          this.videoRef.nativeElement.play();
        }
      });
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async play(url: string) {
    this.remainingAttempts = this.attempts;
    this.durationRequested = false;
    const video = this.videoRef.nativeElement;
    console.log('▶️ Tocando via proxy:', this._playerUrl);
    this.videoStatus = VideoStatus.LOADING;

    const proxyUrl = `http://localhost:3333/stream?url=${encodeURIComponent(url)}`;
    const sourceUrl = proxyUrl;

    if (!video.paused || !!video.src) {
      video.pause();
      video.currentTime = 0;
      video.removeAttribute("src");
      video.load();
      video.onloadedmetadata = null;
      video.oncanplay = null;
      video.onplaying = null;
      video.onerror = null;
    }

    video.src = sourceUrl;
    video.muted = false;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = false;

    video.load();

    this._cdr.detectChanges();

    video.onloadedmetadata = () => {
      if (this.isVod) {
        this.getVideoDuration();
      }
    };

    video.oncanplay = () => {
      this.videoStatus = VideoStatus.SUCCESS;
      this._cdr.detectChanges();
    };

    video.onplaying = () => {
      console.log('▶️ playing');
      this.remainingAttempts = this.attempts;
    };

    video.onerror = async () => {
      console.error('❌ video error', video.error);

      if (this.remainingAttempts === 0) {
        this.videoStatus = VideoStatus.ERROR;
        this._cdr.detectChanges();
      } else {
        console.log('Retrying to play')
        this.videoStatus = VideoStatus.LOADING;
        this._cdr.detectChanges();
        this.remainingAttempts -= 1;

        video.pause();
        video.removeAttribute("src");
        video.load();
        await this.delay(1000);

        video.src = proxyUrl + `&r=${this.remainingAttempts}`;
        video.load();
        video.play().catch(console.error);
      }
    };

    video.play()
    .catch(async err => {
      console.error('❌ play() failed', err);
      if (this.remainingAttempts === 0) {
        this.videoStatus = VideoStatus.ERROR;
        this._cdr.detectChanges();
      } else {
        console.log('Retrying to play')
        this.videoStatus = VideoStatus.LOADING;
        this._cdr.detectChanges();
        this.remainingAttempts -= 1;

        video.pause();
        video.removeAttribute("src");
        video.load();
        await this.delay(1000);

        video.src = proxyUrl + `&r=${this.remainingAttempts}`;
        video.load();
        video.play().catch(console.error);
      }
    });
  }

  triggerMuted() {
    const muted = !!this.videoRef.nativeElement.muted;
    this.videoRef.nativeElement.muted = !muted;
  }



  ngOnDestroy(): void {
    const video = this.videoRef.nativeElement;
    video.pause();
    video.currentTime = 0;
    video.removeAttribute("src");
    video.load();
    video.onloadedmetadata = null;
    video.oncanplay = null;
    video.onplaying = null;
    video.onerror = null;
    this._destroy$.next();
    this._destroy$.complete();
  }
}

