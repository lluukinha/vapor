import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-input-dialog',
  imports: [CommonModule],
  templateUrl: './input-dialog.html',
})
export class InputDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public text = '';
  public heading = '';
  public activeRow = 0;
  public activeCol = 0;

  public readonly rows = [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm', '⌫'],
    ['⎵', '✓'],
  ];

  constructor(
    public dialogRef: MatDialogRef<InputDialog>,
    @Inject(MAT_DIALOG_DATA) data: { filter: string; heading?: string },
  ) {
    this.text = data?.filter ?? '';
    this.heading = data?.heading ?? 'Search';

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'up':    this._moveRow(-1); break;
          case 'down':  this._moveRow(1); break;
          case 'left': {
            const len = this.rows[this.activeRow].length;
            this.activeCol = (this.activeCol - 1 + len) % len;
            break;
          }
          case 'right': {
            const len = this.rows[this.activeRow].length;
            this.activeCol = (this.activeCol + 1) % len;
            break;
          }
          case 'secondary': this.pressKey('⌫'); break;
          case 'tertiary':  this.pressKey('⎵'); break;
          case 'confirm':   this.pressKey(this.rows[this.activeRow][this.activeCol]); break;
          case 'cancel':    this.cancel(); break;
          case 'start':     this.submit(); break;
        }
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  private _moveRow(delta: number) {
    this.activeRow = (this.activeRow + delta + this.rows.length) % this.rows.length;
    this.activeCol = Math.min(this.activeCol, this.rows[this.activeRow].length - 1);
  }

  pressKey(key: string) {
    if (key === '⌫') {
      this.text = this.text.slice(0, -1);
    } else if (key === '⎵') {
      this.text += ' ';
    } else if (key === '✓') {
      this.submit();
      return;
    } else {
      this.text += key;
    }
    this._cdr.markForCheck();
  }

  onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Backspace') {
      event.stopPropagation();
      this.text = this.text.slice(0, -1);
    } else if (event.key === 'Enter') {
      event.stopPropagation();
      this.submit();
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      this.cancel();
    } else if ((event.ctrlKey || event.metaKey) && event.key === 'v') {
      event.stopPropagation();
      navigator.clipboard.readText().then(text => {
        this.text += text;
        this._cdr.markForCheck();
      });
    } else if (event.key.length === 1) {
      event.stopPropagation(); // prevents Space → gamepad 'confirm'
      this.text += event.key;
    }
    this._cdr.markForCheck();
  }

  submit() {
    this.dialogRef.close(this.text.trim());
  }

  cancel() {
    this.dialogRef.close(null);
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
