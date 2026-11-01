const { spawnSync } = require('node:child_process');
const path = require('node:path');
const env = { ...process.env, XDG_CURRENT_DESKTOP: 'gamescope', GTK_IM_MODULE: 'Steam' };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(require('electron'), [path.join(__dirname, '../tests/text-input.e2e.cjs'), ...process.argv.slice(2)], { stdio: 'inherit', env });
process.exitCode = result.status ?? 1;
