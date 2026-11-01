const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { profile, server, fixture } = require('./helpers/environment.cjs');
const downloads = require('../dist-electron/util/downloads');
const { readMediaHeader } = require('../dist-electron/util/media-header');

test('download library: filesystem metadata, folder deletion boundaries and startup cleanup', async t => {
  const directory = profile(t), root = path.join(directory, 'Downloads'); fs.mkdirSync(root);
  const make = (folder, name = 'Movie.mp4') => { const dir = path.join(root,folder); fs.mkdirSync(dir,{recursive:true}); const file = path.join(dir,name); fs.writeFileSync(file,Buffer.from('fixture')); return file; };
  await t.test('named folders precede newest-first date folders and partials are excluded', async () => {
    make('Zulu'); make('Alpha'); make('2026-01-01'); make('2026-02-01'); make('', 'Root.mp4'); make('Alpha','partial.mp4.part');
    const list = await downloads.listDownloads(); assert.deepEqual(list.map(f=>f.name),['','Alpha','Zulu','2026-02-01','2026-01-01']); assert.equal(await downloads.countDownloads(),5);
  });
  await t.test('resume metadata survives reopening and malformed sidecars have a fallback', async () => {
    const file = path.join(root,'Alpha','Movie.mp4'); downloads.saveDownloadProgress(file,42.9,120);
    const video = (await downloads.listDownloads()).find(f=>f.name==='Alpha').videos[0]; assert.equal(video.currentTime,42); assert.equal(video.duration,120);
    fs.writeFileSync(file.replace(/\.mp4$/,'.json'),'{bad'); assert.equal((await downloads.listDownloads()).find(f=>f.name==='Alpha').videos.length,1);
  });
  await t.test('file deletion removes its sidecar/poster and empty folder', () => {
    const file=make('Delete'); fs.writeFileSync(path.join(root,'Delete','poster.jpg'),'poster'); downloads.writeSidecar(file,{name:'Fixture',fileName:'Movie.mp4',poster:'poster.jpg',duration:120,currentTime:0});
    assert.equal(downloads.deleteDownload(file),true); assert.equal(fs.existsSync(path.dirname(file)),false);
    const outside=path.join(directory,'keep.mp4');fs.writeFileSync(outside,'keep'); assert.equal(downloads.deleteDownload(outside),false);assert.equal(fs.readFileSync(outside,'utf8'),'keep');
  });
  await t.test('folder deletion rejects root, traversal, absolute paths, files and symlinks', async () => {
    const outside=path.join(directory,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'keep'),'keep');
    if(process.platform!=='win32')fs.symlinkSync(outside,path.join(root,'linked'),'dir');
    for(const name of ['', '.', '..', '../outside', outside, 'Alpha/Movie.mp4', 'missing', 'linked'])assert.equal(await downloads.deleteDownloadFolder(name),false,name);
    assert.equal(fs.readFileSync(path.join(outside,'keep'),'utf8'),'keep');
  });
  await t.test('folder deletion removes all children and repeated deletion fails safely', async () => {
    make('Delete all');make('Delete all','Second.mkv');assert.equal(await downloads.deleteDownloadFolder('Delete all'),true);assert.equal(fs.existsSync(path.join(root,'Delete all')),false);assert.equal(await downloads.deleteDownloadFolder('Delete all'),false);
  });
  await t.test('startup cleanup removes partial downloads while preserving interrupted recordings', () => {
    const partial=make('Cleanup','Movie.mp4.part'),capture=make('Cleanup','Channel.rec.ts');downloads.cleanupPartials();assert.equal(fs.existsSync(partial),false);assert.equal(fs.existsSync(capture),true);
  });
});

test('real downloads: redirects, duplicates, cancellation, fallback and failed items', {timeout:45000}, async t => {
  const directory=profile(t), media=fixture(directory), bytes=fs.readFileSync(media); let slowStarted;
  const slowReady=()=>new Promise(resolve=>slowStarted=resolve); let failRaw=false;
  const provider=await server(t,(req,res)=>{
    if(req.url==='/redirect'){res.writeHead(302,{Location:'/movie.mp4'});return res.end();}
    if(req.url==='/slow.mp4'){res.writeHead(200,{'Content-Type':'video/mp4'});res.write(bytes.subarray(0,100));slowStarted?.();return;}
    if(req.url==='/fail.mp4'){res.writeHead(403);return res.end();}
    if(failRaw){failRaw=false;res.writeHead(403);return res.end();}
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':bytes.length});res.end(bytes);
  });
  const item=(name,url='/movie.mp4')=>({url:provider.origin+url,fileName:name,folder:'Fixture show',meta:{name,duration:6}});
  await t.test('downloads through redirects, reports progress and skips existing files',async()=>{
    const progress=[];const result=await downloads.startDownload([item('Episode','/redirect')],p=>progress.push(p));assert.equal(result.completed.length,1);assert.ok(progress.some(p=>p.percent===100));assert.equal(downloads.isDownloading(),false);
    const list=await downloads.listDownloads();assert.equal(list[0].videos[0].duration,6);assert.equal(readMediaHeader(list[0].videos[0].filePath).directPlay,true);
    const repeat=await downloads.startDownload([item('Episode')],()=>{});assert.deepEqual(repeat.skipped,['Episode']);
  });
  await t.test('cancels an active transfer, refuses folder deletion and cleans incomplete files',async()=>{
    const ready=slowReady();const pending=downloads.startDownload([item('Slow','/slow.mp4')],()=>{});await ready;assert.equal(downloads.isDownloading(),true);assert.equal(await downloads.deleteDownloadFolder('Fixture show'),false);
    downloads.cancelDownload();const result=await pending;assert.equal(result.cancelled,true);assert.equal(downloads.isDownloading(),false);assert.ok(!fs.readdirSync(path.join(directory,'Downloads','Fixture show')).some(n=>n.endsWith('.part')));
  });
  await t.test('falls back to an FFmpeg remux when the raw request is refused',async()=>{
    failRaw=true;const modes=[];const result=await downloads.startDownload([item('Fallback')],p=>modes.push(p.mode));failRaw=false;
    assert.equal(result.completed.length,1);assert.ok(result.completed[0].endsWith('.mkv'));assert.ok(modes.includes('remux'));
  });
  await t.test('records a failed item and still finishes the rest of the batch',async()=>{
    const result=await downloads.startDownload([item('Refused','/fail.mp4'),item('After failure')],()=>{});assert.deepEqual(result.failed,['Refused']);assert.equal(result.completed.length,1);assert.equal(downloads.isDownloading(),false);
  });
});
