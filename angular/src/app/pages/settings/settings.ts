import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { MediaTypeEnum } from '../../models/channel.model';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

type NavItem = 'name' | 'pin' | 'language' | 'deleteMoviesHistory' | 'deleteSeriesHistory' | 'playlists' | 'removeBg' | 'openFolder';

@Component({
  standalone: true,
  selector: 'app-settings',
  imports: [CommonModule, TranslocoModule],
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
})
export class SettingsComponent implements OnInit, OnDestroy {
  @ViewChild('bgFileInput') bgFileInputRef!: ElementRef<HTMLInputElement>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private _hasBgFile = false;

  public readonly availableLangs = this._transloco.getAvailableLangs() as string[];
  public readonly MediaTypeEnum = MediaTypeEnum;

  private get _navItems(): NavItem[] {
    return ['name', 'pin', 'language', 'deleteMoviesHistory', 'deleteSeriesHistory', 'playlists', ...(this._hasBgFile ? ['removeBg' as NavItem] : []), 'openFolder'];
  }

  public activeSettingIndex = 0;
  public systemName$ = this._system.systemName$;
  public backgroundFile$ = this._system.backgroundFile$;
  public name = '';
  public pin = '';
  public isUploadingBg = false;

  get activeLang(): string {
    return this._transloco.getActiveLang();
  }

  async setLanguage(lang: string) {
    this._transloco.setActiveLang(lang);
    await this._system.updateSettings(this.name, this.pin, lang);
    this._cdr.markForCheck();
  }

  isActiveItem(id: NavItem): boolean {
    return this._navItems[this.activeSettingIndex] === id;
  }

  async ngOnInit() {
    const settings = await firstValueFrom(this._system.settings$);
    this.name = settings?.name ?? '';
    this.pin = settings?.pin ?? '';
    this._cdr.markForCheck();

    this._system.backgroundFile$
      .pipe(takeUntil(this._destroy$))
      .subscribe(file => {
        const hasBg = !!file;
        if (hasBg !== this._hasBgFile) {
          this._hasBgFile = hasBg;
          if (this.activeSettingIndex >= this._navItems.length) {
            this.activeSettingIndex = this._navItems.length - 1;
          }
          this._cdr.markForCheck();
        }
      });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput$.value) return;
        switch (button) {
          case 'cancel':
            this.goHome();
            break;
          case 'up':
            if (this.activeSettingIndex > 0) {
              this.activeSettingIndex--;
              this._cdr.markForCheck();
            }
            break;
          case 'down':
            if (this.activeSettingIndex < this._navItems.length - 1) {
              this.activeSettingIndex++;
              this._cdr.markForCheck();
            }
            break;
          case 'confirm':
            this._activate();
            break;
        }
      });
  }

  private _activate() {
    switch (this._navItems[this.activeSettingIndex]) {
      case 'name':       this.editName(); break;
      case 'pin':        this.editPin(); break;
      case 'language':             this._cycleLang(); break;
      case 'deleteMoviesHistory':  this.deleteHistory(MediaTypeEnum.VOD); break;
      case 'deleteSeriesHistory':  this.deleteHistory(MediaTypeEnum.SERIES); break;
      case 'playlists':            this.goToPlaylists(); break;
      case 'removeBg':   this.removeBg(); break;
      case 'openFolder': this.openFolder(); break;
    }
  }

  public async _cycleLang() {
    this._canInput$.next(false);
    const options = this.availableLangs.map(lang => ({
      name: lang.toUpperCase(),
      callback: async () => { await this.setLanguage(lang); },
    }));
    const result = await this._dialogService.openMultiChoice(
      this._transloco.translate('settings.language') as string,
      null,
      options
    );
    this._canInput$.next(true);
    if (result !== null) await options[result].callback();
  }

  async deleteHistory(type: MediaTypeEnum) {
    this._canInput$.next(false);
    const confirmed = await this._dialogService.openConfirm(
      this._transloco.translate('settings.deleteHistoryConfirm') as string
    );
    this._canInput$.next(true);
    if (!confirmed) return;
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    await window.electronAPI.clearAllProgress(playlistId, type);
  }

  async editName() {
    this._canInput$.next(false);
    const result = await this._dialogService.openInput(this.name, 'App Name');
    this._canInput$.next(true);
    if (typeof result !== 'string' || result.trim().length === 0) return;

    this.name = result.trim();
    await this._system.updateSettings(this.name, this.pin, this.activeLang);
    this._cdr.markForCheck();
  }

  async editPin() {
    this._canInput$.next(false);
    const verified = await this._dialogService.openPin();
    if (!verified) {
      this._canInput$.next(true);
      return;
    }
    const newPin = await this._dialogService.openPinEntry();
    this._canInput$.next(true);
    if (newPin === null) return;
    this.pin = newPin;
    await this._system.updateSettings(this.name, this.pin, this.activeLang);
    this._cdr.markForCheck();
  }

  async onBgFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.isUploadingBg = true;
    this._cdr.markForCheck();

    const buffer = await file.arrayBuffer();
    await window.electronAPI.saveBackground(file.name, buffer);
    this._system.loadSettings();

    this.isUploadingBg = false;
    this.bgFileInputRef.nativeElement.value = '';
    this._cdr.markForCheck();
  }

  openFolder() {
    window.electronAPI.openBackgroundsFolder();
  }

  async removeBg() {
    await window.electronAPI.removeBackground();
    this._system.loadSettings();
  }

  goHome() {
    this._router.navigateByUrl('/home');
  }

  goToPlaylists() {
    this._router.navigateByUrl('/playlists');
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
