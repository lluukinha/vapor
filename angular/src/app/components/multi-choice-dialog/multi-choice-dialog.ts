import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, inject, ChangeDetectionStrategy } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { Subject, takeUntil } from "rxjs";
import { GamepadService } from "../../services/gamepad.service";

interface IMultiChoiceDialogData {
  options: {
    name: string;
    disabled?: boolean;
    callback: () => {}
  }[]
}

@Component({
  standalone: true,
  selector: 'app-multi-choice-dialog',
  imports: [CommonModule],
  templateUrl: './multi-choice-dialog.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './multi-choice-dialog.scss',
})
export class MultiChoiceDialog {
  private readonly _data = inject<IMultiChoiceDialogData>(MAT_DIALOG_DATA);
  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public activeChoiceIndex = 0;

  get options() {
    return this._data.options;
  }

  get categoryName() {
    return (this._data as any).categoryName as string | undefined;
  }

  get channel() {
    return (this._data as any).channel;
  }

  constructor(public dialogRef: MatDialogRef<MultiChoiceDialog>) {
    const lastIndex = this._data.options.length - 1;

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (button === null) return;

        switch (button) {
          case 'down': {
            let next = this.activeChoiceIndex === lastIndex ? 0 : this.activeChoiceIndex + 1;
            while (this._data.options[next]?.disabled && next !== this.activeChoiceIndex) {
              next = next === lastIndex ? 0 : next + 1;
            }
            this.activeChoiceIndex = next;
            break;
          }
          case 'up': {
            let prev = this.activeChoiceIndex === 0 ? lastIndex : this.activeChoiceIndex - 1;
            while (this._data.options[prev]?.disabled && prev !== this.activeChoiceIndex) {
              prev = prev === 0 ? lastIndex : prev - 1;
            }
            this.activeChoiceIndex = prev;
            break;
          }
          case 'start':
          case 'confirm':
            if (!this._data.options[this.activeChoiceIndex]?.disabled) {
              this.closeDialog(this.activeChoiceIndex);
            }
            break;
          case 'cancel':
            this.closeDialog();
            break;
        }

        this._cdr.markForCheck();
      });
  }

  closeDialog(index: number | null = null) {
    this.dialogRef.close(index);
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}