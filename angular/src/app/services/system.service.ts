import { isPlatformBrowser } from "@angular/common";
import { Inject, Injectable, PLATFORM_ID } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { BehaviorSubject, distinctUntilChanged, filter, map, Observable, of, ReplaySubject, shareReplay, startWith, Subject, switchMap, takeUntil } from "rxjs";

@Injectable({ providedIn: 'root' })
export class SystemService {

  private _destroy$ = new Subject<void>();
  private _loadSettings$ = new ReplaySubject<void>(1);
  private _isBrowser = false;

  public isLoaded$ = new BehaviorSubject<boolean>(false);
  public isHome$: Observable<boolean>;
  public isShowingButtons$ = new BehaviorSubject<boolean>(false);
  public isShowingLogo$ = new BehaviorSubject<boolean>(false);
  public settings$: Observable<any>;
  public defaultPlaylistId$: Observable<number>;
  public systemName$: Observable<string>;

  public NOT_FOUND_IMAGE_PATH = "assets/images/not-found.png";

  constructor(
    @Inject(PLATFORM_ID) platformId: Object,
    private _router: Router
  ) {
    this._isBrowser = isPlatformBrowser(platformId);
    this.loadSettings();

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

    this.systemName$ = this.settings$
      .pipe(
        map(s => s?.name),
        distinctUntilChanged(),
        shareReplay(1)
      );

    this.isHome$ = this._router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this._router.url === '/' || this._router.url === '/home'),
      startWith(this._router.url === '/' || this._router.url === '/home'),
      distinctUntilChanged()
    );

    this.isLoaded$
      .pipe(
        distinctUntilChanged(),
        takeUntil(this._destroy$)
      )
      .subscribe(isLoaded => {
        if (!isLoaded) {
          this.isShowingButtons$.next(false);
          this.isShowingLogo$.next(false);
        } else {
          setTimeout(() => this.isShowingLogo$.next(true), 2000);
          setTimeout(() => this.isShowingButtons$.next(true), 3000);
        }
      });
  }

  setLoaded(isLoaded: boolean) {
    this.isLoaded$.next(isLoaded);
  }

  loadSettings() {
    this._loadSettings$.next();
  }

  triggerLoaded() {
    this.isLoaded$.next(!this.isLoaded$.value);
  }

  killCurrentPlayer() {
    if (this._isBrowser) window.electronAPI.killProcess();
  }
}