import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, OnDestroy, OnInit } from '@angular/core';
import { BehaviorSubject, combineLatest, firstValueFrom, map, Subject, takeUntil } from 'rxjs';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { MatDialog } from '@angular/material/dialog';
import { ImportPlaylistDialog } from '../../components/import-playlist-dialog/import-playlist-dialog';
import { DialogService } from '../../services/dialog.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActionBarComponent } from "../../components/action-bar/action-bar";
import { ControllerActionComponent } from "../../components/controller-action/controller-action";

@Component({
  standalone: true,
  selector: 'app-playlists',
  imports: [CommonModule, TranslocoModule, MatProgressSpinnerModule, ActionBarComponent, ControllerActionComponent],
  templateUrl: './playlists.html',
  styleUrl: './playlists.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaylistsComponent implements OnInit, OnDestroy {
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialog = inject(MatDialog);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private _latestPlaylists: any[] = [];

  public activeIndex = 0;
  public refreshingId: number | null = null;
  public systemName$ = this._system.systemName$;
  public viewData$ = combineLatest([this._system.playlists$, this._system.defaultPlaylistId$]).pipe(
    map(([playlists, defaultId]) => ({ playlists, defaultId }))
  );

  ngOnInit() {
    this.viewData$
      .pipe(takeUntil(this._destroy$))
      .subscribe(data => {
        this._latestPlaylists = data.playlists;
        this._cdr.markForCheck();
      });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this._canInput$.value || button === null) return;

        const maxIndex = this._latestPlaylists.length; // last item = import card

        switch (button) {
          case 'right':
            if (this.activeIndex < maxIndex) {
              this.activeIndex++;
              this._cdr.markForCheck();
            }
            break;
          case 'left':
            if (this.activeIndex > 0) {
              this.activeIndex--;
              this._cdr.markForCheck();
            }
            break;
          case 'down': {
            const next = this.activeIndex + 4;
            if (next <= maxIndex) {
              this.activeIndex = next;
              this._cdr.markForCheck();
            }
            break;
          }
          case 'up': {
            const prev = this.activeIndex - 4;
            if (prev >= 0) {
              this.activeIndex = prev;
              this._cdr.markForCheck();
            }
            break;
          }
          case 'confirm':
            if (this.activeIndex === this._latestPlaylists.length) {
              this.importPlaylist();
            } else {
              this.setDefaultPlaylist(this._latestPlaylists[this.activeIndex].id);
            }
            break;
          case 'start':
            if (this.activeIndex < this._latestPlaylists.length) {
              this.openOptions(this._latestPlaylists[this.activeIndex]);
            }
            break;
          case 'cancel':
            this.goToSettings();
            break;
        }
      });
  }

  goHome() {
    this._router.navigateByUrl('/home');
  }

  goToSettings() {
    this._router.navigateByUrl('/settings');
  }

  async importPlaylist() {
    this._canInput$.next(false);
    const ref = this._dialog.open(ImportPlaylistDialog, { width: '560px', maxWidth: 'none' });
    await firstValueFrom(ref.afterClosed());
    this._canInput$.next(true);
  }

  async openOptions(playlist: any) {
    this._canInput$.next(false);
    let confirmed_refresh = false;
    let confirmed_epg_refresh = false;
    try {
      const isFile = !!playlist.isFile;
      const options = [
        { name: this._transloco.translate('playlists.update'), disabled: false, callback: async () => {} },
        { name: this._transloco.translate('playlists.refresh'), disabled: isFile, callback: async () => {} },
        { name: this._transloco.translate('playlists.refreshEpg'), disabled: isFile, callback: async () => {} },
        { name: this._transloco.translate('common.delete'), disabled: false, callback: async () => {} },
      ];
      const result = await this._dialogService.openMultiChoice(playlist.name, null, options);
      if (result === null) return;

      if (result === 0) {
        const ref = this._dialog.open(ImportPlaylistDialog, {
          width: '560px',
          maxWidth: 'none',
          data: { mode: 'edit', playlistId: playlist.id, playlist },
        });
        await firstValueFrom(ref.afterClosed());
      } else if (result === 1) {
        const confirmed = await this._dialogService.openConfirm(this._transloco.translate('playlists.refreshConfirm'));
        if (confirmed) confirmed_refresh = true;
      } else if (result === 2) {
        confirmed_epg_refresh = true;
      } else if (result === 3) {
        const confirmed = await this._dialogService.openConfirm(this._transloco.translate('playlists.deleteConfirm'));
        if (!confirmed) return;
        await this._system.deletePlaylist(playlist.id);
      }
    } finally {
      this._canInput$.next(true);
    }

    if (confirmed_refresh || confirmed_epg_refresh) {
      this._canInput$.next(false);
      this.refreshingId = playlist.id;
      this._cdr.markForCheck();
      try {
        const res = await (confirmed_refresh ? this._system.refreshPlaylist(playlist.id, true) : this._system.forceDownloadEpg(playlist.id));
        if (!res?.success) {
          await this._dialogService.openConfirm(this._transloco.translate('playlists.refreshError'));
        }
      } finally {
        this.refreshingId = null;
        this._canInput$.next(true);
        this._cdr.markForCheck();
      }
    }
  }

  async setDefaultPlaylist(playlistId: number) {
    await this._system.setDefaultPlaylist(playlistId);
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
