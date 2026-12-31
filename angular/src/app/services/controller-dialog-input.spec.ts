import { ChangeDetectorRef, ElementRef, PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { GamepadService } from './gamepad.service';
import { SystemService } from './system.service';
import { PinDialog } from '../components/pin-dialog/pin-dialog';
import { MultiChoiceDialog } from '../components/multi-choice-dialog/multi-choice-dialog';
import { ImportPlaylistDialog } from '../components/import-playlist-dialog/import-playlist-dialog';
import { DialogService } from './dialog.service';
import { TranslocoService } from '@jsverse/transloco';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';

describe('Steam desktop keyboard emulation inside controller dialogs', () => {
  let service: GamepadService;
  let receive: (state: any) => void;
  let container: HTMLDivElement;
  let dialogs: Array<{ ngOnDestroy(): void }>;
  let previousGamepads: PropertyDescriptor | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
    dialogs = [];
    previousGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
    vi.stubGlobal('electronAPI', {
      launchContext: { inputProfile: 'steam-desktop' },
      getNativeInputState: async () => ({ available: false, active: false, controllers: [] }),
      onNativeInputState: (callback: typeof receive) => { receive = callback; return () => {}; },
    });
    TestBed.configureTestingModule({ providers: [
      GamepadService, { provide: PLATFORM_ID, useValue: 'browser' },
      { provide: SystemService, useValue: { settings$: new BehaviorSubject({ pin: '1234' }) } },
      { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      { provide: MAT_DIALOG_DATA, useValue: { options: [{ name: 'Options' }] } },
      { provide: DialogService, useValue: { openInput: vi.fn().mockResolvedValue('My playlist') } },
      { provide: TranslocoService, useValue: { translate: (key: string) => key } },
    ] });
    service = TestBed.inject(GamepadService);
    send();
    container = document.createElement('div');
    container.tabIndex = 0;
    document.body.append(container);
    container.focus();
  });
  afterEach(() => {
    dialogs.forEach(dialog => dialog.ngOnDestroy());
    service?.ngOnDestroy();
    container?.remove();
    vi.restoreAllMocks();
    if (previousGamepads) Object.defineProperty(navigator, 'getGamepads', previousGamepads);
    else delete (navigator as any).getGamepads;
    TestBed.resetTestingModule();
    vi.unstubAllGlobals(); vi.useRealTimers();
  });
  function send(button?: number) {
    receive({ available: true, active: true, controllers: [{ id: 42, name: 'Steam Controller', vendor: 0x28de,
      product: 0x1304, buttons: Array.from({ length: 17 }, (_, i) => Number(i === button)), axes: [0, 0, 0, 0] }] });
  }
  function emulated(key: string) {
    container.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  }
  function press(button: number, key: string, nativeFirst: boolean) {
    if (nativeFirst) { send(button); emulated(key); }
    else { emulated(key); vi.advanceTimersByTime(16); send(button); }
    send();
    vi.advanceTimersByTime(201);
  }
  it.each([true, false])('A selects one PIN digit without submitting a partial PIN (native first: %s)', async nativeFirst => {
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new PinDialog(ref as any, null));
    dialog.containerRef = new ElementRef(container);
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    for (let digit = 1; digit <= 4; digit++) {
      dialog.activeKeyIndex = digit - 1;
      press(0, 'Enter', nativeFirst);
      await Promise.resolve();
      expect(dialog.pin).toBe('1234'.slice(0, digit));
      expect(dialog.error).toBe(false);
      if (digit < 4) expect(ref.close).not.toHaveBeenCalled();
    }
    expect(ref.close.mock.calls).toEqual([[true]]);
  });
  it.each([true, false])('Start opens the menu and a later Start selects without Escape cancelling (native first: %s)', nativeFirst => {
    const ref = { close: vi.fn() };
    let menu: MultiChoiceDialog | undefined;
    service.buttonPressed$.subscribe(action => {
      if (action === 'start' && !menu) {
        menu = TestBed.runInInjectionContext(() => new MultiChoiceDialog(ref as any));
        dialogs.push(menu);
      }
    });
    // Like CDK's overlay dispatcher, this handler runs below document capture.
    container.addEventListener('keydown', event => { if (menu && event.key === 'Escape') ref.close(null); });
    press(9, 'Escape', nativeFirst);
    expect(menu).toBeDefined();
    expect(ref.close).not.toHaveBeenCalled();
    press(9, 'Escape', nativeFirst);
    expect(ref.close.mock.calls).toEqual([[0]]);
  });
  it('keeps physical digit entry and Enter working without a controller and ignores incomplete PINs', async () => {
    receive({ available: false, active: false, controllers: [] });
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new PinDialog(ref as any, null));
    dialog.containerRef = new ElementRef(container);
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    emulated('1'); emulated('Enter');
    await Promise.resolve();
    expect(dialog.pin).toBe('1');
    expect(dialog.error).toBe(false);
    expect(ref.close).not.toHaveBeenCalled();
    emulated('2'); emulated('3'); emulated('4');
    await Promise.resolve();
    expect(ref.close.mock.calls).toEqual([[true]]);
  });
  it.each([true, false])('also filters duplicate Enter before the PIN handler with browser fallback (controller first: %s)', async controllerFirst => {
    const pad = { id: 'Steam Controller', index: 0, buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0, 0] };
    vi.spyOn(navigator, 'getGamepads').mockReturnValue([pad] as any);
    receive({ available: false, active: false, controllers: [] });
    (service as any)._pollGamepad();
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new PinDialog(ref as any, null));
    dialog.containerRef = new ElementRef(container);
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    const controller = () => { pad.buttons[0].pressed = true; (service as any)._pollGamepad(); };
    if (controllerFirst) { controller(); emulated('Enter'); }
    else { emulated('Enter'); vi.advanceTimersByTime(16); controller(); }
    vi.advanceTimersByTime(250); await Promise.resolve();
    expect(dialog.pin).toBe('1');
    expect(dialog.error).toBe(false);
    expect(ref.close).not.toHaveBeenCalled();
  });
  it('does not repeat a PIN digit or validate it when Steam repeats a held A key', async () => {
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new PinDialog(ref as any, null));
    dialog.containerRef = new ElementRef(container);
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    send(0); vi.advanceTimersByTime(500);
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(100); await Promise.resolve();
    expect(dialog.pin).toBe('1');
    expect(dialog.error).toBe(false);
    expect(ref.close).not.toHaveBeenCalled();
  });
  it('lets native input fields handle Enter and Escape while a controller is connected', () => {
    const input = document.createElement('input');
    container.append(input); input.focus();
    const local = vi.fn((event: KeyboardEvent) => event.stopPropagation());
    input.addEventListener('keydown', local);
    const actions = vi.fn(); service.buttonPressed$.subscribe(actions);
    for (const key of ['Enter', 'Escape']) {
      const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    vi.advanceTimersByTime(100);
    expect(local).toHaveBeenCalledTimes(2);
    expect(actions).not.toHaveBeenCalled();
  });
  // Without native device access (Flatpak without hidraw), Steam's desktop layout only sends keys.
  it('A opens the selected import field when only emulated keys are available', async () => {
    receive({ available: true, active: true, controllers: [] });
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new ImportPlaylistDialog(ref as any));
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    emulated('Enter');
    await Promise.resolve(); await Promise.resolve();
    expect(TestBed.inject(DialogService).openInput).toHaveBeenCalledWith('', 'importPlaylist.fieldName');
    expect(dialog.values.name).toBe('My playlist');
    vi.advanceTimersByTime(201);
    emulated('Escape');
    expect(ref.close).toHaveBeenCalledTimes(1);
  });
  it('A enters PIN digits when only emulated keys are available', async () => {
    receive({ available: true, active: true, controllers: [] });
    const ref = { close: vi.fn() };
    const dialog = TestBed.runInInjectionContext(() => new PinDialog(ref as any, null));
    dialog.containerRef = new ElementRef(container);
    dialogs.push(dialog);
    container.addEventListener('keydown', event => dialog.onKeyDown(event));
    for (let digit = 1; digit <= 4; digit++) {
      dialog.activeKeyIndex = digit - 1;
      emulated('Enter');
      vi.advanceTimersByTime(201);
    }
    await Promise.resolve();
    expect(ref.close.mock.calls).toEqual([[true]]);
  });
});
