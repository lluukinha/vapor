const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findFfmpeg, getFfmpegPath } = require('../dist-electron/util/ffmpeg');

test('FFmpeg discovery skips missing and unusable executables', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg test '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(findFfmpeg([dir]), null);
  const binary = getFfmpegPath();
  fs.writeFileSync(path.join(dir, path.basename(binary)), '#!/bin/sh\necho wrong-tool\n', { mode: 0o755 });
  assert.equal(findFfmpeg([dir]), null);
  assert.equal(findFfmpeg([dir, path.dirname(binary)]), binary);
});
