import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, PLATFORM_ID, ViewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { IChannel, MediaTypeEnum } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ActionBarComponent } from "../../components/action-bar/action-bar";
import { ControllerActionComponent } from "../../components/controller-action/controller-action";

@Component({
  standalone: true,
  selector: 'app-radio',
  imports: [CommonModule, TranslocoModule, ActionBarComponent, ControllerActionComponent],
  templateUrl: './radio.html',
  styleUrl: './radio.scss',
})
export class RadioComponent implements OnInit, OnDestroy {
  @ViewChild('audioEl') audioRef?: ElementRef<HTMLAudioElement>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);
  private _platformId = inject(PLATFORM_ID);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  public channels: IChannel[] = [];
  public activeIndex = 0;
  public playingChannel: IChannel | null = null;
  public isBackgroundMode = false;

  get prev2Channel(): IChannel | null { return this.channels[this.activeIndex - 2] ?? null; }
  get prevChannel(): IChannel | null { return this.channels[this.activeIndex - 1] ?? null; }
  get activeChannel(): IChannel | null { return this.channels[this.activeIndex] ?? null; }
  get nextChannel(): IChannel | null { return this.channels[this.activeIndex + 1] ?? null; }
  get next2Channel(): IChannel | null { return this.channels[this.activeIndex + 2] ?? null; }

  async ngOnInit() {
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    this.channels = await (window.electronAPI.getChannels(playlistId, MediaTypeEnum.RADIO, 'Radios') as unknown as Promise<IChannel[]>);
    this._cdr.markForCheck();

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput$.value || button === null) return;

        switch (button) {
          case 'up':
            if (this.activeIndex > 0) {
              this.activeIndex--;
              this._cdr.markForCheck();
            }
            break;

          case 'down':
            if (this.activeIndex < this.channels.length - 1) {
              this.activeIndex++;
              this._cdr.markForCheck();
            }
            break;

          case 'start':
          case 'confirm':
            this.playChannel(this.channels[this.activeIndex]);
            break;

          // case 'start':
          //   this.showChannelOptions(this.channels[this.activeIndex]);
          //   break;

          case 'secondary':
            this.isBackgroundMode = !this.isBackgroundMode;
            this._system.isLoaded$.next(!this.isBackgroundMode);
            this._cdr.markForCheck();
            break;

          case 'cancel':
            if (this.isBackgroundMode) {
              this.isBackgroundMode = false;
              this._system.isLoaded$.next(true);
              this._cdr.markForCheck();
            } else {
              this.goHome();
            }
            break;
        }
      });
  }

  playChannel(channel: IChannel) {
    if (!channel || !isPlatformBrowser(this._platformId)) return;
    const audio = this.audioRef?.nativeElement;
    if (!audio) return;

    this.playingChannel = channel;
    audio.pause();
    audio.src = `http://localhost:3333/radio-stream?url=${encodeURIComponent(channel.url)}`;
    audio.load();
    audio.play();
    this._cdr.markForCheck();
  }

  stopPlayback() {
    if (!isPlatformBrowser(this._platformId)) return;
    const audio = this.audioRef?.nativeElement;
    if (!audio) return;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    this.playingChannel = null;
    this._cdr.markForCheck();
  }

  async showChannelOptions(channel: IChannel) {
    if (!channel) return;
    this._canInput$.next(false);
    const t = (k: string) => this._transloco.translate(k) as string;
    const options = [
      { name: t('options.makeInvisible'), callback: async () => { await window.electronAPI.hideChannel(channel.id, true); await this._reload(); } },
    ];
    const result = await this._dialogService.openMultiChoice(channel.name, null, options);
    this._canInput$.next(true);
    if (result !== null) await options[result].callback();
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  private async _reload() {
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    this.channels = await (window.electronAPI.getChannels(playlistId, MediaTypeEnum.RADIO, 'Radios') as unknown as Promise<IChannel[]>);
    this.activeIndex = Math.min(this.activeIndex, this.channels.length - 1);
    this._cdr.markForCheck();
  }

  selectChannel(channel: IChannel, index: number) {
    this.activeIndex = index;
    this.playChannel(channel);
  }

  goHome() {
    this._system.isLoaded$.next(true);
    this.stopPlayback();
    this._router.navigateByUrl('/home');
  }

  ngOnDestroy(): void {
    this._system.isLoaded$.next(true);
    this.stopPlayback();
    this._destroy$.next();
    this._destroy$.complete();
  }
}
