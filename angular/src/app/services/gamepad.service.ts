import { isPlatformBrowser } from "@angular/common";
import { Inject, Injectable, OnDestroy, PLATFORM_ID } from "@angular/core";
import { BehaviorSubject, firstValueFrom, Subject } from "rxjs";
import type { NativeInputState } from '../../types/electron';

interface InputGamepad {
  index: number;
  id: string;
  vendor?: number;
  buttons: readonly { pressed: boolean }[];
  axes: readonly number[];
}

@Injectable({ providedIn: 'root' })
export class GamepadService implements OnDestroy {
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
  private readonly _keyboardActions = new Map<string, UiAction>();
  private _usingNative = false;
  private _textInputActive = false;
  private _waitForNeutralAxes = false;
  private _nativeGamepads: InputGamepad[] = [];
  private _nativeUnsubscribe?: () => void;
  private _destroyed = false;
  private readonly _removeListeners: (() => void)[] = [];
  private readonly _pendingKeyboard = new Set<ReturnType<typeof setTimeout>>();

  public buttonPressed$ = new Subject<UiAction | null>();
  public hasGamepad$ = new BehaviorSubject<boolean>(false);
  public controllerType$ = new BehaviorSubject<ControllerType>(ControllerType.Keyboard);
  public readonly keyboardBindings = KEYBOARD_BINDINGS;
  public readonly nativeInputState$ = new BehaviorSubject<NativeInputState>({ available: false, active: false, controllers: [] });

  constructor(@Inject(PLATFORM_ID) platformId: Object) {
    this._isBrowser = isPlatformBrowser(platformId);

    if (!this._isBrowser) return;

    const context = window.electronAPI?.launchContext;
    const requestedProfile = new URLSearchParams(window.location.search).get('inputProfile');
    const profile = requestedProfile === 'keyboard' || requestedProfile === 'steam-desktop'
      ? requestedProfile : context?.inputProfile;
    this.keyboardBindings = profile === 'steam-desktop' ? STEAM_DESKTOP_BINDINGS : KEYBOARD_BINDINGS;
    for (const [action, binding] of Object.entries(this.keyboardBindings)) {
      for (const code of binding.codes) this._keyboardActions.set(code, action as UiAction);
    }

    const connected = () => this._syncGamepads();
    const disconnected = (event: GamepadEvent) => {
      this._prevButtons.delete(event.gamepad.index);
      this._syncGamepads();
    };
    window.addEventListener('gamepadconnected', connected);
    window.addEventListener('gamepaddisconnected', disconnected);
    this._removeListeners.push(() => window.removeEventListener('gamepadconnected', connected),
      () => window.removeEventListener('gamepaddisconnected', disconnected));
    this._syncGamepads();

    const api = window.electronAPI;
    const updateTextInput = () => {
      if (this._destroyed) return;
      const active = isEditable(document.activeElement);
      if (active === this._textInputActive) return;
      this._textInputActive = active;
      this._waitForNeutralAxes = true;
      this._clearPendingKeyboard();
      this.lastFire = {};
      // Do not replay a button used on the OSK when focus leaves the field.
      for (const pad of this._gamepads()) this._prevButtons.set(pad.index, pad.buttons.map(button => button.pressed));
      api?.setTextInputActive?.(active);
    };
    const focusout = () => queueMicrotask(updateTextInput);
    document.addEventListener('focusin', updateTextInput);
    document.addEventListener('focusout', focusout);
    this._removeListeners.push(() => document.removeEventListener('focusin', updateTextInput),
      () => document.removeEventListener('focusout', focusout));
    updateTextInput();
    if (api?.onNativeInputState && api?.getNativeInputState) {
      let receivedState = false;
      this._nativeUnsubscribe = api.onNativeInputState(state => {
        receivedState = true;
        if (!this._destroyed) this._receiveNativeState(state);
      });
      void api.getNativeInputState().then(state => {
        if (!this._destroyed && !receivedState) this._receiveNativeState(state);
      }).catch(() => {}); // Browser input remains available if the native bridge is unavailable.
    }

    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      if (isEditable(target)) return;

      const code = keyboardCode(event);
      // Keep shortcuts such as Ctrl+Q, Alt+Left and Meta+E out of UI navigation.
      if ((event.ctrlKey || event.altKey || event.metaKey) && !/^(Control|Alt|Shift)(Left|Right)$/.test(code)) return;
      const action = this._keyboardActions.get(code);
      if (action !== undefined) {
        event.preventDefault();
        // Intercept emulated keys before PIN handlers, focused buttons and CDK's
        // Escape dispatcher. Cancelling them in document bubble is already too late.
        if (this.hasGamepad$.value) event.stopPropagation();
        // Consume duplicate emulated keys too, so Enter cannot activate a focused Back button.
        if (Date.now() - this._lastGamepadButtonTime < 200) return;
        if (this.hasGamepad$.value) {
          if (event.repeat) return; // Held controller buttons are handled by polling.
          // Steam's emulated key may precede its native packet by one polling interval.
          const pending = setTimeout(() => { this._pendingKeyboard.delete(pending); this.setButtonPressed(action); }, 40);
          this._pendingKeyboard.add(pending);
        } else this.setButtonPressed(action);
      }
    };
    const captureKeydown = (event: KeyboardEvent) => {
      if (this.hasGamepad$.value) keydown(event);
    };
    document.addEventListener('keydown', captureKeydown, true);
    document.addEventListener('keydown', keydown);
    this._removeListeners.push(() => document.removeEventListener('keydown', captureKeydown, true),
      () => document.removeEventListener('keydown', keydown));
  }

  private _gamepads(): InputGamepad[] {
    return this._usingNative ? this._nativeGamepads : navigator.getGamepads().filter((g): g is Gamepad => g !== null);
  }

  private _syncGamepads() {
    const pads = this._gamepads();
    if (this.hasGamepad$.value !== (pads.length > 0)) this.hasGamepad$.next(pads.length > 0);
    const active = pads.find(pad => pad.index === this._gamepadIndex$.value) ?? pads[0];
    if (this._gamepadIndex$.value !== (active?.index ?? null)) this._gamepadIndex$.next(active?.index ?? null);
    const type = active ? detectControllerType(active) : ControllerType.Keyboard;
    if (this.controllerType$.value !== type) this.controllerType$.next(type);
    if (active) this._startPolling();
    else this._stopPolling();
  }

  private _receiveNativeState(state: NativeInputState) {
    this.nativeInputState$.next(state);
    const usingNative = state.available && state.active && state.controllers.length > 0;
    if (usingNative !== this._usingNative) {
      this._prevButtons.clear();
      this.lastFire = {};
      this._gamepadIndex$.next(null);
      this._clearPendingKeyboard();
    }
    this._usingNative = usingNative;
    this._nativeGamepads = state.controllers.map(pad => ({ index: pad.id, id: pad.name, vendor: pad.vendor,
      buttons: pad.buttons.map(value => ({ pressed: value > 0.5 })), axes: pad.axes }));
    // Reacquiring after focus/overlay changes must not activate a button still held
    // from launching the app or interacting with the other window.
    if (usingNative) for (const pad of this._nativeGamepads) {
      if (!this._prevButtons.has(pad.index)) this._prevButtons.set(pad.index, pad.buttons.map(button => button.pressed));
    }
    this._syncGamepads();
    if (usingNative) this._pollGamepad();
  }

  private _clearPendingKeyboard() {
    for (const pending of this._pendingKeyboard) clearTimeout(pending);
    this._pendingKeyboard.clear();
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
    // Steam's OSK owns controller input while typing. This also gates browser
    // fallback while Electron releases its SDL devices for text entry.
    if (this._textInputActive) return;
    const gamepads = this._gamepads();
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
          this._clearPendingKeyboard();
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
    const activeGp = gamepads.find(pad => pad.index === this._gamepadIndex$.value);
    if (!activeGp) return;
    if (this._waitForNeutralAxes) {
      if (activeGp.axes.some(value => Math.abs(value) > this.DEAD_ZONE)) return;
      this._waitForNeutralAxes = false;
    }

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
          this._clearPendingKeyboard();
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
    return this._gamepads().find(pad => pad.index === index) ?? null;
  }

  ngOnDestroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._textInputActive) window.electronAPI?.setTextInputActive?.(false);
    this._nativeUnsubscribe?.();
    this._removeListeners.forEach(remove => remove());
    this._clearPendingKeyboard();
    this._stopPolling();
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

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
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

// Keyboard events from Steam Input use the same actions as native gamepad buttons.
// This is the app's fallback profile; Steam's per-app bindings can be customized.
export const KEYBOARD_BINDINGS: Record<UiAction, { label: string; codes: string[] }> = {
  confirm:   { label: 'SPACE',   codes: ['Space'] },
  cancel:    { label: 'ESC',     codes: ['Escape'] },
  secondary: { label: 'L.SHIFT', codes: ['ShiftLeft'] },
  tertiary:  { label: 'CTRL',    codes: ['ControlLeft', 'ControlRight'] },
  start:     { label: 'ENTER',   codes: ['Enter', 'NumpadEnter'] },
  select:    { label: 'R.SHIFT', codes: ['ShiftRight', 'AltLeft', 'AltRight'] },
  up:        { label: '',        codes: ['ArrowUp'] },
  down:      { label: '',        codes: ['ArrowDown'] },
  left:      { label: '',        codes: ['ArrowLeft'] },
  right:     { label: '',        codes: ['ArrowRight'] },
  l1:        { label: '[',       codes: ['BracketLeft'] },
  r1:        { label: ']',       codes: ['BracketRight'] },
  l2:        { label: 'Q',       codes: ['KeyQ'] },
  r2:        { label: 'E',       codes: ['KeyE'] },
};

// SteamOS's desktop template sends A=Enter, Y=Space, L1=Ctrl and R1=Alt.
// Its B and Start both send Escape, so Start needs a distinct Steam binding (F10).
const STEAM_DESKTOP_BINDINGS: typeof KEYBOARD_BINDINGS = {
  ...KEYBOARD_BINDINGS,
  confirm:   { label: 'ENTER', codes: ['Enter', 'NumpadEnter'] },
  tertiary:  { label: 'SPACE', codes: ['Space'] },
  start:     { label: 'F10', codes: ['F10'] },
  select:    { label: 'TAB', codes: ['Tab', 'ShiftRight'] },
  l1:        { label: 'CTRL', codes: ['ControlLeft', 'ControlRight', 'BracketLeft'] },
  r1:        { label: 'ALT', codes: ['AltLeft', 'AltRight', 'BracketRight'] },
};

function keyboardCode(event: KeyboardEvent): string {
  if (event.code && event.code !== 'Unidentified') return event.code;
  // Some emulated events provide a logical key without a physical key code.
  switch (event.key) {
    case ' ': return 'Space';
    case '[': return 'BracketLeft';
    case ']': return 'BracketRight';
    case 'Shift': return event.location === 2 ? 'ShiftRight' : 'ShiftLeft';
    case 'Control': return 'ControlLeft';
    case 'Alt': return 'AltLeft';
    default: return /^[a-z]$/i.test(event.key) ? `Key${event.key.toUpperCase()}` : event.key;
  }
}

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

function detectControllerType(gamepad: InputGamepad): ControllerType {
  const id = gamepad.id.toLowerCase();
  if (gamepad.vendor === 0x054c || id.includes('054c') || id.includes('dualshock') || id.includes('dualsense') || id.includes('playstation'))
    return ControllerType.PlayStation;
  if (gamepad.vendor === 0x045e || id.includes('045e') || id.includes('xbox') || id.includes('xinput'))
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
