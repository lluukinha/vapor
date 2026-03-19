import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, AfterViewInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';

@Component({
  standalone: true,
  selector: 'app-pin-dialog',
  imports: [CommonModule],
  templateUrl: './pin-dialog.html',
})
export class PinDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  private readonly _system = inject(SystemService);
  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public pin = '';
  public error = false;
  public readonly dots = [0, 1, 2, 3];

  constructor(public dialogRef: MatDialogRef<PinDialog>) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (button === 'cancel') this.cancel();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  onKeyDown(event: KeyboardEvent) {
    if (/^\d$/.test(event.key) && this.pin.length < 4) {
      this.pin += event.key;
      this.error = false;
      if (this.pin.length === 4) this.verify();
    } else if (event.key === 'Backspace') {
      this.pin = this.pin.slice(0, -1);
      this.error = false;
    } else if (event.key === 'Escape') {
      this.cancel();
    }
    this._cdr.markForCheck();
  }

  async verify() {
    const settings = await firstValueFrom(this._system.settings$);
    if (this.pin === settings?.pin) {
      this.dialogRef.close(true);
    } else {
      this.pin = '';
      this.error = true;
      this._cdr.markForCheck();
      setTimeout(() => this.containerRef.nativeElement.focus(), 0);
    }
  }

  cancel() {
    this.dialogRef.close(null);
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
