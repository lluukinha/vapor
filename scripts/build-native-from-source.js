// Compiles better-sqlite3 and koffi from the source in their npm packages and replaces the
// prebuilt binaries, for distributions that require source builds. Linux only, works offline.
// Needs a C/C++ toolchain, Python, make and CMake. This changes node_modules: `npm ci` restores it.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const modules = path.join(__dirname, '..', 'node_modules');
const target = `${process.platform}-${process.arch}`;

function run(cwd, args) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Native build failed in ${cwd} (exit ${result.status})`);
}

/** Leaves the compiled file as the only binary in `directory`. */
function replaceBinaries(directory, built, relativeName) {
  const contents = fs.readFileSync(built);
  fs.rmSync(directory, { recursive: true, force: true });
  const destination = path.join(directory, relativeName);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, contents, { mode: 0o755 });
  console.log(`Built from source: ${path.relative(modules, destination)}`);
}

function buildSqlite() {
  const root = path.join(modules, 'better-sqlite3');
  // Use the headers installed with Node when present, so node-gyp does not download them.
  const nodeDir = path.dirname(path.dirname(process.execPath));
  const hasHeaders = fs.existsSync(path.join(nodeDir, 'include', 'node', 'node_api.h'));
  run(root, [path.join(modules, 'node-gyp', 'bin', 'node-gyp.js'), 'rebuild', '--release', '--force_build=1',
    ...(hasHeaders ? [`--nodedir=${nodeDir}`] : [])]);
  replaceBinaries(path.join(root, 'prebuilds'), path.join(root, 'build', 'Release', 'better_sqlite3.node'), `${target}.node`);
  fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
}

function buildKoffi() {
  const root = path.join(modules, 'koffi');
  const output = path.join(root, 'build', 'source');
  const platformPackage = path.join(modules, '@koromix', `koffi-${target}`);
  if (!fs.existsSync(platformPackage)) throw new Error(`Missing @koromix/koffi-${target}. Run npm install first.`);
  run(root, ['cnoke.cjs', 'build', '-P', '.', '-D', 'src/koffi', '-O', output, '--release']);
  const triplet = `${process.platform}_${process.arch}`;
  fs.rmSync(path.join(platformPackage, `musl_${process.arch}`), { recursive: true, force: true });
  replaceBinaries(path.join(platformPackage, triplet), path.join(output, 'koffi.node'), 'koffi.node');
  fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
}

if (process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) {
  throw new Error(`Source builds are supported on linux-x64 and linux-arm64, not ${target}`);
}
buildSqlite();
buildKoffi();
