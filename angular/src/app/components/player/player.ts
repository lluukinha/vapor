import { ChangeDetectorRef, Component, ElementRef, inject, Input, OnDestroy, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { BehaviorSubject, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [CommonModule],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class PlayerComponent implements OnDestroy {
  @ViewChild('video', { static: true }) videoRef!: ElementRef<HTMLVideoElement>;

  private readonly _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();
  private _playerUrl: string = "";

  public isShowingDetails: boolean = false;
  public channelName: string = "";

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
    if (!this.isFullscreen$.value) {
      this.isShowingDetails = false;
      this.showDetailsTimeout = undefined;
      return;
    }

    this.isShowingDetails = true;
    this.showDetailsTimeout = setTimeout(() => {
      this.isShowingDetails = false;
      this._cdr.detectChanges();
    }, 2000);
    this._cdr.detectChanges();
  }

  play(url: string) {
    const video = this.videoRef.nativeElement;
    console.log('▶️ Tocando via proxy:', this._playerUrl);

    const proxyUrl = `http://localhost:3333/stream?url=${encodeURIComponent(url)}`;
    const sourceUrl = proxyUrl;

    video.src = sourceUrl;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = false;

    video.load();

    video.addEventListener('loadedmetadata', () => {
      console.log('✅ loadedmetadata');
    });

    video.addEventListener('canplay', () => {
      console.log('✅ canplay');
    });

    video.addEventListener('playing', () => {
      console.log('▶️ playing');
    });

    video.addEventListener('error', () => {
      console.error('❌ video error', video.error);
      video.src = proxyUrl;
      video.load();
      video.play().catch(console.error);
    });

    video.play()
      .then(() => {
        // 🔊 libera áudio logo após iniciar
        video.muted = false;
      })
    .catch(err => {
      console.error('❌ play() failed', err);
      video.src = proxyUrl;
      video.load();
      video.play().catch(console.error);
    });
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

