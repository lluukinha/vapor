const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Database = require('better-sqlite3');
const { CatalogueWorker } = require('../dist-electron/util/catalogue-worker-client');

test('catalogue worker: paging, search, atomic refresh and episode/progress preservation', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'vapor-catalogue-test-'));
  const worker = new CatalogueWorker(directory);
  t.after(async()=>{ await worker.stop(); fs.rmSync(directory,{recursive:true,force:true}); });
  await worker.ready;
  assert.equal((await worker.call('get-settings')).language,'en','fresh installs have language settings');
  let streams = [
    {stream_id:1,name:'Alpha Star',category_id:'1',stream_icon:'',stream_type:'live'},
    {stream_id:2,name:'Beta',category_id:'1',stream_icon:'',stream_type:'live'},
  ];
  let movies = Array.from({length:420},(_,i)=>({stream_id:1000+i,name:`Movie ${String(i).padStart(4,'0')}`,category_id:'1',stream_icon:'',container_extension:'mp4'}));
  let modified = '1';
  let episodes = [1,2,3];
  let requests = 0;
  const server = http.createServer((req,res)=>{
    requests++;
    const action=new URL(req.url,'http://localhost').searchParams.get('action');
    const responses={
      get_live_categories:[{category_id:'1',category_name:'Live'}],
      get_vod_categories:[{category_id:'1',category_name:'Movies'}],
      get_series_categories:[{category_id:'1',category_name:'Shows'}],
      get_live_streams:streams,
      get_vod_streams:movies,
      get_series:[{series_id:10,name:'A Show',cover:'',category_id:'1',last_modified:modified}],
      get_series_info:{episodes:{1:episodes.map(n=>({id:200+n,title:`Episode ${n}`,season:1,episode_num:n,container_extension:'mp4',info:{duration_secs:100}}))}},
    };
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(responses[action]??{}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const host=`http://127.0.0.1:${server.address().port}`;
  const id=await worker.call('save-playlist',{name:'Fixture',host,url:host+'/get.php',login:'test',password:'test',isFile:false},null);
  assert.ok(id);
  const before=requests;
  assert.deepEqual(await worker.call('refresh-playlist',id),{success:false});
  assert.equal(requests,before,'a just-imported playlist is not fetched twice');
  const page=await worker.call('get-channel-page',id,'vod','Movies','',false,0,150);
  assert.equal(page.items.length,150); assert.equal(page.hasMore,true);
  const second=await worker.call('get-channel-page',id,'vod','Movies','',false,150,150);
  assert.equal(new Set([...page.items,...second.items].map(x=>x.id)).size,300);
  assert.equal(second.items[0].name,'Movie 0150');
  assert.equal((await worker.call('get-channel-page',id,'live','__search__','star',false,0,150)).items[0].name,'Alpha Star');
  assert.equal((await worker.call('get-channel-page',id,'live','__search__','',false,0,150)).items.length,0);
  const live=(await worker.call('get-channels',id,'live','Live'))[0];
  await worker.call('favourite-channel',live.id,true);
  await worker.call('block-channel',live.id,true);
  await worker.call('update-channel-current-time',live.id,45);
  const show=(await worker.call('get-channel-page',id,'series','Shows','',false,0,150)).items[0];
  assert.deepEqual(await worker.call('fetch-series-episodes',id,show.id),{success:true});
  let eps=await worker.call('get-show-episodes',id,'A Show');
  assert.equal(eps.length,3);
  await worker.call('update-channel-current-time',eps[1].id,37);
  const originalEpisodeId=eps[1].id;
  streams=streams.map(s=>s.stream_id===1?{...s,name:'Renamed Star'}:s);
  await worker.call('refresh-playlist',id,true);
  const refreshed=(await worker.call('get-channels',id,'live','Live')).find(c=>c.id===live.id);
  assert.equal(refreshed.name,'Renamed Star');
  assert.equal(refreshed.isFavourite,1); assert.equal(refreshed.isBlocked,1); assert.equal(refreshed.currentTime,45);
  eps=await worker.call('get-show-episodes',id,'A Show');
  assert.equal(eps[1].id,originalEpisodeId); assert.equal(eps[1].currentTime,37);
  assert.equal((await worker.call('get-series-info',id,'A Show')).episodesFetched,1);
  modified='2'; episodes=[2,3,4];
  await worker.call('refresh-playlist',id,true);
  assert.equal((await worker.call('get-series-info',id,'A Show')).episodesFetched,0);
  const representative=(await worker.call('get-channel-page',id,'series','Shows','',false,0,150)).items[0];
  await worker.call('fetch-series-episodes',id,representative.id);
  eps=await worker.call('get-show-episodes',id,'A Show');
  assert.deepEqual(eps.map(e=>e.episode),[2,3,4]);
  assert.equal(eps[0].id,originalEpisodeId); assert.equal(eps[0].currentTime,37);
  episodes=[];
  assert.deepEqual(await worker.call('fetch-series-episodes',id,eps[0].id),{success:false});
  assert.equal((await worker.call('get-show-episodes',id,'A Show')).length,3,'an empty provider response cannot erase cached episodes');
  const categories=await worker.call('get-categories',id,'live','star');
  assert.ok(categories.some(c=>c.name==='__search__'&&c.quantity===1));
  await worker.call('hide-channel',live.id,true);
  assert.equal((await worker.call('get-channel-page',id,'live','Live','',false,0,150)).items.length,1);
  assert.equal((await worker.call('get-channel-page',id,'live','Live','',true,0,150)).items.length,2);
  const now=Date.now();
  const xmlDate=ms=>new Date(ms).toISOString().replace(/[-:T]/g,'').slice(0,14)+' +0000';
  fs.writeFileSync(path.join(directory,`epg-${id}.xml`),`<tv><programme channel="fixture" start="${xmlDate(now-600000)}" stop="${xmlDate(now+600000)}"><title>Current programme</title></programme><programme channel="fixture" start="${xmlDate(now+600000)}" stop="${xmlDate(now+1800000)}"><title>Next programme</title></programme></tv>`);
  const epg=await worker.call('get-epg-programs',id,['fixture']);
  assert.equal(epg.fixture.current.title,'Current programme');
  assert.equal(epg.fixture.upcoming[0].title,'Next programme');
  assert.deepEqual(await worker.call('get-epg-programs',id,[]),{});
  await worker.call('delete-playlist',id);
  assert.equal((await worker.call('get-playlists')).length,0);
  const db=new Database(path.join(directory,'app.db'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM channels').get().n,0);
  db.prepare("INSERT INTO channels_search(channels_search) VALUES('integrity-check')").run();
  db.close();
});

test('a large import allows the main event loop to keep handling timers', async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vapor-responsive-test-'));
  const worker=new CatalogueWorker(directory);
  t.after(async()=>{await worker.stop();fs.rmSync(directory,{recursive:true,force:true});});
  await worker.ready;
  const m3u='#EXTM3U\n'+Array.from({length:20000},(_,i)=>`#EXTINF:-1 group-title="Movies",Movie ${i}\nhttps://example.invalid/${i}.mp4`).join('\n');
  let ticks=0;
  const timer=setInterval(()=>ticks++,1);
  try {
    const id=await worker.call('save-playlist',{name:'Large',isFile:true},m3u);
    assert.ok(id); assert.ok(ticks>1,'bulk database work did not block the caller event loop');
    assert.equal((await worker.call('get-home',id))[0].quantity,20000);
  } finally {clearInterval(timer);}
});
