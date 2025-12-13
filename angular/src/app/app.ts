import { Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ElectronService } from './services/electron.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('angular');
  private readonly _electron = inject(ElectronService);
  private readonly _router = inject(Router);

  async ngOnInit() {
    const session = await this._electron.loadSession();

    if (session) {
      console.log('📦 Sessão encontrada');
      this._router.navigateByUrl('/channels');
    } else {
      console.log('🔐 Nenhuma sessão');
      this._router.navigateByUrl('/login');
    }
  }
}
