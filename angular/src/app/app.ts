import { ChangeDetectorRef, Component, ElementRef, HostListener, Inject, inject, OnDestroy, OnInit, PLATFORM_ID, signal, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ElectronService } from './services/electron.service';
import { Observable, Subject, takeUntil } from 'rxjs';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { SystemService } from './services/system.service';
import { MatDialogModule } from '@angular/material/dialog';
import { GamepadService } from './services/gamepad.service';
import { TranslocoModule } from '@jsverse/transloco';

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, CommonModule, MatDialogModule, TranslocoModule],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  @ViewChild('bgVideo', { static: true }) bgVideoRef!: ElementRef<HTMLVideoElement>;

  @HostListener('document:keydown.tab', ['$event'])
  preventTabFocus(event: Event) {
    if (!this._gamepad.keyboardBindings.select.codes.includes('Tab')) event.preventDefault();
  }

  private readonly _destroy$ = new Subject<void>();
  private _backgroundRequest = 0;

  protected readonly title = signal('Vapor IPTV');
  private readonly _electron = inject(ElectronService);
  private readonly _router = inject(Router);
  private readonly _system = inject(SystemService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _gamepad = inject(GamepadService);

  private _isBrowser: boolean = false;

  public isLoaded$: Observable<boolean> = this._system.isLoaded$;
  public isHome$: Observable<boolean> = this._system.isHome$;
  public hasGamepad$ = this._gamepad.hasGamepad$;

  public bgUrl: string = 'assets/videos/bg1.mp4';
  public bgIsVideo: boolean = true;

  constructor(@Inject(PLATFORM_ID) platformId: Object) {
    this._isBrowser = isPlatformBrowser(platformId);
  }

  async ngOnInit() {
    if (!this._isBrowser) return;

    this._system.setLoaded(true);
    this._router.navigateByUrl('/home');

    this._system.backgroundFile$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async filename => {
        const request=++this._backgroundRequest;
        if (filename) {
          const result = await window.electronAPI.getBackground();
          if (request!==this._backgroundRequest) return;
          if (result) {
            const ext = '.' + result.filename.split('.').pop()!.toLowerCase();
            this.bgIsVideo = !IMAGE_EXTS.includes(ext);
            this.bgUrl = result.url;
          }
        } else {
          this.bgIsVideo = true;
          this.bgUrl = 'assets/videos/bg1.mp4';
        }

        this._cdr.detectChanges();
        if (this.bgIsVideo) {
          const video=this.bgVideoRef.nativeElement;
          video.load();
          if (this._system.bgVideoPaused$.value) video.pause();
          else void video.play().catch(()=>{});
        }

      });

    this._system.bgVideoPaused$
      .pipe(takeUntil(this._destroy$))
      .subscribe(paused => {
        if (!this.bgIsVideo) return;
        if (paused) {
          this.bgVideoRef.nativeElement.pause();
        } else {
          void this.bgVideoRef.nativeElement.play().catch(()=>{});
        }
      });
  }

  ngOnDestroy(): void {
    this._backgroundRequest++;
    this._destroy$.next();
    this._destroy$.complete();
  }
}
