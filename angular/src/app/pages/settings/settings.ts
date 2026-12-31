import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { MediaTypeEnum } from '../../models/channel.model';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { ActionBarComponent } from "../../components/action-bar/action-bar";
import { ControllerActionComponent } from "../../components/controller-action/controller-action";

import type { LayoutResolution } from '../../../types/electron';

type NavItem = 'resolution' | 'name' | 'pin' | 'language' | 'deleteMoviesHistory' | 'deleteSeriesHistory' | 'chooseBg' | 'openFolder' | 'about';

@Component({
  standalone: true,
  selector: 'app-settings',
  imports: [CommonModule, TranslocoModule, ActionBarComponent, ControllerActionComponent],
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements OnInit, OnDestroy {

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  public readonly availableLangs = this._transloco.getAvailableLangs() as string[];
  public readonly MediaTypeEnum = MediaTypeEnum;

  private readonly _navItems: NavItem[] = ['name', 'pin', 'language', 'resolution', 'chooseBg', 'openFolder', 'about'];

  public activeSettingIndex = 0;
  public systemName$ = this._system.systemName$;
  public backgroundFile$ = this._system.backgroundFile$;
  public name = '';
  public pin = '';

  layout?: LayoutResolution;
  private unsubscribeResolution?: () => void;

  resolutionLabel(size: { width: number; height: number }, auto = false) {
    const dimensions = size.width + ' × ' + size.height;
    return auto ? this._transloco.translate('settings.automatic') + ' · ' + dimensions : dimensions;
  }

  get currentResolution() {
    const layout = this.layout;
    if (!layout) return '';
    const choice = layout.options.find(option => option.height === layout.selected);
    return this.resolutionLabel(choice ?? layout.automatic, !choice);
  }

  async chooseResolution() {
    if (!this.layout || !this._canInput$.value) return;
    this._canInput$.next(false);
    try {
      const layout = this.layout;
      const options = [layout.automatic, ...layout.options].map((size, index) => {
        const height = index === 0 ? 0 : size.height;
        return {
          name: (layout.selected === height ? '✓ ' : '') + this.resolutionLabel(size, index === 0),
          callback: () => window.electronAPI.setResolution(height),
        };
      });
      const result = await this._dialogService.openMultiChoice(
        this._transloco.translate('settings.resolution'), null, options);
      if (result != null) this.layout = await options[result].callback();
    } finally {
      this._canInput$.next(true);
      this._cdr.markForCheck();
    }
  }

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
    this.unsubscribeResolution = window.electronAPI.onResolutionChanged?.(layout => {
      this.layout = layout;
      this._cdr.markForCheck();
    });
    this.layout = await window.electronAPI.getResolution?.();
    const settings = await firstValueFrom(this._system.settings$);
    this.name = settings?.name ?? '';
    this.pin = settings?.pin ?? '';
    this._cdr.markForCheck();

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
          case 'start':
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
      case 'resolution': this.chooseResolution(); break;
      case 'language':             this._cycleLang(); break;
      case 'deleteMoviesHistory':  this.deleteHistory(MediaTypeEnum.VOD); break;
      case 'deleteSeriesHistory':  this.deleteHistory(MediaTypeEnum.SERIES); break;
      case 'chooseBg':   this.chooseBg(); break;
      case 'about':      this.openAbout(); break;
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
    const result = await this._dialogService.openInput(this.name, this._transloco.translate('settings.appName'), 12);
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

  async chooseBg() {
    if (!this._canInput$.value) return;
    this._canInput$.next(false);
    try {
      const [files, current] = await Promise.all([
        window.electronAPI.listBackgrounds(), firstValueFrom(this.backgroundFile$),
      ]);
      const options = [null, ...files].map(file => ({
        name: (file === current ? '✓ ' : '') + (file ?? this._transloco.translate('settings.defaultBackground')),
        callback: () => file === null ? window.electronAPI.removeBackground() : window.electronAPI.setBackground(file),
      }));
      const result = await this._dialogService.openMultiChoice(
        this._transloco.translate('settings.background'), null, options);
      if (result == null) return;
      await options[result].callback();
      this._system.loadSettings();
    } finally {
      this._canInput$.next(true);
    }
  }

  async openAbout() {
    if (!this._canInput$.value) return;
    this._canInput$.next(false);
    try {
      await this._dialogService.openAbout();
    } finally {
      this._canInput$.next(true);
    }
  }

  openFolder() {
    window.electronAPI.openBackgroundsFolder();
  }


  goHome() {
    this._router.navigateByUrl('/home');
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  ngOnDestroy() {
    this.unsubscribeResolution?.();
    this._destroy$.next();
    this._destroy$.complete();
  }
}
