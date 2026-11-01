import { isPlatformBrowser } from "@angular/common";
import { Inject, Injectable, PLATFORM_ID } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { BehaviorSubject, distinctUntilChanged, filter, map, Observable, of, ReplaySubject, shareReplay, startWith, Subject, switchMap, takeUntil } from "rxjs";
import { ElectronService } from "./electron.service";

interface IPlaylistInfo {
  name: string;
  url: string;
  host: string;
  login: string;
  password: string;
  isFile: boolean;
}

@Injectable({ providedIn: 'root' })
export class SystemService {

  private _destroy$ = new Subject<void>();
  private _loadSettings$ = new ReplaySubject<void>(1);
  private _loadPlaylists$ = new ReplaySubject<void>(1);
  private _isBrowser = false;
  private _logoTimeout: ReturnType<typeof setTimeout> | null = null;
  private _buttonsTimeout: ReturnType<typeof setTimeout> | null = null;
  public catalogueChanged$ = new BehaviorSubject<number>(0);
  public isLoaded$ = new BehaviorSubject<boolean>(false);
  public isStartupLoading$ = new BehaviorSubject<boolean>(false);
  public isHome$: Observable<boolean>;
  public isRadioBackground$ = new BehaviorSubject<boolean>(false);
  public bgVideoPaused$ = new BehaviorSubject<boolean>(false);
  public bgIsVideo$!: Observable<boolean>;
  public isShowingButtons$ = new BehaviorSubject<boolean>(false);
  public isShowingLogo$ = new BehaviorSubject<boolean>(false);
  public settings$: Observable<any>;
  public defaultPlaylistId$: Observable<number>;
  public systemName$: Observable<string>;
  public backgroundFile$!: Observable<string | null>;

  public playlists$ = this._loadPlaylists$.pipe(
    switchMap(() => this._isBrowser ? window.electronAPI.getPlaylists() : of([])),
    shareReplay(1)
  )

  public NOT_FOUND_IMAGE_PATH = "assets/images/not-found.png";

  constructor(
    @Inject(PLATFORM_ID) platformId: Object,
    private _router: Router,
    private _electron: ElectronService
  ) {
    this._isBrowser = isPlatformBrowser(platformId);
    this.loadSettings();
    this.loadPlaylists();

    this.settings$ = this._loadSettings$.pipe(
      switchMap(() => this._isBrowser ? window.electronAPI.getSettings() : of(null)),
      shareReplay(1)
    );

    this.defaultPlaylistId$ = this.settings$
      .pipe(
        map(s => s?.defaultPlaylistId),
        distinctUntilChanged(),
        shareReplay(1)
      );

    this.defaultPlaylistId$
      .pipe(filter(id => !!id), distinctUntilChanged())
      .subscribe(async id => {
        if (!this._isBrowser) return;
        this.isStartupLoading$.next(true);
        try {
          await Promise.all([
            window.electronAPI.downloadEpg(id),
            this.refreshPlaylist(id),
          ]);
        } catch {}
        this.isStartupLoading$.next(false);
      });

    this.systemName$ = this.settings$
      .pipe(
        map(s => s?.name),
        distinctUntilChanged(),
        shareReplay(1)
      );

    const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

    this.backgroundFile$ = this.settings$
      .pipe(
        map(s => s?.backgroundFile ?? null),
        distinctUntilChanged(),
        shareReplay(1)
      );

    this.bgIsVideo$ = this.backgroundFile$.pipe(
      map(f => {
        if (!f) return true;
        const ext = '.' + f.split('.').pop()!.toLowerCase();
        return !IMAGE_EXTS.has(ext);
      }),
      shareReplay(1)
    );

    const isHomeOrRadio = () => ['/', '/home', '/radio'].includes(this._router.url);
    this.isHome$ = this._router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => isHomeOrRadio()),
      startWith(isHomeOrRadio()),
      distinctUntilChanged()
    );

    this.isLoaded$
      .pipe(
        distinctUntilChanged(),
        takeUntil(this._destroy$)
      )
      .subscribe(isLoaded => {
        clearTimeout(this._logoTimeout!);
        clearTimeout(this._buttonsTimeout!);
        if (!isLoaded) {
          this.isShowingButtons$.next(false);
          this.isShowingLogo$.next(false);
        } else {
          this._logoTimeout = setTimeout(() => this.isShowingLogo$.next(true), 0);
          this._buttonsTimeout = setTimeout(() => this.isShowingButtons$.next(true), 0);
        }
      });
  }

  setLoaded(isLoaded: boolean) {
    this.isLoaded$.next(isLoaded);
  }

  loadSettings() {
    this._loadSettings$.next();
  }

  loadPlaylists() {
    this._loadPlaylists$.next();
  }

  triggerLoaded() {
    this.isLoaded$.next(!this.isLoaded$.value);
  }

  killCurrentPlayer() {
    if (this._isBrowser) window.electronAPI.killProcess();
  }

  async importPlaylist(playlistInfo: IPlaylistInfo, file: any) {
    const playlistId = await this._electron.savePlaylist(playlistInfo, file);
    console.log('Playlist Id added: ' + playlistId);

    if (!!playlistId) {
      this.loadPlaylists();
      this.loadSettings();
    }
    return playlistId;
  }

  async deletePlaylist(playlistId: number) {
    await this._electron.deletePlaylist(playlistId);
    this.loadPlaylists();
    this.loadSettings();
  }

  async setDefaultPlaylist(playlistId: number) {
    await this._electron.setDefaultPlaylist(playlistId);
    this.loadPlaylists();
    this.loadSettings();
  }

  async updatePlaylist(playlistId: number, playlistInfo: any) {
    await window.electronAPI.updatePlaylist(playlistId, playlistInfo);
    this.loadPlaylists();
  }

  async refreshPlaylist(playlistId: number, force = false): Promise<{ success: boolean }> {
    const result = await window.electronAPI.refreshPlaylist(playlistId, force);
    if (result?.success) {
      this.loadPlaylists();
      this.catalogueChanged$.next(this.catalogueChanged$.value + 1);
    }
    return result;
  }

  async forceDownloadEpg(playlistId: number): Promise<{ success: boolean }> {
    return window.electronAPI.forceDownloadEpg(playlistId);
  }

  async updateSettings(name: string, pin: string, language: string) {
    await window.electronAPI.updateSettings(name, pin, language);
    this.loadSettings();
  }
}