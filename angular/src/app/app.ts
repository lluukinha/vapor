import { Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ElectronService } from './services/electron.service';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { GamepadService } from './services/gamepad.service';
import { subscribe } from 'diagnostics_channel';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('Vapor IPTV');
  private readonly _electron = inject(ElectronService);
  private readonly _router = inject(Router);

  async ngOnInit() {
    await this._electron.loadSession();
    const hasSession = await firstValueFrom(this._electron.hasSession$);
    if (hasSession) {
      console.log('📦 Sessão encontrada');
      // this._router.navigateByUrl('/login');
      this._router.navigateByUrl('/home');
    } else {
      console.log('🔐 Nenhuma sessão');
      this._router.navigateByUrl('/login');
    }
  }
}
