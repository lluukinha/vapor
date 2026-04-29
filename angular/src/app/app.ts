import { ChangeDetectorRef, Component, ElementRef, HostListener, Inject, inject, OnDestroy, OnInit, PLATFORM_ID, signal, ViewChild } from '@angular/core';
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
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  @ViewChild('bgVideo', { static: true }) bgVideoRef!: ElementRef<HTMLVideoElement>;

  @HostListener('document:keydown.tab', ['$event'])
  preventTabFocus(event: Event) {
    event.preventDefault();
  }

  private readonly _destroy$ = new Subject<void>();
  private _blobUrl: string | null = null;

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
        if (this._blobUrl) {
          URL.revokeObjectURL(this._blobUrl);
          this._blobUrl = null;
        }

        if (filename) {
          const result = await window.electronAPI.getBackground();
          if (result) {
            const ext = '.' + result.filename.split('.').pop()!.toLowerCase();
            this.bgIsVideo = !IMAGE_EXTS.includes(ext);
            const blob = new Blob([result.buffer], { type: this.bgIsVideo ? 'video/mp4' : 'image/jpeg' });
            this._blobUrl = URL.createObjectURL(blob);
            this.bgUrl = this._blobUrl;
          }
        } else {
          this.bgIsVideo = true;
          this.bgUrl = 'assets/videos/bg1.mp4';
        }

        if (this.bgIsVideo) {
          this.bgVideoRef.nativeElement.load();
        }

        this._cdr.detectChanges();
      });

    // this.isHome$
    //   .pipe(takeUntil(this._destroy$))
    //   .subscribe(isHome => {
    //     if (!this.bgIsVideo) return;
    //     if (isHome) {
    //       this.bgVideoRef.nativeElement.play();
    //     } else {
    //       this.bgVideoRef.nativeElement.pause();
    //     }
    //   });
  }

  ngOnDestroy(): void {
    if (this._blobUrl) URL.revokeObjectURL(this._blobUrl);
    this._destroy$.next();
    this._destroy$.complete();
  }
}
