import { ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, Output, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, distinctUntilChanged, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { TranslocoModule } from '@jsverse/transloco';
import { IptvService } from '../../services/iptv.service';
import { SystemService } from '../../services/system.service';

enum VideoStatus {
  LOADING,
  ERROR,
  SUCCESS
}

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [CommonModule, TranslocoModule],
  templateUrl: './player.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './player.scss',
})
export class PlayerComponent implements OnDestroy {
  @ViewChild('video', { static: true }) videoRef!: ElementRef<HTMLVideoElement>;
  @Output() playerClicked = new EventEmitter();
  @Output() videoDuration = new EventEmitter<number>();
  @Output() ended = new EventEmitter();

  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _iptv = inject(IptvService);
  private readonly _system = inject(SystemService);

  private readonly _destroy$ = new Subject<void>();
  private readonly attempts = 5;
  private seekOffset: number = 0;
  private remainingAttempts = this.attempts;
  private playId = 0;
  private _rafId: number | null = null;

  public isShowingDetails: boolean = false;
  public channelInfo: IChannel | null = null;
  public progressPercent = 0;
  public endCalled = false;

  startProgressWatcher() {
    if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    const update = () => {
      const duration = this.videoDuration$.value;
      if (duration > 0) {
        const percent = (this.getLogicalCurrentTime() / duration) * 100;
        this.progressPercent = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
        if (!this.endCalled && this.videoRef.nativeElement.ended) {
          this.endCalled = true;
          this.ended.emit();
        }
      }
      this._rafId = requestAnimationFrame(update);
    };
    this._rafId = requestAnimationFrame(update);
  }

  onProgressClick(event: MouseEvent) {
    if (!this.isVod || this.videoDuration$.value === 0) return;
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const percent = clickX / rect.width;

    const targetTime = percent * this.videoDuration$.value;
    this.seekTo(Math.floor(targetTime));
  }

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
  public showDetailsTimeout: ReturnType<typeof setTimeout> | undefined;

  @Input({ required: true }) set channel(v: IChannel | null) {
    if (!v) return;
    this.channelInfo = v;

    this.showDetails();
    this.startProgressWatcher();
    this.endCalled = false;
    this.play(v.url, this.currentPlayerTime);
  };

  @Input() set isFullscreen(v: boolean) {
    this.isFullscreen$.next(!!v);
  }

  @Input() isVod: boolean = false;
  @Input() currentPlayerTime: number = 0;
  @Input() videoFit: 'cover' | 'contain' = 'contain';
  @Input() isRecording: boolean | null = false;
  @Input() recordingElapsed: string | null = null;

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

  public getLogicalCurrentTime(): number {
    const video = this.videoRef.nativeElement;
    return this.seekOffset + video.currentTime;
  }

  async seekTo(seconds: number) {
    // A file served from disk is seeked by the browser itself, with a byte-range request —
    // nothing is restarted.
    if (this.channelInfo?.directPlay) {
      this.videoRef.nativeElement.currentTime = seconds;
      return;
    }

    this.seekOffset = seconds;

    if (!this.isVod || !this.channelInfo?.url) return;
    console.log(`🎬 Restart VOD em ${seconds}s`);
    // Atualiza UI (sem depender do <video>)
    this.currentPlayerTime = seconds;
    // Novo play como se fosse outro filme
    await this.play(this.channelInfo?.url, seconds);
  }

  private showDetails() {
    clearTimeout(this.showDetailsTimeout);
    this.isShowingDetails = true;
    this.showDetailsTimeout = setTimeout(() => {
      this.isShowingDetails = false;
      this._cdr.detectChanges();
    }, 10000);
    this._cdr.detectChanges();
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async play(url: string, seconds: number = 0) {
    const isDirect = !!this.channelInfo?.directPlay;
    // A direct file reports its real position, so there is no restart offset to add to it.
    this.seekOffset = isDirect ? 0 : seconds;
    let startAt = seconds;
    const myPlayId = ++this.playId;
    this.remainingAttempts = this.attempts;
    const video = this.videoRef.nativeElement;
    console.log('▶️ Tocando via proxy:', this.channelInfo?.url);
    this.videoStatus = VideoStatus.LOADING;

    const proxyUrl = isDirect
      ? `http://localhost:3333/local-file?path=${encodeURIComponent(url)}`
      : `http://localhost:3333/stream?url=${encodeURIComponent(url)}&seek=${seconds}`;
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

    const channel = this.channelInfo;
    if (this.isVod && channel) {
      const savedDuration = Number(channel.duration);
      let duration = Number.isFinite(savedDuration) && savedDuration > 0 ? savedDuration : 0;
      // Remote playback is transcoded: only provider/probed duration is the full movie length.
      // Native metadata is trusted only for the existing direct local-file path below.
      if (!duration && !isDirect) {
        try {
          const info = await firstValueFrom(this._iptv.getDuration(url));
          if (myPlayId !== this.playId) return;
          const probedDuration = Number(info.duration);
          if (Number.isFinite(probedDuration) && probedDuration > 0) {
            duration = probedDuration;
            channel.duration = duration;
            if (channel.id > 0) void window.electronAPI.updateChannelDuration(channel.id, duration);
          }
        } catch {
          // A failed metadata lookup must not prevent playback.
        }
      }
      this.videoDuration$.next(duration);
    }

    if (myPlayId !== this.playId) return;

    window.electronAPI.powerSaveStart();
    video.src = sourceUrl;
    video.muted = false;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = false;
    video.load();
    this._cdr.detectChanges();

    video.onloadedmetadata = () => {
      if (!isDirect) return;
      // The file knows its exact length, and starting part-way in is an ordinary seek.
      if (Number.isFinite(video.duration)) this.videoDuration$.next(video.duration);
      if (startAt > 0) video.currentTime = startAt;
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
      if (myPlayId !== this.playId) return;
      console.error('❌ video error', video.error);

      if (this.remainingAttempts === 0) {
        this.videoStatus = VideoStatus.ERROR;
        this._cdr.detectChanges();
      } else {
        console.log('Retrying to play')
        this.videoStatus = VideoStatus.LOADING;
        this._cdr.detectChanges();
        this.remainingAttempts -= 1;

        // A direct file picks up where it failed rather than where this play() began.
        if (isDirect && video.currentTime > 0) startAt = video.currentTime;
        video.pause();
        video.removeAttribute("src");
        video.load();
        await this.delay(1000);

        if (myPlayId !== this.playId) return;
        video.src = proxyUrl + `&r=${this.remainingAttempts}`;
        video.load();
        video.play().catch(console.error);
      }
    };

    video.play()
      .catch(async err => {
        if (myPlayId !== this.playId) return;
        console.error('❌ play() failed', err);
        if (this.remainingAttempts === 0) {
          this.videoStatus = VideoStatus.ERROR;
          this._cdr.detectChanges();
        } else {
          console.log('Retrying to play')
          this.videoStatus = VideoStatus.LOADING;
          this._cdr.detectChanges();
          this.remainingAttempts -= 1;

          if (isDirect && video.currentTime > 0) startAt = video.currentTime;
          video.pause();
          video.removeAttribute("src");
          video.load();
          await this.delay(1000);
          if (myPlayId !== this.playId) return;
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
    // Invalidates any in-flight play() or retry. They resume after an await (the duration probe,
    // or the 1s delay before a retry) and every one of them re-checks this id — without the bump
    // they would set src and call play() on an element that is no longer in the document, which
    // goes on playing audio with nothing left on screen to stop it.
    this.playId++;
    clearTimeout(this.showDetailsTimeout);

    const video = this.videoRef.nativeElement;
    // Cleared before load(): clearing the src makes load() fire 'error', which is what drives
    // the retry path.
    video.onloadedmetadata = null;
    video.oncanplay = null;
    video.onplaying = null;
    video.onerror = null;
    video.pause();
    video.currentTime = 0;
    video.removeAttribute("src");
    video.load();
    if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    window.electronAPI.powerSaveStop();
    this._system.killCurrentPlayer();
    this._destroy$.next();
    this._destroy$.complete();
  }
}

