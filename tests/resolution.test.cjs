const test = require('node:test');
const assert = require('node:assert/strict');
const { layoutResolutions } = require('../dist-electron/util/resolution');

test('Deck defaults to 1280 × 800 and rejects a saved 4K layout', () => {
  const panel = { width: 1280, height: 800 };
  const layout = layoutResolutions(panel, 1, 2160);
  assert.equal(layout.selected, 0);
  assert.deepEqual(layout.automatic, panel);
  assert.deepEqual(layout.options, [{ width: 1152, height: 720 }, panel]);
});

test('scaled 4K display includes 720p and 1080p through automatic size', () => {
  const hd = { width: 1920, height: 1080 };
  const layout = layoutResolutions(hd, 2, 1080);
  assert.equal(layout.selected, 1080);
  assert.deepEqual(layout.options[0], { width: 1280, height: 720 });
  assert.deepEqual(layout.options.at(-1), { width: 3840, height: 2160 });
  assert.deepEqual(layout.automatic, layout.options.at(-1));
});

test('ultrawide preserves aspect ratio and excludes unsupported heights', () => {
  const layout = layoutResolutions({ width: 3440, height: 1440 }, 1, 1080);
  assert.deepEqual(layout.options.find(o => o.height === 1080), { width: 2580, height: 1080 });
  assert.equal(layout.options.at(-1).height, 1440);
  assert.equal(layoutResolutions({ width: 1024, height: 600 }, 1, 720).options.length, 0);
});

test('windowed layouts fit 16:9 within ultrawide and Deck displays', () => {
  const { fitWidescreen } = require('../dist-electron/util/resolution');
  assert.deepEqual(fitWidescreen({ width: 1280, height: 800 }), { width: 1280, height: 720 });
  const layout = layoutResolutions({ width: 3440, height: 1440 }, 1, 1080, 540);
  assert.deepEqual(layout.automatic, { width: 1280, height: 720 });
  assert.deepEqual(layout.options.at(-1), { width: 2560, height: 1440 });
  assert.equal(layout.selected, 1080);
});
