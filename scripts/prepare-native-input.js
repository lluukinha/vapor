const fs = require('node:fs');
const path = require('node:path');

function prepareNativeInput(platform = process.platform, arch = process.arch) {
  const filename = platform === 'win32' ? 'SDL3.dll' : platform === 'darwin' ? 'libSDL3.0.dylib' : 'libSDL3.so.0';
  const destination = path.join(__dirname, '..', 'resources', 'native-input', `${platform}-${arch}`, filename);
  const candidates = [process.env.SDL3_LIBRARY_PATH, destination,
    ...(platform === 'linux' ? ['/usr/lib/libSDL3.so.0', `/usr/lib/${arch === 'arm64' ? 'aarch64' : 'x86_64'}-linux-gnu/libSDL3.so.0`]
      : platform === 'darwin' ? ['/opt/homebrew/lib/libSDL3.0.dylib', '/usr/local/lib/libSDL3.0.dylib'] : [])];
  // Never copy the host system library into a package for a different architecture.
  const source = candidates.find((candidate, index) => candidate && fs.existsSync(candidate)
    && (index < 2 || (platform === process.platform && arch === process.arch)));
  if (!source) throw new Error(`Supply SDL 3.4.10+ for ${platform}-${arch} using SDL3_LIBRARY_PATH before packaging. End users receive it bundled.`);
  if (platform === process.platform && arch === process.arch) {
    const library = require('koffi').load(source);
    const version = library.func('int SDL_GetVersion(void)')();
    if (version < 3004010) throw new Error(`SDL ${version} is too old; native input requires SDL 3.4.10+`);
    // Keep the library loaded until this build process exits: unloading shared dependencies
    // can be unsafe if another native module has already loaded them.
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (path.resolve(source) !== path.resolve(destination)) fs.copyFileSync(source, destination);
  fs.copyFileSync(path.join(__dirname, '..', 'third-party', 'SDL3-LICENSE.txt'), path.join(path.dirname(destination), 'SDL3-LICENSE.txt'));
  console.log(`Bundled native controller library: ${path.relative(path.join(__dirname, '..'), destination)}`);
  return destination;
}

module.exports = { prepareNativeInput };
if (require.main === module) prepareNativeInput();
