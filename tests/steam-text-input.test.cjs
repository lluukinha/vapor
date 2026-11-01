const { test } = require('node:test');
const assert = require('node:assert/strict');
const { configureSteamTextInput } = require('../dist-electron/util/steam-text-input');

test('uses the basic GTK context for Steam IM input only in Gaming Mode', () => {
  const env = { XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'Steam', QT_IM_MODULE: 'steam' };
  assert.equal(configureSteamTextInput('linux', env), true);
  assert.deepEqual(env, { XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'gtk-im-context-simple', QT_IM_MODULE: 'steam' });
  assert.equal(configureSteamTextInput('linux', env), false);
});

test('preserves desktop input, explicit IME choices and non-Linux environments', () => {
  for (const [platform, env] of [
    ['linux', { XDG_CURRENT_DESKTOP: 'KDE', GTK_IM_MODULE: 'Steam' }],
    ['linux', { XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'ibus' }],
    ['linux', { XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'fcitx' }],
    ['linux', { XDG_CURRENT_DESKTOP: 'gamescope' }],
    ['win32', { XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'Steam' }],
    ['darwin', { GTK_IM_MODULE: 'Steam' }],
  ]) {
    const before = { ...env };
    assert.equal(configureSteamTextInput(platform, env), false);
    assert.deepEqual(env, before);
  }
});
