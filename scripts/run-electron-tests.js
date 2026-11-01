const { spawnSync } = require('node:child_process');
const path = require('node:path');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(require('electron'), [path.join(__dirname, '../tests/electron.e2e.cjs')], { stdio: 'inherit', env });
process.exitCode = result.status ?? 1;
