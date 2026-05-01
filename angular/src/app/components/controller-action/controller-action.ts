import { Component, Input, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ControllerType, GamepadService, UiAction } from '../../services/gamepad.service';

const FACE_BUTTONS = new Set<UiAction>(['confirm', 'cancel', 'secondary', 'tertiary']);

const KEYBOARD_LABELS: Record<UiAction, string> = {
  confirm:   'SPACE',
  cancel:    'ESC',
  secondary: 'L.SHIFT',
  tertiary:  'CTRL',
  start:     'ENTER',
  select:    'R.SHIFT',
  left:      '',
  right:     '',
  up:        '',
  down:      '',
  l1:        '[',
  r1:        ']',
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
  left:      '',
  right:     '',
  up:        '',
  down:      '',
  l1:        'LB',
  r1:        'RB',
  l2:        'LT',
  r2:        'RT',
};

const PLAYSTATION_LABELS: Record<UiAction, string> = {
  confirm:   'X',
  cancel:    'O',
  secondary: 'square',
  tertiary:  'triangle',
  start:     'options',
  select:    'share',
  left:      '',
  right:     '',
  up:        '',
  down:      '',
  l1:        'L1',
  r1:        'R1',
  l2:        'L2',
  r2:        'R2',
};

const STEAM_LABELS: Record<UiAction, string> = {
  confirm:   'A',
  cancel:    'B',
  secondary: 'X',
  tertiary:  'Y',
  start:     'MENU',
  select:    'VIEW',
  left:      '',
  right:     '',
  up:        '',
  down:      '',
  l1:        'L1',
  r1:        'R1',
  l2:        'L2',
  r2:        'R2',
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
  protected readonly controllerType$ = this._gamepad.controllerType$;

  protected isFaceButton(): boolean {
    return FACE_BUTTONS.has(this.action);
  }

  protected getKeyboardLabel(): string {
    return KEYBOARD_LABELS[this.action];
  }

  protected getLabel(type: ControllerType): string {
    switch (type) {
      case ControllerType.PlayStation: return PLAYSTATION_LABELS[this.action];
      case ControllerType.Steam:       return STEAM_LABELS[this.action];
      default:                         return XBOX_LABELS[this.action];
    }
  }

  fakePress() {
    this._gamepad.setButtonPressed(this.action);
  }
}
