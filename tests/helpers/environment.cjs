const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const binary = path.join(root, 'resources', process.platform === 'win32' ? 'ffmpeg-win/bin/ffmpeg.exe' : process.platform === 'darwin' ? 'ffmpeg-mac/ffmpeg' : 'ffmpeg-linux/ffmpeg');
let userData;const profiles=[];
require('node:test').after(()=>{for(const directory of profiles)fs.rmSync(directory,{recursive:true,force:true});});
// Node-mode Electron has no app object. Supply only the profile/path API used by utilities.
// Every path is under a newly created temporary directory; never use the developer's profile.
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { app: { isPackaged: false, getPath: name => { if (name !== 'userData' || !userData) throw new Error('Unisolated app path'); return userData; } } } };
function profile(t) {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vapor-test-')); const directory = userData;
  profiles.push(directory); return directory;
}
async function server(t, handler) {
  const instance = http.createServer(handler);
  await new Promise((resolve, reject) => { instance.once('error', reject); instance.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { instance.close(resolve); instance.closeAllConnections(); }));
  return { instance, origin: `http://127.0.0.1:${instance.address().port}` };
}
function fixture(directory, seconds = 6, extension = '.mp4') {
  if (!fs.existsSync(binary)) throw new Error('Required bundled FFmpeg is missing: ' + binary);
  const filename = path.join(directory, 'fixture' + extension);
  const result = spawnSync(binary, ['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t',String(seconds),'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac',...(extension === '.mp4' ? ['-movflags','+faststart'] : []),'-y',filename], { timeout: 30000, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Fixture generation failed: ' + result.stderr);
  return filename;
}
module.exports = { root, binary, profile, server, fixture };
