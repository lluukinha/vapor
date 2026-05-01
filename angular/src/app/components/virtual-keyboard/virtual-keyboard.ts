import { ChangeDetectorRef, Component, EventEmitter, inject, Input, OnChanges, OnDestroy, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subject, takeUntil } from 'rxjs';
import { GamepadService } from '../../services/gamepad.service';
import { ControllerActionComponent } from '../controller-action/controller-action';

@Component({
  standalone: true,
  selector: 'app-virtual-keyboard',
  imports: [CommonModule, ControllerActionComponent],
  templateUrl: './virtual-keyboard.html',
  styleUrls: ['./virtual-keyboard.scss']
})
export class VirtualKeyboardComponent implements OnInit, OnChanges, OnDestroy {
  @Input() visible = false;
  @Output() keyPressed = new EventEmitter<string>();

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);
  private readonly _destroy$ = new Subject<void>();

  public caps = false;
  public activeRow = 0;
  public activeCol = 0;

  public readonly rows = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', 'backspace'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '\\', '/'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ':', '✓' ],
    ['caps', 'z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '?', 'caps'],
    ['spacebar', '←', '→', 'close'],
  ];

  ngOnChanges() {
    if (!this.visible) { this.caps = false; this.activeRow = 0; this.activeCol = 0; }
  }

  ngOnInit() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(button => {
        if (!this.visible) return;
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
          case 'secondary': this._emit('backspace'); break;
          case 'tertiary':  this._emit('spacebar'); break;
          case 'confirm':   this._emit(this.rows[this.activeRow][this.activeCol]); break;
          case 'l2':        this.caps = !this.caps; break;
          case 'l1':        this._emit('←'); break;
          case 'r1':        this._emit('→'); break;
        }
        this._cdr.markForCheck();
      });
  }

  private _moveRow(delta: number) {
    this.activeRow = (this.activeRow + delta + this.rows.length) % this.rows.length;
    this.activeCol = Math.min(this.activeCol, this.rows[this.activeRow].length - 1);
  }

  pressKey(key: string) {
    this._emit(key);
    this._cdr.markForCheck();
  }

  private _emit(key: string) {
    switch (key) {
      case 'caps': this.caps = !this.caps; this._cdr.markForCheck(); return;
      default: {
        const out = (key === 'backspace' || key === 'spacebar' || key === '✓' || key === '←' || key === '→')
          ? key
          : (this.caps ? key.toUpperCase() : key);
        this.keyPressed.emit(out);
      }
    }
  }

  ngOnDestroy() {
    this._destroy$.next();
    this._destroy$.complete();
  }
}
