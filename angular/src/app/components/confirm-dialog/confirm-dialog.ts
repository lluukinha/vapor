import { ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, AfterViewInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslocoModule } from '@jsverse/transloco';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-confirm-dialog',
  imports: [CommonModule, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './confirm-dialog.html',
})
export class ConfirmDialog implements AfterViewInit, OnDestroy {
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  // 0 = No (default/safe), 1 = Yes (destructive)
  public activeIndex = 1;

  get message(): string {
    return this._data?.message ?? 'Are you sure?';
  }

  // Informational mode: a single OK button, so any confirm/cancel just dismisses it.
  get okOnly(): boolean {
    return !!this._data?.okOnly;
  }

  // Labels are transloco keys; the message itself arrives already translated because it carries
  // interpolated values.
  get confirmLabelKey(): string {
    return this._data?.confirmLabelKey ?? (this.okOnly ? 'common.ok' : 'common.yes');
  }

  get cancelLabelKey(): string {
    return this._data?.cancelLabelKey ?? 'common.no';
  }

  /** Non-destructive dialogs skip the red confirm button. */
  get isNeutral(): boolean {
    return !!this._data?.neutral || this.okOnly;
  }

  constructor(
    public dialogRef: MatDialogRef<ConfirmDialog>,
    @Inject(MAT_DIALOG_DATA) private _data: {
      message: string;
      okOnly?: boolean;
      confirmLabelKey?: string;
      cancelLabelKey?: string;
      neutral?: boolean;
    },
  ) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'left':
          case 'right':
            if (!this.okOnly) this.activeIndex = this.activeIndex === 0 ? 1 : 0;
            break;
          case 'start':
          case 'confirm':
            this.dialogRef.close(this.activeIndex === 1);
            break;
          case 'cancel':
            this.dialogRef.close(this.okOnly);
            break;
        }
        this._cdr.markForCheck();
      });
  }

  ngAfterViewInit() {
    this.containerRef.nativeElement.focus();
  }

  onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.dialogRef.close(this.okOnly);
    } else if (event.key === 'Enter') {
      event.stopPropagation();
      this.dialogRef.close(this.activeIndex === 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.stopPropagation();
      if (!this.okOnly) {
        this.activeIndex = this.activeIndex === 0 ? 1 : 0;
        this._cdr.markForCheck();
      }
    }
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
