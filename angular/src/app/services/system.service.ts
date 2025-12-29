import { Injectable } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { BehaviorSubject, distinctUntilChanged, filter, map, Observable, startWith, Subject, takeUntil, tap } from "rxjs";

@Injectable({ providedIn: 'root' })
export class SystemService {

  private _destroy$ = new Subject<void>();
  public isLoaded$ = new BehaviorSubject<boolean>(false);
  public isHome$: Observable<boolean>;
  public isShowingButtons$ = new BehaviorSubject<boolean>(false);
  public isShowingLogo$ = new BehaviorSubject<boolean>(false);

  public NOT_FOUND_IMAGE_PATH = "assets/images/not-found.png";

  constructor(private _router: Router) {
    this.isHome$ = this._router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      tap(e => console.log({ e })),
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

  triggerLoaded() {
    this.isLoaded$.next(!this.isLoaded$.value);
  }
}