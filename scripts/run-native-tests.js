const { spawnSync } = require('node:child_process');
const path = require('node:path');
// Exercise the app's Electron runtime and native Node-API binaries together.
const result = spawnSync(require('electron'), [path.join(__dirname, '../tests/native.cjs')], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exitCode = result.status ?? 1;
