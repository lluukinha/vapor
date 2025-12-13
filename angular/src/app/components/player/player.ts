import { Component, ElementRef, Input, ViewChild } from '@angular/core';
import { IChannel } from '../../models/channel.model';

@Component({
  standalone: true,
  selector: 'app-player',
  imports: [],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class PlayerComponent {
  @ViewChild('video', { static: true })
  videoRef!: ElementRef<HTMLVideoElement>;

  private _playerUrl: string = "";

  @Input({ required: true }) set channel(v: IChannel) {
    this._playerUrl = v.url;
    this.play(v.url);
  };

  play(url: string) {
    const proxiedUrl = `http://localhost:3333/stream?url=${encodeURIComponent(url)}`;
    const video = this.videoRef.nativeElement;
    console.log('▶️ Tocando via proxy:', this._playerUrl);

    video.src = proxiedUrl;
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

    video.play().catch(err => {
      console.error('❌ play() failed', err);
    });
  }

}

