import { ChangeDetectorRef, Component, ElementRef, inject, Input, OnDestroy, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class PlayerComponent implements OnDestroy {
  @ViewChild('video', { static: true }) videoRef!: ElementRef<HTMLVideoElement>;

  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();
  private _playerUrl: string = "";

  @Input({ required: true }) set channel(v: IChannel) {
    this._playerUrl = v.url;
    this.play(v.url);
  };

  @Input() canSetFullscreen: boolean = false;
  @Input() isVod: boolean = false;

  constructor() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null || !this.canSetFullscreen) return;

        switch (button) {
          case 'confirm': {
            this.videoRef.nativeElement.requestFullscreen();
          }
          break;
          case 'cancel': {
            document.exitFullscreen();
          }
        }

        this._cdr.detectChanges();
      });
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
    video.controls = true;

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

