import { loadSDL, enumerateSDL, readSDLGamepad, SDLInputAPI } from './sdl-input';
import { NativeInputState } from './native-input-types';

// SDL runs in a separate utility process: driver stalls/crashes cannot block the player.
const port = process.parentPort;
let sdl: SDLInputAPI | undefined;
let active = false;
let nextDiscovery = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;
let initialized = false;
let lastSent = '';
const handles = new Map<number, unknown>();

function publish(state: NativeInputState) {
  const serialized = JSON.stringify(state);
  if (serialized !== lastSent) { lastSent = serialized; port.postMessage(state); }
}

function release() {
  if (sdl) for (const handle of handles.values()) sdl.close(handle);
  handles.clear();
  if (initialized) { sdl?.quit(); initialized = false; }
}

function stop() {
  if (stopped) return;
  stopped = true;
  if (timer) clearTimeout(timer);
  release();
}

function tick() {
  if (stopped || !sdl) return;
  try {
    if (active) {
      if (!initialized) {
        if (!sdl.init(0x00002000)) throw new Error(sdl.error() || 'SDL controller initialization failed');
        initialized = true;
        sdl.events(false);
      }
      sdl.update();
      if (Date.now() >= nextDiscovery) {
        nextDiscovery = Date.now() + 1000;
        for (const id of enumerateSDL(sdl)) {
          if (!handles.has(id)) {
            const handle = sdl.open(id);
            if (handle) handles.set(id, handle);
          }
        }
      }
      for (const [id, handle] of handles) {
        if (!sdl.connected(handle)) { sdl.close(handle); handles.delete(id); }
      }
    }
    publish({ available: true, active, controllers: [...handles].map(([id, handle]) => readSDLGamepad(sdl!, handle, id)) });
    timer = setTimeout(tick, active && handles.size ? 16 : 250);
  } catch (error) {
    publish({ available: false, active: false, controllers: [], error: String(error) });
    stop();
    setImmediate(() => process.exit(1));
  }
}

port.on('message', ({ data }) => {
  if (data?.type === 'stop') { stop(); process.exit(0); }
  if (data?.type === 'active') {
    active = data.active === true;
    nextDiscovery = 0;
    if (!active) release();
    if (timer) clearTimeout(timer);
    tick();
  }
});
process.on('exit', stop);

try {
  sdl = loadSDL(process.env.VAPOR_NATIVE_RESOURCES || '', process.env.VAPOR_PACKAGED === '1');
  sdl.hint('SDL_JOYSTICK_HIDAPI_STEAM', '1');
  sdl.hint('SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS', '1');
  tick();
} catch (error) {
  publish({ available: false, active: false, controllers: [], error: String(error) });
  stop();
  process.exit(0);
}
