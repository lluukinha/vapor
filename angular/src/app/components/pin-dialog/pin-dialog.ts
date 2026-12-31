import { ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, AfterViewInit, Optional, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { TranslocoModule } from '@jsverse/transloco';

@Component({
  standalone: true,
  selector: 'app-pin-dialog',
  imports: [CommonModule, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.Eager,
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

  get isEnterMode() { return this._data?.mode === 'enter'; }

  // 3×4 grid: rows 0-2 are digits 1-9, row 3 is [⌫, 0, ✓]
  public readonly keypad = ['1','2','3','4','5','6','7','8','9','⌫','0','✓'];
  public activeKeyIndex = 0;
  private _typing = false;

  constructor(
    public dialogRef: MatDialogRef<PinDialog>,
    @Optional() @Inject(MAT_DIALOG_DATA) private _data: { mode?: 'verify' | 'enter' } | null,
  ) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        this._typing = false;
        switch (button) {
          case 'up':        this._moveKey(0, -1); break;
          case 'down':      this._moveKey(0,  1); break;
          case 'left':      this._moveKey(-1, 0); break;
          case 'right':     this._moveKey( 1, 0); break;
          case 'confirm':   this.pressKey(this.keypad[this.activeKeyIndex]); break;
          case 'start':     this.pressKey('✓'); break;
          case 'secondary': this.pressKey('⌫'); break;
          case 'cancel':    this.cancel(); break;
        }
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  private _moveKey(dcol: number, drow: number) {
    const row = Math.floor(this.activeKeyIndex / 3);
    const col = this.activeKeyIndex % 3;
    if (drow !== 0) {
      this.activeKeyIndex = ((row + drow + 4) % 4) * 3 + col;
    } else {
      this.activeKeyIndex = row * 3 + (col + dcol + 3) % 3;
    }
  }

  pressKey(key: string) {
    if (key === '⌫') {
      this.pin = this.pin.slice(0, -1);
      this.error = false;
    } else if (key === '✓') {
      if (this.pin.length === 4) {
        this.isEnterMode ? this.dialogRef.close(this.pin) : this.verify();
      }
    } else {
      if (this.pin.length < 4) {
        this.pin += key;
        this.error = false;
        if (this.pin.length === 4) {
          this.isEnterMode ? this.dialogRef.close(this.pin) : this.verify();
        }
      }
    }
    this._cdr.markForCheck();
  }

  onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if (/^\d$/.test(event.key)) {
      this._typing = true;
      this.pressKey(event.key);
    } else if (event.key === 'Backspace') {
      this._typing = true;
      this.pressKey('⌫');
    } else if (event.key === 'Enter') {
      // Unless digits were typed, Enter may be a controller's A button: let
      // GamepadService map it, so it can press the highlighted key.
      if (!this._typing) return;
      this.pressKey('✓');
    } else if (event.key === 'Escape') {
      this.cancel();
    } else return;
    // Numeric keys remain available to physical keyboards. Handled keys must
    // not also click the focused keypad button or reach global navigation.
    event.preventDefault();
    event.stopPropagation();
  }

  async verify() {
    if (this.pin.length !== 4) return;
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
