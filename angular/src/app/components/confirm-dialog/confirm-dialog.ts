import { ChangeDetectorRef, Component, ElementRef, inject, Inject, OnDestroy, AfterViewInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-confirm-dialog',
  imports: [CommonModule],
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

  constructor(
    public dialogRef: MatDialogRef<ConfirmDialog>,
    @Inject(MAT_DIALOG_DATA) private _data: { message: string },
  ) {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        switch (button) {
          case 'left':
          case 'right':
            this.activeIndex = this.activeIndex === 0 ? 1 : 0;
            break;
          case 'confirm':
            this.dialogRef.close(this.activeIndex === 1);
            break;
          case 'cancel':
            this.dialogRef.close(false);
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
      this.dialogRef.close(false);
    } else if (event.key === 'Enter') {
      event.stopPropagation();
      this.dialogRef.close(this.activeIndex === 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.stopPropagation();
      this.activeIndex = this.activeIndex === 0 ? 1 : 0;
      this._cdr.markForCheck();
    }
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
