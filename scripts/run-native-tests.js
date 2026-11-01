const { spawnSync } = require('node:child_process');
const path = require('node:path');
// better-sqlite3 is compiled for Electron's ABI; run the suite in that same runtime.
const result = spawnSync(require('electron'), [path.join(__dirname, '../tests/native.cjs')], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exitCode = result.status ?? 1;
