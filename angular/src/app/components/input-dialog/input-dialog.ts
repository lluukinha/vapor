import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { VirtualKeyboardComponent } from '../virtual-keyboard/virtual-keyboard';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

@Component({
  standalone: true,
  selector: 'app-input-dialog',
  imports: [CommonModule, A11yModule, VirtualKeyboardComponent, TranslocoModule],
  templateUrl: './input-dialog.html',
})
export class InputDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;
  @ViewChild('vk', { read: ElementRef }) vkEl?: ElementRef<HTMLElement>;

  @ViewChild('nativeInput') nativeInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('cancelBtn') cancelBtnRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('okBtn') okBtnRef?: ElementRef<HTMLButtonElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroy$ = new Subject<void>();

  public text = '';
  public cursorPos = 0;
  public heading = '';
  public maxLength: number | null = null;
  public minLength: number | null = null;
  public isGamepad = false;

  // Empty is always allowed: submitting nothing is how a search is cleared.
  get isTooShort(): boolean {
    const length = this.text.trim().length;
    return this.minLength !== null && length > 0 && length < this.minLength;
  }

  constructor(
    public dialogRef: MatDialogRef<InputDialog>,
    @Inject(MAT_DIALOG_DATA) data: { filter: string; heading?: string; maxLength?: number; minLength?: number },
  ) {
    this.text = data?.filter ?? '';
    this.cursorPos = this.text.length;
    this.heading = data?.heading ?? this._transloco.translate('common.search');
    this.maxLength = data?.maxLength ?? null;
    this.minLength = data?.minLength ?? null;

    this._gamepad.hasGamepad$
      .pipe(takeUntil(this._destroy$))
      .subscribe(v => {
        this.isGamepad = v;
        if (v) {
          this._cdr.markForCheck();
          setTimeout(() => this._positionAboveKeyboard());
        } else {
          this.dialogRef.updatePosition({});
          this._cdr.markForCheck();
        }
      });

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this.isGamepad) return;
        switch (button) {
          case 'cancel': this.cancel(); break;
          case 'start':
          case 'r2':     this.submit(); break;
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
  }

  private _positionAboveKeyboard() {
    const kbDiv = this.vkEl?.nativeElement?.firstElementChild as HTMLElement | null;
    const height = kbDiv?.offsetHeight ?? 400;
    this.dialogRef.updatePosition({ bottom: `${height + 32}px` });
  }

  onVkKey(key: string) {
    this._pressKey(key);
  }

  private _pressKey(key: string) {
    if (key === 'backspace') {
      if (this.cursorPos > 0) {
        this.text = this.text.slice(0, this.cursorPos - 1) + this.text.slice(this.cursorPos);
        this.cursorPos--;
      }
    } else if (key === 'spacebar') {
      if (this.maxLength === null || this.text.length < this.maxLength) {
        this.text = this.text.slice(0, this.cursorPos) + ' ' + this.text.slice(this.cursorPos);
        this.cursorPos++;
      }
    } else if (key === '✓') {
      this.submit();
      return;
    } else if (key === '←') {
      if (this.cursorPos > 0) this.cursorPos--;
    } else if (key === '→') {
      if (this.cursorPos < this.text.length) this.cursorPos++;
    } else {
      if (this.maxLength === null || this.text.length < this.maxLength) {
        this.text = this.text.slice(0, this.cursorPos) + key + this.text.slice(this.cursorPos);
        this.cursorPos++;
      }
    }
    this._cdr.markForCheck();
  }

  // Gamepad mode: physical keyboard fallback
  onKeyDown(event: KeyboardEvent) {
    if (!this.isGamepad) return;
    if (event.key === 'Backspace') {
      event.stopPropagation();
      if (this.cursorPos > 0) {
        this.text = this.text.slice(0, this.cursorPos - 1) + this.text.slice(this.cursorPos);
        this.cursorPos--;
      }
    } else if (event.key === 'ArrowLeft') {
      event.stopPropagation();
      if (this.cursorPos > 0) this.cursorPos--;
    } else if (event.key === 'ArrowRight') {
      event.stopPropagation();
      if (this.cursorPos < this.text.length) this.cursorPos++;
    } else if (event.key === 'Enter') {
      event.stopPropagation();
      this.submit();
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      this.cancel();
    } else if ((event.ctrlKey || event.metaKey) && event.key === 'v') {
      event.stopPropagation();
      navigator.clipboard.readText().then(pasted => {
        const combined = this.text.slice(0, this.cursorPos) + pasted + this.text.slice(this.cursorPos);
        this.text = this.maxLength !== null ? combined.slice(0, this.maxLength) : combined;
        this.cursorPos = Math.min(this.cursorPos + pasted.length, this.text.length);
        this._cdr.markForCheck();
      });
    } else if (event.key.length === 1) {
      event.stopPropagation();
      if (this.maxLength === null || this.text.length < this.maxLength) {
        this.text = this.text.slice(0, this.cursorPos) + event.key + this.text.slice(this.cursorPos);
        this.cursorPos++;
      }
    }
    this._cdr.markForCheck();
  }

  // Native input mode
  onNativeInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.text = this.maxLength !== null ? input.value.slice(0, this.maxLength) : input.value;
    this._cdr.markForCheck();
  }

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
    if (this.isTooShort) return;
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
