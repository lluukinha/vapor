import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';

@Component({
  standalone: true,
  selector: 'app-settings',
  imports: [CommonModule, FormsModule],
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
})
export class SettingsComponent implements OnInit, OnDestroy {
  @ViewChild('bgFileInput') bgFileInputRef!: ElementRef<HTMLInputElement>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();

  public systemName$ = this._system.systemName$;
  public backgroundFile$ = this._system.backgroundFile$;
  public name = '';
  public pin = '';
  public isSaving = false;
  public saved = false;
  public isUploadingBg = false;

  async ngOnInit() {
    const settings = await firstValueFrom(this._system.settings$);
    this.name = settings?.name ?? '';
    this.pin = settings?.pin ?? '';
    this._cdr.markForCheck();

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'cancel':
            this.goHome();
            break;
          case 'confirm':
            this.save();
            break;
        }
      });
  }

  async save() {
    if (this.isSaving || !this.name.trim()) return;
    this.isSaving = true;
    this._cdr.markForCheck();

    await this._system.updateSettings(this.name.trim(), this.pin);

    this.isSaving = false;
    this.saved = true;
    this._cdr.markForCheck();

    setTimeout(() => {
      this.saved = false;
      this._cdr.markForCheck();
    }, 2000);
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
