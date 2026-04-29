import { ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { ControllerActionComponent } from '../controller-action/controller-action';

@Component({
  standalone: true,
  selector: 'app-input-dialog-steamdeck',
  imports: [CommonModule, ControllerActionComponent],
  templateUrl: './input-dialog-steamdeck.html',
})
export class InputDialogSteamDeck implements OnDestroy {
  @ViewChild('inputEl') inputRef?: ElementRef<HTMLInputElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public text = '';
  public heading = '';
  public maxLength: number | null = null;
  public focusState: 'input' | 'cancel' | 'apply' | 'none' = 'input';

  constructor(
    public dialogRef: MatDialogRef<InputDialogSteamDeck>,
    @Inject(MAT_DIALOG_DATA) data: { filter: string; heading?: string; maxLength?: number },
  ) {
    this.text = data?.filter ?? '';
    this.heading = data?.heading ?? 'Search';
    this.maxLength = data?.maxLength ?? null;

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'down':
            if (this.focusState === 'input' || this.focusState === 'none') this._goToCancel();
            break;
          case 'up':
            if (this.focusState === 'cancel' || this.focusState === 'apply') this._goToInput();
            break;
          case 'left':
            if (this.focusState === 'apply') this._goToCancel();
            break;
          case 'right':
            if (this.focusState === 'cancel') this._goToApply();
            break;
          case 'confirm':
            if (this.focusState === 'cancel') { this.cancel(); return; }
            if (this.focusState === 'apply')  { this.submit(); return; }
            break;
          case 'cancel':
            if (this.focusState === 'input') { this._goToNone(); return; }
            this.cancel();
            return;
          case 'start':
          case 'r2':
            this.submit();
            return;
        }
        this._cdr.markForCheck();
      });
  }

  private _goToInput() {
    this.focusState = 'input';
    this.inputRef?.nativeElement.focus();
    this._cdr.markForCheck();
  }

  private _goToCancel() {
    this.focusState = 'cancel';
    this.inputRef?.nativeElement.blur();
    this._cdr.markForCheck();
  }

  private _goToApply() {
    this.focusState = 'apply';
    this.inputRef?.nativeElement.blur();
    this._cdr.markForCheck();
  }

  private _goToNone() {
    this.focusState = 'none';
    this.inputRef?.nativeElement.blur();
    this._cdr.markForCheck();
  }

  onInputFocus() {
    this.focusState = 'input';
    this._cdr.markForCheck();
  }

  onInputBlur() {
    if (this.focusState === 'input') {
      this.focusState = 'none';
      this._cdr.markForCheck();
    }
  }

  onNativeInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.text = this.maxLength !== null ? input.value.slice(0, this.maxLength) : input.value;
    this._cdr.markForCheck();
  }

  onNativeKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Enter')  { event.preventDefault(); this.submit(); }
    if (event.key === 'Escape') { event.preventDefault(); this._goToNone(); }
  }

  submit() { this.dialogRef.close(this.text.trim()); }
  cancel() { this.dialogRef.close(null); }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
