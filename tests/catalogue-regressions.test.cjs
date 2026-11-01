const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { CatalogueWorker } = require('../dist-electron/util/catalogue-worker-client');
const { profile, server } = require('./helpers/environment.cjs');

test('stored ordering, favourites, hidden/locked categories, settings and history survive reopening',async t=>{
  const directory=profile(t);let worker=new CatalogueWorker(directory);await worker.ready;t.after(()=>worker.stop());
  const m3u='#EXTM3U\n'+Array.from({length:430},(_,i)=>`#EXTINF:-1 group-title="Live",Channel ${String(430-i).padStart(3,'0')}\nhttp://example.invalid/live/${i}.ts`).join('\n');
  const id=await worker.call('save-playlist',{name:'Fixture',isFile:true},m3u);const all=await worker.call('get-channels',id,'live','Live');
  const favIds=[all[0].id,all[200].id,all[400].id];for(const channelId of favIds)await worker.call('favourite-channel',channelId,true);
  async function pages(category,filter='',hidden=false){let rows=[],hasMore=true;while(hasMore){const page=await worker.call('get-channel-page',id,'live',category,filter,hidden,rows.length,150);rows.push(...page.items);hasMore=page.hasMore;}return rows;}
  await t.test('reverse-alphabetical input keeps its original order across page boundaries',async()=>{
    const rows=await pages('Live');assert.deepEqual(rows.map(r=>r.id),all.map(r=>r.id));assert.equal(new Set(rows.map(r=>r.id)).size,430);assert.equal(rows[0].name,'Channel 430');
    assert.deepEqual((await pages('__favourites__')).map(r=>r.id),favIds);assert.deepEqual((await pages('__search__','channel')).map(r=>r.id),all.map(r=>r.id));
  });
  await t.test('short/long searches and special characters preserve contains semantics',async()=>{
    for(const term of ['4','43','Channel 4','CHANNEL 4','no match',"'",'%']){const expected=all.filter(r=>term==='%'||r.name.toLowerCase().includes(term.toLowerCase()));assert.deepEqual((await pages('__search__',term)).map(r=>r.id),expected.map(r=>r.id));}
    assert.deepEqual(await pages('__search__',''),[]);
  });
  await t.test('category-level hide/lock and individual overrides persist',async()=>{
    await worker.call('hide-category',id,'live','Live',true);await worker.call('block-category',id,'live','Live',true);assert.equal((await pages('Live')).length,0);
    assert.equal((await pages('Live','',true)).length,430);let categories=await worker.call('get-categories',id,'live');assert.equal(categories.find(c=>c.name==='Live').isFullyLocked,1);assert.equal(categories.find(c=>c.name==='Live').isFullyHidden,1);
    await worker.call('hide-channel',all[0].id,false);await worker.call('block-channel',all[0].id,false);categories=await worker.call('get-categories',id,'live');assert.equal(categories.find(c=>c.name==='Live').isFullyLocked,0);assert.equal((await pages('Live')).length,1);
  });
  await t.test('settings, default playlist, flags, progress and duration survive worker restart',async()=>{
    await worker.call('update-settings','Name','5678','pt-BR');await worker.call('set-default-playlist',id);await worker.call('update-channel-duration',all[0].id,5400);await worker.call('update-channel-current-time',all[0].id,42.9);
    await worker.stop();worker=new CatalogueWorker(directory);await worker.ready;const settings=await worker.call('get-settings');assert.equal(settings.name,'Name');assert.equal(settings.pin,'5678');assert.equal(settings.language,'pt-BR');assert.equal(settings.defaultPlaylistId,id);
    const saved=(await worker.call('get-channels',id,'live','Live'))[0];assert.equal(saved.currentTime,42);assert.equal(saved.duration,5400);assert.equal(saved.isFavourite,1);
  });
});

test('failed/partial provider responses cannot erase a working catalogue; simultaneous refresh is shared',async t=>{
  const directory=profile(t);const worker=new CatalogueWorker(directory);await worker.ready;t.after(()=>worker.stop());let mode='ok',requests=0;
  const provider=await server(t,(req,res)=>{
    requests++;const action=new URL(req.url,'http://localhost').searchParams.get('action');
    if(mode==='refused'){res.writeHead(403);return res.end();}if(mode==='malformed'){res.writeHead(200);return res.end('{bad');}
    if(mode==='partial'&&action==='get_vod_streams'){res.writeHead(503);return res.end();}
    const responses={get_live_categories:[{category_id:'1',category_name:'Live'}],get_live_streams:mode==='empty'?[]:[{stream_id:1,name:'Zulu',category_id:'1'},{stream_id:2,name:'Alpha',category_id:'1'}],get_vod_categories:[],get_vod_streams:[],get_series_categories:[],get_series:[]};
    setTimeout(()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(responses[action]??{}));},20);
  });
  const id=await worker.call('save-playlist',{name:'Provider fixture',isFile:false,host:provider.origin,login:'test',password:'test',url:provider.origin+'/list'},null);
  const before=await worker.call('get-channels',id,'live','Live');assert.equal(before.length,2);
  for(const failure of ['partial','empty','malformed','refused'])await t.test(failure+' refresh preserves existing channel IDs',async()=>{mode=failure;assert.deepEqual(await worker.call('refresh-playlist',id,true),{success:false});assert.deepEqual(await worker.call('get-channels',id,'live','Live'),before);});
  await t.test('concurrent forced refreshes share one provider fetch',async()=>{mode='ok';const start=requests;const results=await Promise.all([worker.call('refresh-playlist',id,true),worker.call('refresh-playlist',id,true)]);assert.ok(results.every(r=>r.success));assert.equal(requests-start,6);});
  await t.test('invalid import adds no empty playlist',async()=>{const count=(await worker.call('get-playlists')).length;assert.equal(await worker.call('save-playlist',{name:'Bad file',isFile:true},'not a playlist'),null);assert.equal((await worker.call('get-playlists')).length,count);});
});
