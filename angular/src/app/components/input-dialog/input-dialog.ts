import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-input-dialog',
  imports: [CommonModule, A11yModule],
  templateUrl: './input-dialog.html',
})
export class InputDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  @ViewChild('nativeInput') nativeInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('cancelBtn') cancelBtnRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('okBtn') okBtnRef?: ElementRef<HTMLButtonElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public text = '';
  public heading = '';
  public maxLength: number | null = null;
  public caps = false;
  public activeRow = 0;
  public activeCol = 0;
  public isGamepad = false;
  public hasGamepad = false;
  public readonly isLinux = window.electronAPI.platform === 'linux';
  private _prevNativeValue = '';

  public readonly rows = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '\\'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ':', '/' ],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '?', '⌫'],
    ['⇧', '⎵', '✓'],
  ];

  constructor(
    public dialogRef: MatDialogRef<InputDialog>,
    @Inject(MAT_DIALOG_DATA) data: { filter: string; heading?: string; maxLength?: number },
  ) {
    this.text = data?.filter ?? '';
    this.heading = data?.heading ?? 'Search';
    this.maxLength = data?.maxLength ?? null;
    this._prevNativeValue = this.text;

    this._gamepad.hasGamepad$
      .pipe(takeUntil(this._destroy$))
      .subscribe(v => {
        this.hasGamepad = v;
        this.isGamepad = v && !this.isLinux;
        this._cdr.markForCheck();
      });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        // Steam Deck: native input mode but still handle cancel/confirm via gamepad
        if (this.isLinux && this.hasGamepad) {
          switch (button) {
            case 'cancel': this.cancel(); break;
            case 'start':
            case 'r2':     this.submit(); break;
          }
          this._cdr.markForCheck();
          return;
        }

        if (!this.isGamepad) return;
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
          case 'l2':        this.caps = !this.caps; break;
          case 'cancel':    this.cancel(); break;
          case 'start':
          case 'r2':        this.submit(); break;
        }
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    if (this.isGamepad) {
      this.dialogRef.afterOpened()
        .pipe(takeUntil(this._destroy$))
        .subscribe(() => this.containerRef.nativeElement.focus());
    }
    // Non-gamepad: cdkFocusInitial on the native input handles focus automatically
  }

  private _moveRow(delta: number) {
    this.activeRow = (this.activeRow + delta + this.rows.length) % this.rows.length;
    this.activeCol = Math.min(this.activeCol, this.rows[this.activeRow].length - 1);
  }

  pressKey(key: string) {
    if (key === '⌫') {
      this.text = this.text.slice(0, -1);
    } else if (key === '⎵') {
      if (this.maxLength === null || this.text.length < this.maxLength) this.text += ' ';
    } else if (key === '✓') {
      this.submit();
      return;
    } else if (key === '⇧') {
      this.caps = !this.caps;
    } else {
      const char = this.caps ? key.toUpperCase() : key;
      if (this.maxLength === null || this.text.length < this.maxLength) this.text += char;
    }
    this._cdr.markForCheck();
  }

  // Gamepad mode: container keydown handler (keyboard fallback when no physical gamepad)
  onKeyDown(event: KeyboardEvent) {
    if (!this.isGamepad) return;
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
      navigator.clipboard.readText().then(pasted => {
        const combined = this.text + pasted;
        this.text = this.maxLength !== null ? combined.slice(0, this.maxLength) : combined;
        this._cdr.markForCheck();
      });
    } else if (event.key.length === 1) {
      event.stopPropagation();
      if (this.maxLength === null || this.text.length < this.maxLength) this.text += event.key;
    }
    this._cdr.markForCheck();
  }

  // Native input mode: sync value on every input event (handles typing, backspace, arrows, paste natively)
  onNativeInput(event: Event) {
    const input = event.target as HTMLInputElement;
    const raw = input.value;

    if (this.isLinux) {
      const added = raw.slice(this._prevNativeValue.length);
      // Detect doubled sequence (e.g. "aa", "abab") caused by Steam Deck keyboard firing twice
      if (added.length > 1 && added.length % 2 === 0 && added.slice(0, added.length / 2) === added.slice(added.length / 2)) {
        const corrected = this._prevNativeValue + added.slice(0, added.length / 2);
        input.value = corrected;
        this._prevNativeValue = corrected;
        this.text = this.maxLength !== null ? corrected.slice(0, this.maxLength) : corrected;
        this._cdr.markForCheck();
        return;
      }
      if (raw === this._prevNativeValue) return; // same-value duplicate event, ignore
      this._prevNativeValue = raw;
    }

    this.text = this.maxLength !== null ? raw.slice(0, this.maxLength) : raw;
    this._cdr.markForCheck();
  }

  // Native input mode: only intercept Enter / Escape / ArrowDown
  onNativeKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      this.submit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.cancelBtnRef?.nativeElement.focus();
    }
  }

  // Button row navigation
  onButtonKeyDown(event: KeyboardEvent, btn: 'cancel' | 'ok') {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.nativeInputRef?.nativeElement.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (btn === 'cancel') this.okBtnRef?.nativeElement.focus();
      else this.cancelBtnRef?.nativeElement.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (btn === 'cancel') this.cancel(); else this.submit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    }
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
