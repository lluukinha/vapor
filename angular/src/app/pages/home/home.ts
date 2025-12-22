import { ChangeDetectorRef, Component, inject, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { MediaTypeEnum } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { BehaviorSubject, distinctUntilChanged, Subject, takeUntil } from 'rxjs';
import { ElectronService } from '../../services/electron.service';
import { SystemService } from '../../services/system.service';

@Component({
  standalone: true,
  selector: 'app-home',
  imports: [CommonModule],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class HomeComponent implements OnDestroy {

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _electron = inject(ElectronService);
  private _system = inject(SystemService);

  private _destroy$ = new Subject<void>();
  public isShowingLogo$ = this._system.isShowingLogo$;
  public isShowingButtons$ = this._system.isShowingButtons$;
  public selectedSectionIndex = 0;

  protected sections = [
    {
      name: "Live channels",
      id: MediaTypeEnum.LIVE,
      method: () => { this.goLiveChannels() }
    },
    {
      name: "Movies",
      id: MediaTypeEnum.VOD,
      method: () => { this.goVod() }
    },
    {
      name: "Series",
      id: MediaTypeEnum.SERIES,
      method: () => { this.goSeries() }
    },
    {
      name: "Remove playlist",
      id: 'logout',
      method: () => { this.logout() }
    },
    {
      name: "Exit",
      id: 'exit',
      method: () => { this.quit() }
    },
  ];

  constructor() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'up':
            if (this.selectedSectionIndex > 0) {
              this.selectedSectionIndex -= 1;
              this._cdr.markForCheck();
            }

            break;
          case 'down':
            if (this.selectedSectionIndex < (this.sections.length - 1)) {
              this.selectedSectionIndex += 1;
              this._cdr.markForCheck();
            }
            break;
          case 'secondary':
            this._system.triggerLoaded();
          break;
          case 'confirm':
            return this.sections[this.selectedSectionIndex].method();
        }
      });
  }

  onClickSection(section: any, event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();

  // 🔒 bloqueia o confirm que vem do keydown
  console.log(event);

  section.method();
}

  goLiveChannels() {
    this._router.navigateByUrl('/channels');
  }

  goVod() {
    this._router.navigateByUrl('/vod');
  }

  goSeries() {
    this._router.navigateByUrl('/series');
  }

  logout() {
    this._electron.logout();
  }

  quit() {
    this._electron.quit();
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
