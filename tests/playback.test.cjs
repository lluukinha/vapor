const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { profile, server, fixture } = require('./helpers/environment.cjs');
const { startProxy, proxyServer, killGlobalProcess, probeDuration } = require('../dist-electron/util/proxy-server');

test('real proxy: live/movie/radio output, duration, range serving and path boundaries', { timeout: 45000 }, async t => {
  const directory = profile(t); const movie = fixture(directory); const bytes = fs.readFileSync(movie);
  const requests = [];
  const provider = await server(t, (req, res) => { requests.push(req.url); res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length }); res.end(bytes); });
  const origin = await startProxy();
  t.after(async () => { await killGlobalProcess(); await new Promise(resolve => { proxyServer.close(resolve); proxyServer.closeAllConnections(); }); });
  await t.test('proxy requires the private session URL and rejects unrelated origins', async () => {
    assert.equal(proxyServer.address().address, '127.0.0.1');
    assert.equal((await fetch(new URL(origin).origin + '/stream')).status, 403);
    for (const Origin of ['https://example.invalid', 'http://localhost:4200']) {
      const response = await fetch(origin + '/stream', { headers: { Origin } });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
    const response = await fetch(origin + '/stream', { headers: { Origin: 'null' } });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('access-control-allow-origin'), 'null');
    assert.equal((await fetch(origin + '/radio-stream?url=file:///invalid')).status, 403);
    assert.equal(requests.length, 0);
  });
  await t.test('missing/forbidden sources fail without opening provider connections', async () => {
    assert.equal((await fetch(origin + '/stream')).status, 400);
    assert.equal((await fetch(origin + '/stream?url=' + encodeURIComponent(movie))).status, 403);
    assert.equal(requests.length, 0);
  });
  await t.test('live transcode produces fragmented MP4 without a separate probe', async () => {
    const before = requests.length;
    const response = await fetch(origin + '/stream?url=' + encodeURIComponent(provider.origin + '/live.ts'), { signal: AbortSignal.timeout(15000) });
    const body = Buffer.from(await response.arrayBuffer()); assert.equal(response.status, 200);
    assert.ok(body.includes(Buffer.from('ftyp'))); assert.ok(body.includes(Buffer.from('moof'))); assert.equal(requests.length - before, 1);
  });
  await t.test('duration probe returns full length and its cache avoids a second connection', async () => {
    const target = provider.origin + '/movie.mp4'; const duration = await probeDuration(target); assert.ok(Math.abs(duration - 6) < 0.2);
    const before = requests.length; assert.equal(await probeDuration(target), duration); assert.equal(requests.length, before);
    const response = await fetch(origin + '/duration?url=' + encodeURIComponent(target)); assert.equal((await response.json()).duration, duration);
  });
  await t.test('remote movie seeking returns a valid fragmented stream', async () => {
    const response = await fetch(origin + '/stream?url=' + encodeURIComponent(provider.origin + '/movie.mp4') + '&seek=2', { signal: AbortSignal.timeout(15000) });
    const body = Buffer.from(await response.arrayBuffer()); assert.equal(response.status, 200); assert.ok(body.includes(Buffer.from('moof')));
  });
  await t.test('radio uses MP3 output and one provider request', async () => {
    const before = requests.length; const response = await fetch(origin + '/radio-stream?url=' + encodeURIComponent(provider.origin + '/radio.ts'), { signal: AbortSignal.timeout(15000) });
    const body = Buffer.from(await response.arrayBuffer()); assert.equal(response.headers.get('content-type'), 'audio/mpeg'); assert.ok(body.length > 1000); assert.equal(requests.length - before, 1);
  });
  await t.test('local byte ranges, suffix ranges, HEAD and invalid ranges follow HTTP semantics', async () => {
    const file = path.join(directory, 'Downloads', 'movie.mp4'); fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, bytes);
    const url = origin + '/local-file?path=' + encodeURIComponent(file);
    for (const [range, start, end] of [['bytes=10-19',10,19],['bytes=-20',bytes.length-20,bytes.length-1],['bytes=20-',20,bytes.length-1]]) {
      const response = await fetch(url, { headers: { Range: range } }); assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${bytes.length}`); assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(start,end+1));
    }
    const head = await fetch(url, { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0); assert.equal(Number(head.headers.get('content-length')), bytes.length);
    assert.equal((await fetch(url, { headers: { Range: 'bytes=999999999-' } })).status, 416);
    assert.equal((await fetch(origin + '/local-file?path=' + encodeURIComponent(movie))).status, 404);
  });
  await t.test('background media is range served while traversal and unknown extensions are refused', async () => {
    fs.mkdirSync(path.join(directory, 'backgrounds')); fs.writeFileSync(path.join(directory, 'backgrounds', 'fixture.mp4'), bytes);
    const response = await fetch(origin + '/background?name=fixture.mp4', { headers: { Range: 'bytes=0-9' } }); assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 10);
    assert.equal((await fetch(origin + '/background?name=../fixture.mp4')).status, 404); assert.equal((await fetch(origin + '/background?name=secret.txt')).status, 415);
  });
  await t.test('a failed duration probe answers the request instead of hanging', async () => {
    const failed = await server(t, (_req,res) => { res.writeHead(403); res.end(); });
    const response = await fetch(origin + '/duration?url=' + encodeURIComponent(failed.origin + '/absent.mp4'), { signal: AbortSignal.timeout(12000) });
    assert.equal(response.status, 200); assert.equal((await response.json()).duration, 0);
  });
});
