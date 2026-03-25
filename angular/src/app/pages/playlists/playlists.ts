import { ChangeDetectorRef, Component, inject, OnDestroy, OnInit } from '@angular/core';
import { combineLatest, firstValueFrom, map, Observable, shareReplay, Subject, switchMap, takeUntil } from 'rxjs';
import { MediaTypeEnum } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { MatDialog } from '@angular/material/dialog';
import { ImportPlaylistDialog } from '../../components/import-playlist-dialog/import-playlist-dialog';

@Component({
  standalone: true,
  selector: 'app-playlists',
  imports: [CommonModule],
  templateUrl: './playlists.html',
  styleUrl: './playlists.scss',
})
export class PlaylistsComponent implements OnInit, OnDestroy {
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);
  private _dialog = inject(MatDialog);

  private readonly _destroy$ = new Subject<void>();

  public liveCategories$: Observable<Array<{ name: string, quantity: number }>> = this._system.defaultPlaylistId$
    .pipe(
      switchMap(defaultPlaylistId => window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.LIVE)),
      shareReplay(1),
    );

  public systemName$ = this._system.systemName$;
  public viewData$ = combineLatest([this._system.playlists$, this._system.defaultPlaylistId$]).pipe(
    map(([playlists, defaultId]) => ({ playlists, defaultId }))
  );

  ngOnInit() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null) return;

        switch (button) {
          case 'left':
          break;
          case 'right':
          break;
          case 'down':
          break;
          case 'up':
          break;
          case 'confirm':
          break;
          case 'cancel':
            this.goToSettings();
          break;
        }

        this._cdr.markForCheck();
      });
  }

  goHome() {
    this._router.navigateByUrl('/home');
  }

  goToSettings() {
    this._router.navigateByUrl('/settings');
  }

  async importPlaylist() {
    console.log('opening');
    const ref = this._dialog.open(ImportPlaylistDialog, {
      width: '600px',
      data: { foo: 'bar' } // opcional
    });

    const result = await firstValueFrom(ref.afterClosed());
    console.log('Dialog result:', result);
  }

  async deletePlaylist(playlistId: number) {
    await this._system.deletePlaylist(playlistId);
  }

  async setDefaultPlaylist(playlistId: number) {
    await this._system.setDefaultPlaylist(playlistId);
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
