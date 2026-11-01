const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { CatalogueWorker } = require('../dist-electron/util/catalogue-worker-client');

test('migrates a pre-worker database without losing channel IDs or user state',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vapor-migration-test-'));
  const db=new Database(path.join(directory,'app.db'));
  // Baseline tables before the performance indexes, search table and lastModified column.
  db.exec(`
    CREATE TABLE playlists(id INTEGER PRIMARY KEY,name TEXT,url TEXT,host TEXT,login TEXT,password TEXT,isFile INTEGER DEFAULT 0);
    CREATE TABLE settings(id INTEGER PRIMARY KEY,name TEXT,pin TEXT,defaultPlaylistId INTEGER,backgroundFile TEXT);
    CREATE TABLE channels(id INTEGER PRIMARY KEY,name TEXT,tvgId TEXT,tvgName TEXT,logo TEXT,category TEXT,url TEXT,type TEXT,show TEXT,season INTEGER,episode INTEGER,duration INTEGER,currentTime INTEGER DEFAULT 0,isBlocked INTEGER DEFAULT 0,isHidden INTEGER DEFAULT 0,isFavourite INTEGER DEFAULT 0,plot TEXT,thumbnail TEXT,playlistId INTEGER);
    CREATE TABLE series_info(id INTEGER PRIMARY KEY,playlistId INTEGER,seriesId INTEGER,name TEXT,cover TEXT,backdrop TEXT,plot TEXT,cast TEXT,director TEXT,genre TEXT,releaseDate TEXT,rating TEXT,episodesFetched INTEGER DEFAULT 0,UNIQUE(playlistId,seriesId));
    INSERT INTO playlists VALUES(1,'Existing','','','','',1);
    INSERT INTO settings VALUES(1,'Existing','1234',1,NULL);
    INSERT INTO channels(id,name,category,url,type,duration,currentTime,isFavourite,isBlocked,playlistId) VALUES(42,'Existing Star','Movies','https://example.invalid/42.mp4','vod',100,37,1,1,1);
  `);
  db.close();
  const worker=new CatalogueWorker(directory);
  t.after(async()=>{await worker.stop();fs.rmSync(directory,{recursive:true,force:true});});
  await worker.ready;
  const settings=await worker.call('get-settings');
  assert.equal(settings.language,'en');assert.equal(settings.pin,'1234');assert.equal(settings.defaultPlaylistId,1);
  const page=await worker.call('get-channel-page',1,'vod','Movies','star',false,0,150);
  assert.equal(page.items.length,1);assert.equal(page.items[0].id,42);
  assert.equal(page.items[0].currentTime,37);assert.equal(page.items[0].isFavourite,1);assert.equal(page.items[0].isBlocked,1);
});
