import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { TranslocoModule } from '@jsverse/transloco';
import { GamepadService } from '../../services/gamepad.service';
import { EpgEntry, IChannel } from '../../models/channel.model';

interface IEpgDayDialogData {
  channel: IChannel;
  playlistId: number;
}

@Component({
  standalone: true,
  selector: 'app-epg-day-dialog',
  imports: [CommonModule, TranslocoModule],
  templateUrl: './epg-day-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgDayDialog implements OnInit, OnDestroy {
  private readonly _data = inject<IEpgDayDialogData>(MAT_DIALOG_DATA);
  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  @ViewChildren('programItem') programItems!: QueryList<ElementRef<HTMLElement>>;

  public programs: EpgEntry[] = [];
  public isLoading = true;
  public activeIndex = 0;
  public readonly now = Date.now();

  get channel(): IChannel { return this._data.channel; }

  get currentIndex(): number {
    return this.programs.findIndex(p => p.start <= this.now && this.now < p.stop);
  }

  get today(): string {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long', day: 'numeric', month: 'long'
    }).format(new Date());
  }

  formatTime(ms: number): string {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(ms));
  }

  isPast(entry: EpgEntry): boolean { return entry.stop <= this.now; }
  isCurrent(entry: EpgEntry): boolean { return entry.start <= this.now && this.now < entry.stop; }

  constructor(public dialogRef: MatDialogRef<EpgDayDialog>) {
    // Subscribe in constructor like all other dialogs — never missed due to async
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (button === null) return;
        switch (button) {
          case 'down':
            if (this.activeIndex < this.programs.length - 1) {
              this.activeIndex++;
              this._scrollToActive();
            }
            break;
          case 'up':
            if (this.activeIndex > 0) {
              this.activeIndex--;
              this._scrollToActive();
            }
            break;
          case 'cancel':
            this.dialogRef.close();
            break;
        }
        this._cdr.markForCheck();
      });
  }

  async ngOnInit(): Promise<void> {
    const key = this.channel.tvgId || this.channel.tvgName;
    if (key) {
      const result = await window.electronAPI.getEpgDay(this._data.playlistId, key);
      this.programs = result ?? [];
    }
    this.isLoading = false;

    const idx = this.currentIndex;
    this.activeIndex = idx >= 0 ? idx : 0;
    this._cdr.markForCheck();

    setTimeout(() => this._scrollToActive('auto'), 50);
  }

  private _scrollToActive(behavior: ScrollBehavior = 'smooth'): void {
    this.programItems?.get(this.activeIndex)
      ?.nativeElement.scrollIntoView({ block: 'nearest', behavior });
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
