import { ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

@Component({
  standalone: true,
  selector: 'app-input-dialog',
  imports: [A11yModule, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './input-dialog.html',
})
export class InputDialog implements OnDestroy {
  @ViewChild('nativeInput') nativeInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('cancelBtn') cancelBtnRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('okBtn') okBtnRef?: ElementRef<HTMLButtonElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _document = inject(DOCUMENT);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroy$ = new Subject<void>();

  public text = '';
  public heading = '';
  public maxLength: number | null = null;
  public minLength: number | null = null;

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
    this.heading = data?.heading ?? this._transloco.translate('common.search');
    this.maxLength = data?.maxLength ?? null;
    this.minLength = data?.minLength ?? null;

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        const focused = this._document.activeElement;
        const cancel = this.cancelBtnRef?.nativeElement;
        const ok = this.okBtnRef?.nativeElement;
        switch (button) {
          case 'cancel': this.cancel(); break;
          case 'start':
          case 'r2':     this.submit(); break;
          case 'up': this.nativeInputRef?.nativeElement.focus(); break;
          case 'down':
            if (focused === this.nativeInputRef?.nativeElement) cancel?.focus();
            break;
          case 'left':
            if (focused === ok) cancel?.focus();
            break;
          case 'right':
            if (focused === cancel) ok?.focus();
            break;
          case 'confirm':
            if (focused === cancel) this.cancel();
            else if (focused === ok) this.submit();
            else this.nativeInputRef?.nativeElement.focus();
            break;
        }
      });
  }

  onNativeInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.text = this.maxLength !== null ? input.value.slice(0, this.maxLength) : input.value;
    this._cdr.markForCheck();
  }

  onNativeKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.isComposing) return;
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
    if (event.isComposing) return;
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
