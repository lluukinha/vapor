import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, ViewChild, ChangeDetectionStrategy } from "@angular/core";
import { CommonModule } from "@angular/common";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { BehaviorSubject, Subject, takeUntil } from "rxjs";
import { GamepadService } from "../../services/gamepad.service";
import { SystemService } from "../../services/system.service";
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DialogService } from "../../services/dialog.service";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

enum LoginTypeEnum { URL, USERNAME, FILE }

type FieldId = 'name' | 'url' | 'host' | 'username' | 'password' | 'cancel' | 'import';

const TABS = [LoginTypeEnum.USERNAME, LoginTypeEnum.URL, LoginTypeEnum.FILE] as const;

const FIELDS_BY_TAB: Record<LoginTypeEnum, FieldId[]> = {
  [LoginTypeEnum.USERNAME]: ['name', 'host', 'username', 'password', 'cancel', 'import'],
  [LoginTypeEnum.URL]:      ['name', 'url', 'cancel', 'import'],
  [LoginTypeEnum.FILE]:     ['name', 'cancel', 'import'],
};

@Component({
  standalone: true,
  selector: 'app-import-playlist-dialog',
  imports: [CommonModule, MatProgressSpinnerModule, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './import-playlist-dialog.html',
})
export class ImportPlaylistDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  private readonly _data = inject<{ mode?: 'edit'; playlistId?: number; playlist?: any } | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly _gamepad = inject(GamepadService);
  private readonly _system = inject(SystemService);
  private readonly _transloco = inject(TranslocoService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _dialogService = inject(DialogService);
  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);

  public isEditMode = this._data?.mode === 'edit';
  public loginType = LoginTypeEnum.USERNAME;
  public loginTypeEnum = LoginTypeEnum;
  public isLoading = false;
  public outputMessage = '';
  public activeFieldIndex = 0;

  public values: Record<'name' | 'url' | 'host' | 'username' | 'password', string> = {
    name: '', url: '', host: '', username: '', password: '',
  };

  private readonly _type = 'm3u_plus';
  private readonly _output = 'ts';
  private _selectedFile: File | null = null;
  public selectedFileName = '';

  constructor(public dialogRef: MatDialogRef<ImportPlaylistDialog>) {
    if (this.isEditMode && this._data?.playlist) {
      const p = this._data.playlist;
      this.values.name = p.name ?? '';
      this.values.url = p.url ?? '';
      this.values.host = p.host ?? '';
      this.values.username = p.login ?? '';
      this.values.password = p.password ?? '';

      if (p.isFile) {
        this.loginType = LoginTypeEnum.FILE;
      } else if (p.host && p.login) {
        this.loginType = LoginTypeEnum.USERNAME;
      } else {
        this.loginType = LoginTypeEnum.URL;
      }
    }

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput$.value) return;

        const items = FIELDS_BY_TAB[this.loginType];

        switch (button) {
          case 'up':
            if (this.activeFieldIndex > 0) {
              this.activeFieldIndex--;
              this._cdr.markForCheck();
            }
            break;
          case 'down':
            if (this.activeFieldIndex < items.length - 1) {
              this.activeFieldIndex++;
              this._cdr.markForCheck();
            }
            break;
          case 'l1':
          case 'left': {
            const field = FIELDS_BY_TAB[this.loginType][this.activeFieldIndex];
            if (field === 'cancel' || field === 'import') {
              if (field === 'import') {
                this.activeFieldIndex = FIELDS_BY_TAB[this.loginType].indexOf('cancel');
                this._cdr.markForCheck();
              }
            } else {
              const idx = TABS.indexOf(this.loginType);
              if (idx > 0) {
                this.loginType = TABS[idx - 1];
                this.activeFieldIndex = 0;
                this._cdr.markForCheck();
              }
            }
            break;
          }
          case 'r1':
          case 'right': {
            const field = FIELDS_BY_TAB[this.loginType][this.activeFieldIndex];
            if (field === 'cancel' || field === 'import') {
              if (field === 'cancel') {
                this.activeFieldIndex = FIELDS_BY_TAB[this.loginType].indexOf('import');
                this._cdr.markForCheck();
              }
            } else {
              const idx = TABS.indexOf(this.loginType);
              if (idx < TABS.length - 1) {
                this.loginType = TABS[idx + 1];
                this.activeFieldIndex = 0;
                this._cdr.markForCheck();
              }
            }
            break;
          }
          case 'confirm':
            this._activate();
            break;
          case 'start':
            this.import();
            break;
          case 'cancel':
            this.closeDialog();
            break;
        }
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  isActiveField(id: FieldId): boolean {
    return FIELDS_BY_TAB[this.loginType][this.activeFieldIndex] === id;
  }

  private _activate() {
    const field = FIELDS_BY_TAB[this.loginType][this.activeFieldIndex];
    if (field === 'import') {
      this.import();
    } else if (field === 'cancel') {
      this.closeDialog();
    } else {
      this._editField(field);
    }
  }

  async _editField(field: 'name' | 'url' | 'host' | 'username' | 'password') {
    this._canInput$.next(false);
    const heading = this._transloco.translate(`importPlaylist.field${field.charAt(0).toUpperCase() + field.slice(1)}`);
    const result = await this._dialogService.openInput(this.values[field], heading);
    this._canInput$.next(true);
    if (typeof result === 'string') {
      this.values[field] = result;
      this._cdr.markForCheck();
    }
  }

  switchTab(tab: LoginTypeEnum) {
    this.loginType = tab;
    this.activeFieldIndex = 0;
  }

  onKeyDown(event: KeyboardEvent) {
    // Enter is left to GamepadService: it edits the selected field in the Steam
    // desktop profile (A sends Enter) and imports in the ordinary keyboard profile.
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.closeDialog();
    }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    this._selectedFile = input.files?.[0] ?? null;
    this.selectedFileName = this._selectedFile?.name ?? '';
    this._cdr.markForCheck();
  }

  get isFormValid(): boolean {
    const { name, url, host, username, password } = this.values;
    if (!name.trim()) return false;
    if (this.isEditMode && this.loginType === LoginTypeEnum.FILE) return true;
    switch (this.loginType) {
      case LoginTypeEnum.URL:      return !!url.trim();
      case LoginTypeEnum.USERNAME: return !!host.trim() && !!username.trim() && !!password.trim();
      case LoginTypeEnum.FILE:     return !!this._selectedFile;
    }
  }

  async import() {
    if (!this.isFormValid || this.isLoading) return;
    this._canInput$.next(false);
    this.isLoading = true;
    this.outputMessage = '';
    this._cdr.markForCheck();

    const { name, url, host, username, password } = this.values;

    let realUrl: string;
    let resolvedHost = host;
    let resolvedUsername = username;
    let resolvedPassword = password;

    if (this.loginType === LoginTypeEnum.URL) {
      realUrl = url;
      try {
        const parsed = new URL(url);
        resolvedHost = parsed.origin;
        resolvedUsername = parsed.searchParams.get('username') ?? '';
        resolvedPassword = parsed.searchParams.get('password') ?? '';
      } catch { /* malformed URL — leave resolved values empty */ }
    } else if (this.loginType === LoginTypeEnum.USERNAME) {
      realUrl = `${host}/get.php?username=${username}&password=${password}&type=${this._type}&output=${this._output}`;
    } else {
      realUrl = this._data?.playlist?.url ?? '';
      resolvedHost = this._data?.playlist?.host ?? '';
      resolvedUsername = this._data?.playlist?.login ?? '';
      resolvedPassword = this._data?.playlist?.password ?? '';
    }

    if (this.isEditMode) {
      await this._system.updatePlaylist(this._data!.playlistId!, {
        name,
        url: realUrl,
        host: resolvedHost,
        login: resolvedUsername,
        password: resolvedPassword,
      });
      this.isLoading = false;
      this._canInput$.next(true);
      this._cdr.markForCheck();
      this.closeDialog();
      return;
    }

    const importResponse = await this._system.importPlaylist(
      { name, url: realUrl, host: resolvedHost, login: resolvedUsername, password: resolvedPassword, isFile: this.loginType === LoginTypeEnum.FILE },
      this._selectedFile ? await this._selectedFile.text() : null
    );

    this.isLoading = false;
    this._canInput$.next(true);
    // The closing animation keeps this view alive; refresh the loading branch
    // before the dialog detaches it (Angular 22 also checks that closing view).
    this._cdr.markForCheck();

    if (!importResponse) {
      this.outputMessage = this._transloco.translate('importPlaylist.errorImporting') as string;
      return;
    }

    this.closeDialog();
  }

  closeDialog() {
    this.dialogRef.close(null);
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
