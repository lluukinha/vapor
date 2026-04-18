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
  console.error('Usage: node copy-steam-assets.js <win|linux|mac>');
  process.exit(1);
}

if (!fs.existsSync(DIST)) {
  console.error('dist/ folder not found — run electron-builder first.');
  process.exit(1);
}

const scriptSrc = path.join(ROOT, SCRIPT_FOR[PLATFORM]);
const artSrc    = path.join(ROOT, 'steam-artwork');

// Unix scripts must have LF line endings — strip \r in case this runs on Windows
function copyScript(src, dest) {
  const content = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.writeFileSync(dest, content, 'utf8');
}

// Copy steam-artwork/ into a destination folder
function copyArtwork(destDir) {
  if (!fs.existsSync(artSrc)) {
    console.warn('steam-artwork/ not found — skipping artwork.');
    return;
  }
  const artDest = path.join(destDir, 'steam-artwork');
  fs.mkdirSync(artDest, { recursive: true });
  for (const file of fs.readdirSync(artSrc)) {
    fs.copyFileSync(path.join(artSrc, file), path.join(artDest, file));
  }
  console.log(`Copied steam-artwork/ → ${path.relative(ROOT, artDest)}/`);
}

// ─── Linux ───────────────────────────────────────────────────────────────────
if (PLATFORM === 'linux') {
  // electron-builder names the dir output differently per arch:
  //   linux-unpacked, linux-x64-unpacked, linux-arm64-unpacked, etc.
  // Find whichever one exists and rename it to my-tv.
  const unpacked = path.join(DIST, 'my-tv');

  if (!fs.existsSync(unpacked)) {
    const found = fs.readdirSync(DIST).find(e =>
      e.endsWith('-unpacked') && fs.statSync(path.join(DIST, e)).isDirectory()
    );
    if (!found) {
      console.error('ERROR: Could not find unpacked Linux build in dist/. Did electron-builder run?');
      process.exit(1);
    }
    fs.renameSync(path.join(DIST, found), unpacked);
    console.log(`Renamed ${found} → my-tv`);
  }

  // Script and artwork go inside my-tv/ alongside the executable
  copyScript(scriptSrc, path.join(unpacked, 'add-to-steam.sh'));
  fs.chmodSync(path.join(unpacked, 'add-to-steam.sh'), 0o755);
  console.log('Copied add-to-steam.sh → dist/my-tv/');

  copyArtwork(unpacked);

  // .desktop: Add My-tv to Steam
  const steamDesktop = [
    '[Desktop Entry]',
    'Version=1.0',
    'Type=Application',
    'Name=Add My-tv to Steam',
    'Comment=Add My-tv to your Steam library',
    'Exec=konsole --workdir /tmp --hold -e bash -c \'DIR=$(dirname "%k"); bash "$DIR/my-tv/add-to-steam.sh"\'',
    'Icon=steam',
    'Terminal=false',
    'Categories=Utility;',
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(DIST, 'Add My-tv to Steam.desktop'), steamDesktop, 'utf8');
  console.log('Generated Add My-tv to Steam.desktop → dist/');

  // .desktop: Launch My-tv directly
  const appDesktop = [
    '[Desktop Entry]',
    'Version=1.0',
    'Type=Application',
    'Name=My-tv',
    'Comment=IPTV Player',
    'Exec=bash -c \'DIR=$(dirname "%k"); chmod +x "$DIR/my-tv/my-tv" 2>/dev/null; exec "$DIR/my-tv/my-tv"\'',
    'Icon=steam',
    'Terminal=false',
    'Categories=AudioVideo;Video;',
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(DIST, 'My-tv.desktop'), appDesktop, 'utf8');
  console.log('Generated My-tv.desktop → dist/');

// ─── Windows / macOS ─────────────────────────────────────────────────────────
} else {
  const scriptDest = path.join(DIST, SCRIPT_FOR[PLATFORM]);
  if (PLATFORM !== 'win') {
    copyScript(scriptSrc, scriptDest);
    fs.chmodSync(scriptDest, 0o755);
  } else {
    fs.copyFileSync(scriptSrc, scriptDest);
  }
  console.log(`Copied ${SCRIPT_FOR[PLATFORM]} → dist/`);

  if (PLATFORM === 'mac') {
    for (const readme of ['README-mac.txt', 'IMPORTANTE-LEIA.txt']) {
      const src  = path.join(ROOT, readme);
      const dest = path.join(DIST, readme);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
        console.log(`Copied ${readme} → dist/`);
      } else {
        console.warn(`${readme} not found in repo root — skipping.`);
      }
    }
  }

  copyArtwork(DIST);
}

console.log('Done.');
