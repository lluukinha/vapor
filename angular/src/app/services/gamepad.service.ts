import { isPlatformBrowser } from "@angular/common";
import { Inject, Injectable, PLATFORM_ID } from "@angular/core";
import { BehaviorSubject, firstValueFrom, Subject } from "rxjs";

@Injectable({ providedIn: 'root' })
export class GamepadService {
  private _gamepadIndex$ = new BehaviorSubject<number | null>(null);
  private DEAD_ZONE = 0.5;
  private DELAY = 180;
  private readonly DEBOUNCE = 150;
  private lastFire: Partial<Record<UiAction, number>> = {};
  private _lastActionTime: Partial<Record<UiAction, number>> = {};
  private _isBrowser: boolean = false;
  private _rafId: number | null = null;
  private _lastGamepadButtonTime = 0;
  private _prevButtons = new Map<number, boolean[]>();
  private readonly _actions = Object.keys(GAMEPAD_MAPPING) as UiAction[];

  public buttonPressed$ = new Subject<UiAction | null>();
  public hasGamepad$ = new BehaviorSubject<boolean>(false);
  public controllerType$ = new BehaviorSubject<ControllerType>(ControllerType.Keyboard);

  constructor(@Inject(PLATFORM_ID) platformId: Object) {
    this._isBrowser = isPlatformBrowser(platformId);

    if (!this._isBrowser) return;

    window.addEventListener('gamepadconnected', (event: GamepadEvent) => {
      console.log('Gamepad connected => ', event.gamepad);
      this._gamepadIndex$.next(event.gamepad.index);
      this.hasGamepad$.next(true);
      this.controllerType$.next(detectControllerType(event.gamepad));
      this._startPolling();
    });

    window.addEventListener('gamepaddisconnected', (event: GamepadEvent) => {
      console.log('Gamepad disconnected => ', event.gamepad);
      this._prevButtons.delete(event.gamepad.index);
      const stillConnected = navigator.getGamepads().find(g => g !== null && g.index !== event.gamepad.index) ?? null;
      this.hasGamepad$.next(!!stillConnected);
      if (!stillConnected) {
        this._gamepadIndex$.next(null);
        this.controllerType$.next(ControllerType.Keyboard);
        this._stopPolling();
      } else {
        if (this._gamepadIndex$.getValue() === event.gamepad.index) {
          this._gamepadIndex$.next(stillConnected.index);
          this.controllerType$.next(detectControllerType(stillConnected));
        }
      }
    });

    // A gamepad may already be connected before the page loaded
    const existing = navigator.getGamepads().find(g => g !== null);
    if (existing) {
      this._gamepadIndex$.next(existing.index);
      this.hasGamepad$.next(true);
      this.controllerType$.next(detectControllerType(existing));
      this._startPolling();
    }

    document.addEventListener('keydown', (event) => {
      // Suppress keyboard events that arrive shortly after a gamepad button press.
      // Steam Deck injects keyboard events alongside its gamepad button events.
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
          buttonPressed = 'select';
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
        case '[':
          buttonPressed = 'l1';
        break;
        case ']':
          buttonPressed = 'r1';
        break;
      }

      if (buttonPressed !== null) {
        event.preventDefault();
        this.setButtonPressed(buttonPressed);
      }
    });
  }

  private _startPolling() {
    if (this._rafId !== null) return;
    const poll = () => {
      this._pollGamepad();
      this._rafId = requestAnimationFrame(poll);
    };
    this._rafId = requestAnimationFrame(poll);
  }

  private _stopPolling() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._prevButtons.clear();
  }

  private _pollGamepad() {
    const gamepads = navigator.getGamepads().filter((g): g is Gamepad => g !== null);
    if (gamepads.length === 0) return;

    const now = Date.now();
    const activeIndex = this._gamepadIndex$.getValue();

    // Buttons: check all gamepads — whoever pressed last becomes active
    for (const gp of gamepads) {
      const prev = this._prevButtons.get(gp.index) ?? [];
      gp.buttons.forEach((btn, i) => {
        const wasPressed = prev[i] ?? false;
        if (btn.pressed && !wasPressed) {
          this._lastGamepadButtonTime = now;
          if (gp.index !== activeIndex) {
            this._gamepadIndex$.next(gp.index);
            this.controllerType$.next(detectControllerType(gp));
          }
          const action = getUIActionFromButton(i);
          if (action !== null) this.setButtonPressed(action);
        }
        prev[i] = btn.pressed;
      });
      this._prevButtons.set(gp.index, prev);
    }

    // Axes: only the active gamepad
    const activeGp = navigator.getGamepads()[this._gamepadIndex$.getValue() ?? -1];
    if (!activeGp) return;

    for (const actionKey of this._actions) {
      const cfg = GAMEPAD_MAPPING[actionKey];
      if (!cfg.axes) continue;

      const active = cfg.axes.some(({ index, dir }) => {
        const value = activeGp.axes[index] ?? 0;
        return dir > 0 ? value > this.DEAD_ZONE : value < -this.DEAD_ZONE;
      });

      if (active) {
        if (this.canFire(actionKey, now)) {
          this._lastGamepadButtonTime = now;
          this.setButtonPressed(actionKey);
        }
      } else {
        delete this.lastFire[actionKey];
      }
    }
  }

  public async getGamepad() {
    const index = await firstValueFrom(this._gamepadIndex$);
    if (!this._isBrowser || index === null) return null;
    return navigator.getGamepads()[index];
  }

  public setButtonPressed(action: UiAction | null) {
    if (action !== null) {
      const now = Date.now();
      if (now - (this._lastActionTime[action] ?? 0) < this.DEBOUNCE) return;
      this._lastActionTime[action] = now;
    }
    this.buttonPressed$.next(action);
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
  | 'l2'
  | 'r1'
  | 'l1';

const getUIActionFromButton = (button: number): UiAction | null => {
  switch (button) {
    case 12: return 'up';
    case 13: return 'down';
    case 14: return 'left';
    case 15: return 'right';
    case 0:  return 'confirm';
    case 1:  return 'cancel';
    case 2:  return 'secondary';
    case 3:  return 'tertiary';
    case 4:  return 'l1';
    case 5:  return 'r1';
    case 6:  return 'l2';
    case 7:  return 'r2';
    case 8:  return 'select';
    case 9:  return 'start';
    default: return null;
  }
}

export enum ControllerType {
  Keyboard    = 'keyboard',
  PlayStation = 'playstation',
  Xbox        = 'xbox',
  Steam       = 'steam',
  Generic     = 'generic',
}

function detectControllerType(gamepad: Gamepad): ControllerType {
  const id = gamepad.id.toLowerCase();
  if (id.includes('054c') || id.includes('dualshock') || id.includes('dualsense') || id.includes('playstation'))
    return ControllerType.PlayStation;
  if (id.includes('045e') || id.includes('xbox') || id.includes('xinput'))
    return ControllerType.Xbox;
  if (id.includes('valve') || id.includes('steam'))
    return ControllerType.Steam;
  return ControllerType.Generic;
}

type AxisEntry = { index: number; dir: number };
type GamepadEntry = { button?: number; dpad?: number; axes?: AxisEntry[] };

export const GAMEPAD_MAPPING: Record<UiAction, GamepadEntry> = {
  up:    { dpad: 12, axes: [{ index: 1, dir: -1 }, { index: 3, dir: -1 }] },
  down:  { dpad: 13, axes: [{ index: 1, dir:  1 }, { index: 3, dir:  1 }] },
  left:  { dpad: 14, axes: [{ index: 0, dir: -1 }, { index: 2, dir: -1 }] },
  right: { dpad: 15, axes: [{ index: 0, dir:  1 }, { index: 2, dir:  1 }] },

  confirm:   { button: 0 }, // X / A
  cancel:    { button: 1 }, // O / B
  secondary: { button: 2 }, // Square / X
  tertiary:  { button: 3 }, // Triangle / Y

  select: { button: 8 },
  start:  { button: 9 },
  l1:     { button: 4 },
  r1:     { button: 5 },
  l2:     { button: 6 },
  r2:     { button: 7 },
};
