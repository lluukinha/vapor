const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {Worker}=require('node:worker_threads');
const {profile}=require('./helpers/environment.cjs');
for(const [name,now,early,late,tomorrow] of [
  ['spring DST day','2026-03-29T12:00:00+02:00','20260329003000 +0100','20260329233000 +0200','20260330003000 +0200'],
  ['autumn DST day','2026-10-25T12:00:00+01:00','20261025003000 +0200','20261025233000 +0100','20261026003000 +0100'],
])test('EPG day uses calendar boundaries on the '+name,async t=>{
  const directory=profile(t);const worker=new Worker(path.join(__dirname,'helpers/clock-worker.cjs'),{workerData:{dbDir:directory,now:Date.parse(now)},env:{...process.env,TZ:'Europe/Brussels'}});t.after(()=>worker.terminate());
  await new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('error',reject);});
  const xml='<tv>'+[[early,'Early &amp; news'],[late,'Late'],[tomorrow,'Tomorrow']].map(([date,title])=>`<programme channel="fixture" start="${date}" stop="${date.slice(0,10)}4500${date.slice(14)}"><title>${title}</title></programme>`).join('')+'</tv>';
  fs.writeFileSync(path.join(directory,'epg-1.xml'),xml);
  const call=(method,args)=>new Promise((resolve,reject)=>{worker.once('message',message=>message.error?reject(new Error(message.error)):resolve(message.result));worker.postMessage({id:1,method,args});});
  const programs=await call('get-epg-day',[1,'fixture']);assert.deepEqual(programs.map(p=>p.title),['Early & news','Late']);
  assert.equal(await call('get-epg-day',[1,'missing']),null);assert.equal(await call('get-epg-programs',[2,['fixture']]),null);
});
