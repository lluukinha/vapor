import { Component, ElementRef, Input, OnDestroy, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';
import { Subject } from 'rxjs';

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class PlayerComponent implements OnDestroy {
  @ViewChild('video', { static: true }) videoRef!: ElementRef<HTMLVideoElement>;

  private readonly _destroy$ = new Subject<void>();
  private _playerUrl: string = "";

  @Input({ required: true }) set channel(v: IChannel | null) {
    if (!v) return;
    this._playerUrl = v.url;
    this.play(v.url);
  };

  @Input() canSetFullscreen: boolean = false;
  @Input() isVod: boolean = false;

  setFullscreen(isFullscreen: boolean) {
    if (isFullscreen) {
      this.videoRef.nativeElement.requestFullscreen();
    } else {
      document.exitFullscreen();
    }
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
    video.controls = this.isVod;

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

