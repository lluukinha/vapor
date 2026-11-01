// Real Electron/GTK check using an isolated profile. This does not emulate the
// Steam overlay: controller-operated Steam OSK still needs a Gaming Mode retest.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const resourcesArg = process.argv.find(arg => arg.startsWith('--package-resources='));
const resources = resourcesArg?.slice('--package-resources='.length);
const codeRoot = resources ? path.join(resources, 'app.asar') : path.resolve(__dirname, '..');
require(path.join(codeRoot, 'dist-electron/util/steam-text-input'));
const { app, BrowserWindow } = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vapor-text-smoke-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
let win;
const watchdog = setTimeout(() => finish(new Error('Text input smoke timed out')), 20000);
function finish(error) {
  clearTimeout(watchdog);
  win?.destroy();
  fs.rmSync(profile, { recursive: true, force: true });
  if (error) console.error(error);
  app.exit(error ? 1 : 0);
}
app.whenReady().then(async () => {
  assert.equal(process.env.GTK_IM_MODULE, 'gtk-im-context-simple');
  const Database = require(path.join(codeRoot, 'node_modules/better-sqlite3'));
  const db = new Database(':memory:');
  assert.deepEqual(db.prepare('SELECT 7 AS value').get(), { value: 7 });
  db.close();
  console.log('PASS SQLite native prebuild loads in Electron');
  // Inspect the actual GTK context chosen after Electron's toolkit startup.
  const maps = fs.readFileSync('/proc/self/maps', 'utf8');
  const gtkPath = maps.match(/\/[^\s]+\/libgtk-(?:3|4)\.so[^\s]*/)?.[0];
  assert.ok(gtkPath, 'Electron GTK library must be initialized');
  const koffi = require(path.join(codeRoot, 'node_modules/koffi'));
  const gtk = koffi.load(gtkPath);
  const create = gtk.func('void *gtk_im_multicontext_new(void)');
  const focus = gtk.func('void gtk_im_context_focus_in(void *context)');
  const getId = gtk.func('const char *gtk_im_multicontext_get_context_id(void *context)');
  const context = create();
  focus(context);
  assert.equal(getId(context), 'gtk-im-context-simple');
  console.log('PASS Electron startup selects GTK basic input context');

  win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,' + encodeURIComponent('<input autofocus><script>document.querySelector("input").focus()</script>'));
  win.webContents.focus();
  for (const char of 'book coffee') win.webContents.sendInputEvent({ type: 'char', keyCode: char });
  // executeJavaScript is ordered after the submitted input events.
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("input").value'), 'book coffee');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'BACKSPACE' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'BACKSPACE' });
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("input").value'), 'book coffe');
  await win.webContents.insertText('é 日本語');
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("input").value'), 'book coffeé 日本語');
  console.log('PASS native text insertion, repeated letters, backspace and Unicode');
  finish();
}).catch(finish);
