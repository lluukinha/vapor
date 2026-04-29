import { Component, Input, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ControllerType, GamepadService, UiAction } from '../../services/gamepad.service';
import { of } from 'rxjs';

const FACE_BUTTONS = new Set<UiAction>(['confirm', 'cancel', 'secondary', 'tertiary']);

const KEYBOARD_LABELS: Record<UiAction, string> = {
  confirm:   'ENTER',
  cancel:    'ESC',
  secondary: 'L.SHIFT',
  tertiary:  'CTRL',
  start:     'SPACE',
  select:    'R.Shift',
  left:      '',
  right:     '',
  up:        '',
  down:      '',
  l2:        'Q',
  r2:        'E',
};

const XBOX_LABELS: Record<UiAction, string> = {
  confirm:   'A',
  cancel:    'B',
  secondary: 'X',
  tertiary:  'Y',
  start:     'MENU',
  select:    'VIEW',
  left:      'LB',
  right:     'RB',
  up:        '',
  down:      '',
  l2:        'LT',
  r2:        'RT',
};

@Component({
  standalone: true,
  selector: 'app-controller-action',
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './controller-action.html',
})
export class ControllerActionComponent {
  @Input({ required: true }) action!: UiAction;

  private readonly _gamepad = inject(GamepadService);

  protected readonly ControllerType = ControllerType;
  // protected readonly controllerType$ = inject(GamepadService).controllerType$;
  protected readonly controllerType$ = of(ControllerType.Keyboard);

  protected isFaceButton(): boolean {
    return FACE_BUTTONS.has(this.action);
  }

  protected getKeyboardLabel(): string {
    return KEYBOARD_LABELS[this.action];
  }

  protected getXboxLabel(): string {
    return XBOX_LABELS[this.action];
  }

  fakePress() {
    this._gamepad.setButtonPressed(this.action);
  }
}
