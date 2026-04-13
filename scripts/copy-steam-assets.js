const fs   = require('fs');
const path = require('path');

const PLATFORM = process.argv[2]; // 'win' | 'linux' | 'mac'
const ROOT     = path.join(__dirname, '..');
const DIST     = path.join(ROOT, 'dist');

const SCRIPT_FOR = {
  win:   'add-to-steam.bat',
  linux: 'add-to-steam.sh',
  mac:   'add-to-steam.command',
};

if (!SCRIPT_FOR[PLATFORM]) {
  console.error(`Usage: node copy-steam-assets.js <win|linux|mac>`);
  process.exit(1);
}

if (!fs.existsSync(DIST)) {
  console.error(`dist/ folder not found — run electron-builder first.`);
  process.exit(1);
}

// Copy the platform script
const scriptSrc  = path.join(ROOT, SCRIPT_FOR[PLATFORM]);
const scriptDest = path.join(DIST, SCRIPT_FOR[PLATFORM]);
fs.copyFileSync(scriptSrc, scriptDest);
// Make it executable on Linux / macOS
if (PLATFORM !== 'win') fs.chmodSync(scriptDest, 0o755);
console.log(`Copied ${SCRIPT_FOR[PLATFORM]} → dist/`);

// Copy steam-artwork/ folder
const artSrc  = path.join(ROOT, 'steam-artwork');
const artDest = path.join(DIST, 'steam-artwork');

if (!fs.existsSync(artSrc)) {
  console.warn('steam-artwork/ not found — skipping artwork.');
} else {
  fs.mkdirSync(artDest, { recursive: true });
  for (const file of fs.readdirSync(artSrc)) {
    fs.copyFileSync(path.join(artSrc, file), path.join(artDest, file));
    console.log(`Copied steam-artwork/${file} → dist/steam-artwork/`);
  }
}

console.log('Done.');
