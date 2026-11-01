import fs from 'node:fs';
import path from 'node:path';
import koffi from 'koffi';
import { NativeGamepad } from './native-input-types';

export const SDL_MIN_VERSION = 3004010; // 3.4.10 includes the 2026 Steam Controller firmware fix.

export function sdlLibraryCandidates(resources: string, packaged: boolean): string[] {
  const filename = process.platform === 'win32' ? 'SDL3.dll'
    : process.platform === 'darwin' ? 'libSDL3.0.dylib' : 'libSDL3.so.0';
  const bundled = path.join(resources, 'native-input', `${process.platform}-${process.arch}`, filename);
  // A packaged app uses its bundled, tested library rather than a different system SDL.
  if (packaged) return [bundled];
  return [process.env.SDL3_LIBRARY_PATH || '', bundled,
    ...process.platform === 'linux' ? ['/usr/lib/libSDL3.so.0', '/usr/lib/x86_64-linux-gnu/libSDL3.so.0', 'libSDL3.so.0']
      : process.platform === 'darwin' ? ['/opt/homebrew/lib/libSDL3.0.dylib', '/usr/local/lib/libSDL3.0.dylib'] : ['SDL3.dll'],
  ].filter(Boolean);
}

export function loadSDL(resources: string, packaged: boolean) {
  let library: ReturnType<typeof koffi.load> | undefined;
  let reason = 'SDL3 library was not found';
  for (const candidate of sdlLibraryCandidates(resources, packaged)) {
    try {
      if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
      library = koffi.load(candidate);
      break;
    } catch (error) { reason = String(error); }
  }
  if (!library) throw new Error(reason);
  const bind = (declaration: string) => library!.func(declaration);
  const version = bind('int SDL_GetVersion(void)')();
  if (version < SDL_MIN_VERSION) throw new Error('Native input requires SDL 3.4.10 or newer');
  return {
    version,
    init: bind('bool SDL_Init(uint32_t flags)'),
    quit: bind('void SDL_Quit(void)'),
    error: bind('const char *SDL_GetError(void)'),
    hint: bind('bool SDL_SetHint(const char *name, const char *value)'),
    events: bind('void SDL_SetGamepadEventsEnabled(bool enabled)'),
    update: bind('void SDL_UpdateGamepads(void)'),
    ids: bind('void *SDL_GetGamepads(_Out_ int *count)'),
    free: bind('void SDL_free(void *memory)'),
    open: bind('void *SDL_OpenGamepad(uint32_t id)'),
    close: bind('void SDL_CloseGamepad(void *gamepad)'),
    connected: bind('bool SDL_GamepadConnected(void *gamepad)'),
    name: bind('const char *SDL_GetGamepadName(void *gamepad)'),
    vendor: bind('uint16_t SDL_GetGamepadVendor(void *gamepad)'),
    product: bind('uint16_t SDL_GetGamepadProduct(void *gamepad)'),
    button: bind('bool SDL_GetGamepadButton(void *gamepad, int button)'),
    axis: bind('int16_t SDL_GetGamepadAxis(void *gamepad, int axis)'),
  };
}

export type SDLInputAPI = ReturnType<typeof loadSDL>;

// SDL_GamepadButton order differs from the browser's standard layout.
const SDL_BUTTONS = [0, 1, 2, 3, 9, 10, -1, -1, 4, 6, 7, 8, 11, 12, 13, 14, 5];
export function readSDLGamepad(sdl: SDLInputAPI, handle: unknown, id: number): NativeGamepad {
  const buttons = SDL_BUTTONS.map(button => button < 0 ? 0 : Number(sdl.button(handle, button)));
  buttons[6] = Math.max(0, sdl.axis(handle, 4)) / 32767;
  buttons[7] = Math.max(0, sdl.axis(handle, 5)) / 32767;
  const axes = [0, 1, 2, 3].map(axis => {
    const value = sdl.axis(handle, axis);
    return value / (value < 0 ? 32768 : 32767);
  });
  return { id, name: sdl.name(handle) || 'Gamepad', vendor: sdl.vendor(handle), product: sdl.product(handle), buttons, axes };
}

export function enumerateSDL(sdl: SDLInputAPI): number[] {
  const count = [0];
  const pointer = sdl.ids(count);
  try {
    if (!pointer || count[0] <= 0) return [];
    if (count[0] > 64) throw new Error('Unexpected native controller count');
    return koffi.decode(pointer, 'uint32_t', count[0]) as number[];
  } finally { if (pointer) sdl.free(pointer); }
}
