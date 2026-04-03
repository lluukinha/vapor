import { isPlatformBrowser } from "@angular/common";
import { Inject, Injectable, PLATFORM_ID } from "@angular/core";
import { BehaviorSubject, firstValueFrom, Subject } from "rxjs";

@Injectable({ providedIn: 'root' })
export class GamepadService {
  private _gamepadIndex$ = new BehaviorSubject<number | null>(null);
  private DEAD_ZONE = 0.5;
  private DELAY = 180;
  private lastFire: Partial<Record<UiAction, number>> = {};
  private _isBrowser: boolean = false;
  private _rafId: number | null = null; // ID do RAF para cancelar
  private _cachedGamepad: Gamepad | null = null;
  private _lastGamepadButtonTime = 0;
  private readonly _actions = Object.keys(GAMEPAD_MAPPING) as UiAction[];

  public buttonPressed$ = new Subject<UiAction | null>();
  public hasGamepad$ = new BehaviorSubject<boolean>(false);

  constructor(@Inject(PLATFORM_ID) platformId: Object) {
    this._isBrowser = isPlatformBrowser(platformId);

    if (!this._isBrowser) return;

    // @ts-expect-error
    const { GamepadListener } = gamepad;

    const listener = new GamepadListener({
      deadZone: 0.05,
      precision: 3,
    });

    listener.on('gamepad:connected', (event: any) => {
      console.log('Gamepad connected => ', event);
      this.hasGamepad$.next(true);
    });

    listener.on('gamepad:disconnected', (event: any) => {
      console.log('Gamepad disconnected => ', event);
      this.hasGamepad$.next(navigator.getGamepads().some(g => g !== null));
    });

    listener.on('gamepad:axis', (event: any) => {
      const { axis, value } = event.detail;
      const now = Date.now();

      for (const actionKey of Object.keys(GAMEPAD_MAPPING) as UiAction[]) {
        const cfg = GAMEPAD_MAPPING[actionKey];
        if (!('axis' in cfg) || cfg.axis.index !== axis) continue;

        const active = cfg.axis.dir > 0 ? value > this.DEAD_ZONE : value < -this.DEAD_ZONE;
        if (active) {
          if (this.canFire(actionKey, now)) this.setButtonPressed(actionKey);
        } else {
          delete this.lastFire[actionKey]; // reset so next push fires immediately
        }
      }
    });

    listener.on('gamepad:button', (event: any) => {
      const { index, button, value, pressed } = event.detail;

      if (!!pressed) {
        this._lastGamepadButtonTime = Date.now();
        const action = getUIActionFromButton(button);
        if (action !== null) {
          this.setButtonPressed(action);
        }
      }
      // console.log(index, "Button [" + button + "] " + (pressed ? 'pressed' : 'released') + ": " + value, event.detail);
    });

    listener.start();

    document.addEventListener('keydown', (event) => {
      // Suppress keyboard events that arrive shortly after a gamepad button press.
      // Steam Deck injects keyboard events (e.g. Enter for A, Escape for B) alongside
      // its gamepad button events, causing duplicate/wrong actions.
      if (Date.now() - this._lastGamepadButtonTime < 200) return;

      let buttonPressed: UiAction | null = null;
      switch (event.code) {
        case 'Space':
          buttonPressed = 'confirm';
        break;
        case 'Enter':
        case 'NumpadEnter':
          buttonPressed = 'start';
        break;
        case 'ControlLeft':
        case 'ControlRight':
          buttonPressed = 'tertiary';
        break;
        case 'AltRight':
        case 'AltLeft':
          // put some action here
        break;
        case 'ShiftLeft':
          buttonPressed = 'secondary';
        break;
        case 'ShiftRight':
          buttonPressed = 'select';
        break;
        case 'Escape':
          buttonPressed = 'cancel';
        break;
        case 'ArrowDown':
          buttonPressed = 'down';
        break;
        case 'ArrowUp':
          buttonPressed = 'up';
        break;
        case 'ArrowLeft':
          buttonPressed = 'left';
        break;
        case 'ArrowRight':
          buttonPressed = 'right';
        break;
      }

      if (buttonPressed !== null) {
        event.preventDefault();
        this.setButtonPressed(buttonPressed);
      }
    });
  }

  public async getGamepad() {
    const index = await firstValueFrom(this._gamepadIndex$);
    if (!this._isBrowser || index === null) return null;
    return navigator.getGamepads()[index];
  }

  public setButtonPressed(action: UiAction | null) {
    this.buttonPressed$.next(action);
  }

  private async updateCache() {
    const index = await firstValueFrom(this._gamepadIndex$);
    this._cachedGamepad = index !== null ? navigator.getGamepads()[index] : null;
  }

  private isTriggered(gp: Gamepad, action: UiAction, now: number): boolean {
    const cfg = GAMEPAD_MAPPING[action];

    // Direcional
    if ('dpad' in cfg && gp.buttons[cfg.dpad]?.pressed) {
      return this.canFire(action, now);
    }

    // Analógico
    if ('axis' in cfg) {
      const value = gp.axes[cfg.axis.index];
      if (cfg.axis.dir > 0 && value > this.DEAD_ZONE) {
        return this.canFire(action, now);
      }
      if (cfg.axis.dir < 0 && value < -this.DEAD_ZONE) {
        return this.canFire(action, now);
      }
    }

    // Botão normal
    if ('button' in cfg && gp.buttons[cfg.button]?.pressed) {
      return this.canFire(action, now);
    }

    return false;
  }

  private canFire(action: UiAction, now: number): boolean {
    const last = this.lastFire[action] ?? 0;
    if (now - last > this.DELAY) {
      this.lastFire[action] = now;
      return true;
    }
    return false;
  }
}

export type UiAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'confirm'
  | 'cancel'
  | 'secondary'
  | 'tertiary'
  | 'start'
  | 'select'
  | 'r2'
  | 'l2';

const getUIActionFromButton = (button: number) : UiAction | null => {
  switch (button) {
    case 12:
      return 'up';
    case 13:
      return 'down';
    case 14:
      return 'left';
    case 15:
      return 'right';
    case 0:
      return 'confirm';
    case 1:
      return 'cancel';
    case 2:
      return 'secondary';
    case 3:
      return 'tertiary';
    case 6:
      return 'l2';
    case 7:
      return 'r2';
    case 8:
      return 'select';
    case 9:
      return 'start';
    default:
      break;
  }

  return null;
}

export const GAMEPAD_MAPPING = {
  up: {
    dpad: 12,
    axis: { index: 1, dir: -1 }
  },
  down: {
    dpad: 13,
    axis: { index: 1, dir: 1 }
  },
  left: {
    dpad: 14,
    axis: { index: 0, dir: -1 }
  },
  right: {
    dpad: 15,
    axis: { index: 0, dir: 1 }
  },

  confirm: { button: 0 },   // X
  cancel: { button: 1 },    // O
  secondary: { button: 2 }, // Quadrado
  tertiary: { button: 3 },  // Triângulo

  select: { button: 8 },
  start: { button: 9 },
  l2: { button: 6 },
  r2: { button: 7 }
} as const;