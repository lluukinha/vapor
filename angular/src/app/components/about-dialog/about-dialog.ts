import { ChangeDetectionStrategy, Component, inject, OnDestroy, signal } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslocoModule } from '@jsverse/transloco';
import { GamepadService } from '../../services/gamepad.service';
import { ControllerActionComponent } from '../controller-action/controller-action';

@Component({
  selector: 'app-about-dialog',
  standalone: true,
  imports: [TranslocoModule, ControllerActionComponent],
  templateUrl: './about-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AboutDialog implements OnDestroy {
  readonly dialog = inject(MatDialogRef<AboutDialog>);
  readonly sites = [
    { host: 'www.my-tv.app', label: 'settings.appUpdates', qr: 'my-tv-qr.png' },
    { host: 'www.lucasd.com.br', label: 'settings.moreSoftware', qr: 'lucasd-qr.png' },
  ];
  readonly active = signal(0);

  private readonly input = inject(GamepadService).buttonPressed$.subscribe(action => {
    switch (action) {
      case 'left': case 'up': this.active.set(0); break;
      case 'right': case 'down': this.active.set(1); break;
      case 'confirm': case 'start': this.open(this.active()); break;
      case 'cancel': this.dialog.close(); break;
    }
  });

  open(index: number) {
    this.active.set(index);
    return window.electronAPI.openExternal('https://' + this.sites[index].host);
  }

  ngOnDestroy() {
    this.input.unsubscribe();
  }
}
