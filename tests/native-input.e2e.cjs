// Isolated Electron utility-process smoke test; no app database, media or Steam files.
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vapor-controller-smoke-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
const resourcesArg = process.argv.find(arg => arg.startsWith('--package-resources='));
const resources = resourcesArg ? resourcesArg.slice('--package-resources='.length) : path.resolve(__dirname, '../resources');
const modulePath = resourcesArg ? path.join(resources, 'app.asar/dist-electron/util/native-input.js') : '../dist-electron/util/native-input';
const { NativeInput } = require(modulePath);
let input;
let phase = 'open';
let ended = false;
const watchdog = setTimeout(() => finish(new Error('Native controller IPC timed out')), 12000);
async function finish(error) {
  if (ended) return;
  ended = true;
  clearTimeout(watchdog);
  await input?.stop();
  fs.rmSync(profile, { recursive: true, force: true });
  if (error) console.error(error);
  else console.log('PASS native Electron IPC, bundled SDL, device open and focus release');
  app.exit(error ? 1 : 0);
}
app.whenReady().then(() => {
  input = new NativeInput(resources, true, state => {
    try {
      if (state.error) throw new Error(state.error);
      if (phase === 'open' && state.available && state.active) {
        assert.ok(state.controllers.length > 0, 'No native controllers visible');
        console.log('Controllers:', state.controllers.map(pad => pad.name).join(', '));
        assert.ok(state.controllers.every(pad => pad.buttons.length === 17 && pad.axes.length === 4));
        phase = 'release'; input.setActive(false);
      } else if (phase === 'release' && !state.active) {
        assert.deepEqual(state.controllers, []); void finish();
      }
    } catch (error) { void finish(error); }
  });
  input.setActive(true); input.start();
}).catch(finish);
