import { ChangeDetectorRef, Component, inject, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { MediaTypeEnum } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { TranslocoModule } from '@jsverse/transloco';
import { combineLatest, firstValueFrom, map, Observable, of, shareReplay, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ElectronService } from '../../services/electron.service';
import { SystemService } from '../../services/system.service';
import { ActionBarComponent } from "../../components/action-bar/action-bar";
import { ControllerActionComponent } from "../../components/controller-action/controller-action";

@Component({
  standalone: true,
  selector: 'app-home',
  imports: [CommonModule, TranslocoModule, ActionBarComponent, ControllerActionComponent],
  templateUrl: './home.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './home.scss',
})
export class HomeComponent implements OnDestroy {

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _electron = inject(ElectronService);
  private _system = inject(SystemService);

  private _destroy$ = new Subject<void>();
  public isShowingLogo$ = this._system.isShowingLogo$;
  public isShowingButtons$ = this._system.isShowingButtons$;
  public isStartupLoading$ = this._system.isStartupLoading$;
  public systemName$ = this._system.systemName$;
  public bgIsVideo$ = this._system.bgIsVideo$;
  public isBgPaused$ = this._system.bgVideoPaused$;
  public selectedSectionIndex = 0;

  protected sections$: Observable<{ name: string, id: string, method: () => void; }[]> = combineLatest([this._system.defaultPlaylistId$, this._system.playlists$])
    .pipe(
      switchMap(async ([defaultPlaylistId]) => {
        // Downloads live on disk, so they are counted independently of the playlist.
        const downloadsCount = await this._downloadsCount();
        if (!defaultPlaylistId) return { homeSettings: [] as any[], downloadsCount };
        const homeSettings = await (window.electronAPI.getHome(defaultPlaylistId) as unknown as Promise<any[]>);
        return { homeSettings, downloadsCount };
      }),
      map(({ homeSettings, downloadsCount }) => {
        const liveChannels = {
          name: "Live channels",
          id: MediaTypeEnum.LIVE,
          method: () => { this.goLiveChannels() }
        };

        const vods = {
          name: "Movies",
          id: MediaTypeEnum.VOD,
          method: () => { this.goVod() }
        };

        const series = {
          name: "Series",
          id: MediaTypeEnum.SERIES,
          method: () => { this.goSeries() }
        };

        const radio = {
          name: "Radio",
          id: MediaTypeEnum.RADIO,
          method: () => { this.goRadio() }
        };

        const sections = [];

        if (homeSettings.some(s => s.type === MediaTypeEnum.LIVE && s.quantity > 0)) {
          sections.push(liveChannels);
        }

        if (homeSettings.some(s => s.type === MediaTypeEnum.VOD && s.quantity > 0)) {
          sections.push(vods);
        }

        if (homeSettings.some(s => s.type === MediaTypeEnum.SERIES && s.quantity > 0)) {
          sections.push(series);
        }

        if (homeSettings.some(s => s.type === MediaTypeEnum.RADIO && s.quantity > 0)) {
          sections.push(radio);
        }

        if (downloadsCount > 0) {
          sections.push({ name: "Downloads", id: "downloads", method: () => { this.goDownloads() } });
        }

        sections.push({ name: "Playlists", id: "playlists", method: () => { this.goToPlaylists() }});
        sections.push({ name: "Settings", id: "settings", method: () => { this.goToSettings() } });
        sections.push({ name: "Exit", id: 'exit', method: () => { this.quit() } });

        return sections;
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  constructor() {
    this._gamepad.buttonPressed$
      .pipe(
        takeUntil(this._destroy$)
      )
      .subscribe(async button => {
        const sections = await firstValueFrom(this.sections$);
        switch (button) {
          case 'up':
            if (this.selectedSectionIndex > 0) {
              this.selectedSectionIndex -= 1;
              this._cdr.markForCheck();
            }

            break;
          case 'down':
            if (this.selectedSectionIndex < (sections.length - 1)) {
              this.selectedSectionIndex += 1;
              this._cdr.markForCheck();
            }
            break;
          case 'secondary':
            this._system.triggerLoaded();
          break;
          case 'select': {
            const paused = this._system.bgVideoPaused$.value;
            this._system.bgVideoPaused$.next(!paused);
            break;
          }
          case 'confirm':
          case 'start':
            return sections[this.selectedSectionIndex].method();
        }
      });
  }

  onClickSection(section: any, event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    section.method();
  }

  moveIndex(offset: number, sections: any[]) {
    const next = this.selectedSectionIndex + offset;
    if (next >= 0 && next < sections.length) {
      this.selectedSectionIndex = next;
      this._cdr.markForCheck();
    }
  }

  goLiveChannels() {
    this._router.navigateByUrl('/channels');
  }

  goVod() {
    this._router.navigateByUrl('/vod');
  }

  goSeries() {
    this._router.navigateByUrl('/series');
  }

  goRadio() {
    this._router.navigateByUrl('/radio');
  }

  goDownloads() {
    this._router.navigateByUrl('/downloads');
  }

  private async _downloadsCount(): Promise<number> {
    if (typeof window === 'undefined' || !window.electronAPI) return 0;
    try {
      return await window.electronAPI.getDownloadsCount();
    } catch {
      return 0;
    }
  }

  goToSettings() {
    this._router.navigateByUrl('/settings');
  }

  goToPlaylists() {
    this._router.navigateByUrl('/playlists');
  }

  logout() {
    this._electron.logout();
  }

  quit() {
    this._electron.quit();
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
