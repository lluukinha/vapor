// Bounded, controller-only diagnostic. No keyboard capture or Steam layout changes.
const path = require('node:path');
const { loadSDL, enumerateSDL, readSDLGamepad } = require('../dist-electron/util/sdl-input');
const watch = process.argv.includes('--watch');
const sdl = loadSDL(path.resolve(__dirname, '../resources'), false);
const handles = new Map();
let previous = new Map();
let timer;
let finished = false;
const labels = ['A','B','X','Y','L1','R1','L2','R2','View','Start','L3','R3','Up','Down','Left','Right','Steam'];
function finish() {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  for (const handle of handles.values()) sdl.close(handle);
  sdl.quit();
}
process.on('exit', finish);
process.on('SIGINT', () => { finish(); process.exit(0); });
try {
  sdl.hint('SDL_JOYSTICK_HIDAPI_STEAM', '1');
  sdl.hint('SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS', '1');
  if (!sdl.init(0x2000)) throw Error(sdl.error());
  sdl.events(false);
  for (const id of enumerateSDL(sdl)) {
    const handle = sdl.open(id);
    if (!handle) { console.log('Could not open controller', id, sdl.error()); continue; }
    handles.set(id, handle);
    const pad = readSDLGamepad(sdl, handle, id);
    console.log(JSON.stringify({ id, name: pad.name, vendor: pad.vendor.toString(16), product: pad.product.toString(16), connected: sdl.connected(handle) }));
  }
  if (watch) {
    console.log('Watching physical controller buttons for 25 seconds. Press A, B, X, Y, Start and View.');
    timer = setInterval(() => {
      sdl.update();
      for (const [id, handle] of handles) {
        const pad = readSDLGamepad(sdl, handle, id);
        const before = previous.get(id) || [];
        pad.buttons.forEach((value, i) => { if (value > 0.5 && !(before[i] > 0.5)) console.log(pad.name, labels[i]); });
        previous.set(id, pad.buttons);
      }
    }, 16);
    setTimeout(finish, 25000);
  } else finish();
} catch (error) { finish(); console.error(error); process.exitCode = 1; }
