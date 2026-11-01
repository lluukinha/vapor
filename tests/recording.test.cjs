const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { profile, server, fixture, binary } = require('./helpers/environment.cjs');
const recording = require('../dist-electron/util/recording');
const { listDownloads } = require('../dist-electron/util/downloads');
const { killGlobalProcess } = require('../dist-electron/util/proxy-server');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,timeout=10000){const deadline=Date.now()+timeout;while(!predicate()){if(Date.now()>deadline)throw new Error('Recording did not settle');await delay(50);}}

test('recording: real capture, graceful finalization, guards and crash recovery', {timeout:45000}, async t=>{
  const directory=profile(t), movie=fixture(directory), children=new Set();
  const provider=await server(t,(req,res)=>{
    if(req.url==='/refused'){res.writeHead(403);return res.end();}
    const child=spawn(binary,['-hide_banner','-loglevel','error','-re','-stream_loop','-1','-i',movie,'-c','copy','-f','mpegts','pipe:1']);children.add(child);child.stderr.resume();child.on('close',()=>children.delete(child));
    res.writeHead(200,{'Content-Type':'video/mp2t'});child.stdout.pipe(res);res.on('close',()=>child.kill('SIGKILL'));
  });
  t.after(async()=>{if(recording.isRecording())await recording.stopRecording();for(const child of children)child.kill('SIGKILL');recording.onRecordingStateChange(null);});
  await t.test('refuses unsupported sources and insufficient disk space without recording',async()=>{
    assert.deepEqual(await recording.startRecording('Fixture','/local/file'),{ok:false,error:'unsupported'});
    const mock=t.mock.method(fs,'statfsSync',()=>({bavail:0,bsize:4096}));assert.deepEqual(await recording.startRecording('Fixture',provider.origin+'/live'),{ok:false,error:'lowDisk'});mock.mock.restore();assert.equal(recording.isRecording(),false);
  });
  await t.test('provider refusal clears state and never leaves an empty library entry',async()=>{
    const result=await recording.startRecording('Refused',provider.origin+'/refused');assert.equal(result.ok,false);assert.equal(recording.isRecording(),false);assert.equal((await listDownloads()).length,0);
  });
  await t.test('capture survives playback teardown and concurrent stop requests save one playable file',async()=>{
    const events=[];recording.onRecordingStateChange(state=>events.push(state));
    assert.equal((await recording.startRecording('Live / Fixture',provider.origin+'/live')).ok,true);assert.equal(recording.getRecordingState().recording,true);
    assert.deepEqual(await recording.startRecording('Second',provider.origin+'/live'),{ok:false,error:'busy'});await killGlobalProcess();assert.equal(recording.isRecording(),true);await delay(1000);
    const [first,second]=await Promise.all([recording.stopRecording(),recording.stopRecording()]);assert.equal(first.ok,true);assert.deepEqual(first,second);assert.equal(recording.isRecording(),false);
    const videos=(await listDownloads()).flatMap(f=>f.videos);assert.equal(videos.length,1);assert.ok(videos[0].duration>1);assert.equal(videos[0].currentTime,0);assert.ok(fs.statSync(videos[0].filePath).size>1000);assert.ok(events.some(e=>e.recording));assert.equal(events.at(-1).recording,false);
  });
  await t.test('a later provider disconnect finalizes captured media and reports its reason',async()=>{
    const events=[];recording.onRecordingStateChange(state=>events.push(state));assert.equal((await recording.startRecording('Ends',provider.origin+'/live')).ok,true);await delay(500);
    for(const child of children)child.kill('SIGKILL');await until(()=>!recording.isRecording());assert.ok(events.some(e=>e.reason==='streamEnded'));assert.equal((await listDownloads()).flatMap(f=>f.videos).length,2);
  });
  await t.test('recovers a real TS capture and parks invalid captures without losing their bytes',async()=>{
    const root=path.join(directory,'Downloads','Recovered');fs.mkdirSync(root);const ts=fixture(directory,3,'.ts');fs.copyFileSync(ts,path.join(root,'Crash-12-00-00.rec.ts'));fs.writeFileSync(path.join(root,'Bad-12-00-00.rec.ts'),'not media');
    await recording.recoverStrayRecordings();assert.equal(fs.existsSync(path.join(root,'Crash-12-00-00.rec.ts')),false);assert.ok(fs.existsSync(path.join(root,'Crash-12-00-00.mp4')));assert.equal(fs.readFileSync(path.join(root,'Bad-12-00-00.failed.ts'),'utf8'),'not media');
    await recording.recoverStrayRecordings();assert.equal(fs.readdirSync(root).filter(n=>n.endsWith('.mp4')).length,1);
  });
  await t.test('stopping with no recording returns a predictable result',async()=>assert.deepEqual(await recording.stopRecording(),{ok:false,error:'notRecording'}));
});
