import { Component, ElementRef, Inject, inject, OnDestroy, OnInit, PLATFORM_ID, signal, ViewChild } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ElectronService } from './services/electron.service';
import { Observable, Subject, takeUntil } from 'rxjs';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { SystemService } from './services/system.service';
import { MatDialogModule } from '@angular/material/dialog';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, CommonModule, MatDialogModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  @ViewChild('bgVideo', { static: true }) bgVideoRef!: ElementRef<HTMLVideoElement>;

  private readonly _destroy$ = new Subject<void>();

  protected readonly title = signal('Vapor IPTV');
  private readonly _electron = inject(ElectronService);
  private readonly _router = inject(Router);
  private readonly _system = inject(SystemService);

  private _isBrowser: boolean = false;

  public isLoaded$: Observable<boolean> = this._system.isLoaded$;
  public isHome$: Observable<boolean> = this._system.isHome$;

  constructor(@Inject(PLATFORM_ID) platformId: Object) {
    this._isBrowser = isPlatformBrowser(platformId);
  }

  async ngOnInit() {
    if (!this._isBrowser) return;

    this._system.setLoaded(true);
    this._router.navigateByUrl('/home');

    this.isHome$
      .pipe(takeUntil(this._destroy$))
      .subscribe(isHome => {
        if (isHome) {
          this.bgVideoRef.nativeElement.play();
        } else {
          this.bgVideoRef.nativeElement.pause();
        }
      })
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
