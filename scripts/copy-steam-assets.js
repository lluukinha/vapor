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

const scriptSrc = path.join(ROOT, SCRIPT_FOR[PLATFORM]);
const artSrc    = path.join(ROOT, 'steam-artwork');

// For Linux we deploy into two places:
//   dist/              → alongside the AppImage
//   dist/linux-unpacked/ → alongside the unpacked binary (faster on Steam Deck)
const targets = PLATFORM === 'linux'
  ? [DIST, path.join(DIST, 'linux-unpacked')].filter(d => fs.existsSync(d))
  : [DIST];

for (const destDir of targets) {
  const label = path.relative(ROOT, destDir);

  // Copy the platform script
  const scriptDest = path.join(destDir, SCRIPT_FOR[PLATFORM]);
  fs.copyFileSync(scriptSrc, scriptDest);
  if (PLATFORM !== 'win') fs.chmodSync(scriptDest, 0o755);
  console.log(`Copied ${SCRIPT_FOR[PLATFORM]} → ${label}/`);

  // Copy steam-artwork/ folder
  if (!fs.existsSync(artSrc)) {
    console.warn('steam-artwork/ not found — skipping artwork.');
  } else {
    const artDest = path.join(destDir, 'steam-artwork');
    fs.mkdirSync(artDest, { recursive: true });
    for (const file of fs.readdirSync(artSrc)) {
      fs.copyFileSync(path.join(artSrc, file), path.join(artDest, file));
    }
    console.log(`Copied steam-artwork/ → ${label}/steam-artwork/`);
  }
}

console.log('Done.');
