import { Component, Inject, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ElectronService } from './services/electron.service';
import { combineLatest, filter, firstValueFrom, map, Observable, startWith } from 'rxjs';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { SystemService } from './services/system.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, CommonModule],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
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
    await this._electron.loadSession();
    const hasSession = await firstValueFrom(this._electron.hasSession$);
    if (hasSession) {
      console.log('📦 Sessão encontrada');
      this._router.navigateByUrl('/home');
    } else {
      console.log('🔐 Nenhuma sessão');
      this._router.navigateByUrl('/login');
    }
  }
}
