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

// Unix scripts must have LF line endings — strip \r in case this runs on Windows
function copyScript(src, dest) {
  const content = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.writeFileSync(dest, content, 'utf8');
}

const targets = [DIST];

for (const destDir of targets) {
  const label = path.relative(ROOT, destDir);

  // Copy the platform script
  const scriptDest = path.join(destDir, SCRIPT_FOR[PLATFORM]);
  if (PLATFORM !== 'win') {
    copyScript(scriptSrc, scriptDest);  // LF line endings for unix
    fs.chmodSync(scriptDest, 0o755);
  } else {
    fs.copyFileSync(scriptSrc, scriptDest);
  }
  if (PLATFORM === 'linux') {
    // Rename electron-builder's default output folder to my-tv
    const defaultUnpacked = path.join(destDir, 'my-tv');
    const unpacked        = path.join(destDir, 'my-tv');
    if (fs.existsSync(defaultUnpacked) && !fs.existsSync(unpacked)) {
      fs.renameSync(defaultUnpacked, unpacked);
      console.log('Renamed my-tv → my-tv');
    }

    // Script goes inside my-tv/ alongside the executable
    const scriptDest = path.join(unpacked, SCRIPT_FOR[PLATFORM]);
    copyScript(scriptSrc, scriptDest);
    fs.chmodSync(scriptDest, 0o755);
    console.log(`Copied ${SCRIPT_FOR[PLATFORM]} → dist/my-tv/`);

    // Artwork goes inside my-tv/ as well
    if (!fs.existsSync(artSrc)) {
      console.warn('steam-artwork/ not found — skipping artwork.');
    } else {
      const artDest = path.join(unpacked, 'steam-artwork');
      fs.mkdirSync(artDest, { recursive: true });
      for (const file of fs.readdirSync(artSrc)) {
        fs.copyFileSync(path.join(artSrc, file), path.join(artDest, file));
      }
      console.log(`Copied steam-artwork/ → dist/my-tv/steam-artwork/`);
    }

    // .desktop launcher: add to Steam  (%k = this .desktop file's path at runtime)
    const steamDesktop = [
      '[Desktop Entry]',
      'Version=1.0',
      'Type=Application',
      'Name=Add My-tv to Steam',
      'Comment=Add Vapor to your Steam library',
      'Exec=konsole --workdir /tmp --hold -e bash -c \'DIR=$(dirname "%k"); bash "$DIR/my-tv/add-to-steam.sh"\'',
      'Icon=steam',
      'Terminal=false',
      'Categories=Utility;',
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(destDir, 'Add My-tv to Steam.desktop'), steamDesktop, 'utf8');
    console.log(`Generated Add My-tv to Steam.desktop → dist/`);

    // .desktop launcher: launch Vapor directly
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
    fs.writeFileSync(path.join(destDir, 'Vapor.desktop'), appDesktop, 'utf8');
    console.log(`Generated Vapor.desktop → dist/`);

  } else {
    // Win / Mac: script and artwork alongside the executable
    console.log(`Copied ${SCRIPT_FOR[PLATFORM]} → ${label}/`);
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
}

console.log('Done.');
