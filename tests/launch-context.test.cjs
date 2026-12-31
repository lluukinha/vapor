const { test } = require('node:test');
const assert = require('node:assert/strict');
const { detectLaunchContext, readOsRelease } = require('../dist-electron/util/launch-context.js');
const steamOS = 'NAME="SteamOS"\nID=steamos\nVARIANT_ID=steamdeck\n';

test('SteamOS desktop development uses the desktop controller fallback', () => {
  assert.deepEqual(detectLaunchContext('linux', { XDG_CURRENT_DESKTOP: 'KDE' }, steamOS), {
    sessionMode: 'desktop', isSteamOS: true, launchedBySteam: false, inputProfile: 'steam-desktop',
  });
});

test('Gaming Mode selects the app profile independently of development/packaging', () => {
  const context = detectLaunchContext('linux', { XDG_CURRENT_DESKTOP: 'gamescope', SteamDeck: '1' }, steamOS);
  assert.equal(context.sessionMode, 'gaming');
  assert.equal(context.inputProfile, 'keyboard');
  assert.equal(detectLaunchContext('linux', { XDG_SESSION_DESKTOP: 'gamescope' }, steamOS).sessionMode, 'gaming');
});

test('Desktop Big Picture and nested Gamescope are not Gaming Mode', () => {
  const context = detectLaunchContext('linux', {
    XDG_CURRENT_DESKTOP: 'KDE', XDG_SESSION_DESKTOP: 'gamescope',
    SteamDeck: '1', STEAM_GAMEPAD_UI: '1', GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0',
  }, steamOS);
  assert.equal(context.sessionMode, 'desktop');
  assert.equal(context.inputProfile, 'steam-desktop');
});

test('launching a per-app shortcut from Steam on the desktop keeps its app bindings', () => {
  const context = detectLaunchContext('linux', { XDG_CURRENT_DESKTOP: 'KDE', SteamAppId: '123456789' }, steamOS);
  assert.equal(context.sessionMode, 'desktop');
  assert.equal(context.launchedBySteam, true);
  assert.equal(context.inputProfile, 'keyboard');
});

test('other operating systems retain ordinary keyboard shortcuts', () => {
  for (const [platform, release] of [['linux', 'ID=ubuntu'], ['win32', ''], ['darwin', '']]) {
    assert.equal(detectLaunchContext(platform, {}, release).inputProfile, 'keyboard');
  }
});

test('a custom Steam desktop layout can override the automatic profile', () => {
  assert.equal(detectLaunchContext('linux', { VAPOR_INPUT_PROFILE: 'keyboard' }, steamOS).inputProfile, 'keyboard');
  assert.equal(detectLaunchContext('linux', { VAPOR_INPUT_PROFILE: 'invalid' }, steamOS).inputProfile, 'steam-desktop');
});

test('Flatpak reads the host os-release instead of the runtime one', () => {
  const files = { '/etc/os-release': 'ID=org.freedesktop.platform\n', '/run/host/os-release': steamOS };
  const read = file => files[file];
  assert.equal(readOsRelease(read, () => true), steamOS);
  assert.equal(readOsRelease(read, () => false), files['/etc/os-release']);
  assert.equal(detectLaunchContext('linux', { XDG_CURRENT_DESKTOP: 'KDE' }, readOsRelease(read, () => true)).inputProfile, 'steam-desktop');
  assert.equal(readOsRelease(() => { throw new Error('ENOENT'); }, () => true), '');
});
