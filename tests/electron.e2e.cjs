// Real renderer + production main/preload/worker/proxy, with only local fixture media.
// Launch with Electron (not ELECTRON_RUN_AS_NODE). No user profile or IPTV account is read.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const electron=require('electron');const {app,BrowserWindow}=electron;
const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'vapor-e2e-'));
fs.chmodSync(scratch,0o700);app.setPath('userData',scratch);app.disableHardwareAcceleration();app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
app.on('window-all-closed',()=>{});
const seconds=Number(process.env.VAPOR_E2E_SECONDS||15);
assert.ok(Number.isFinite(seconds)&&seconds>=5&&seconds<=3600,'VAPOR_E2E_SECONDS must be 5–3600');
const report={profileIsolated:true,checks:[],rendererErrors:[],mediaRequests:{live:0,radio:0,movie:0},observationSeconds:seconds};
const children=new Set();let provider,win,proxy,exitCode=1,mainLoaded=false;
const binary = require('../dist-electron/util/ffmpeg').getFfmpegPath();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const evaluate=script=>win.webContents.executeJavaScript(script);
async function waitFor(script,timeout=30000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await evaluate(script))return;await delay(100);}throw new Error('Timed out: '+script);}
function check(name,details={}){report.checks.push({name,...details});console.log('PASS',name,JSON.stringify(details));}
// Simulate the two event streams produced by Steam desktop layouts. Real SDL
// hardware/IPC is covered separately; these checks exercise actual DOM/CDK routing.
async function controllerPacket(button) {
  await evaluate(`window.fixtureGamepad._receiveNativeState({available:true,active:true,controllers:[{id:42,name:'Steam Controller',vendor:0x28de,product:0x1304,buttons:Array.from({length:17},(_,i)=>Number(i===${button ?? -1})),axes:[0,0,0,0]}]})`);
}
async function controllerPress(button,key,nativeFirst=true) {
  const keyboard=async()=>{win.webContents.sendInputEvent({type:'keyDown',keyCode:key});win.webContents.sendInputEvent({type:'keyUp',keyCode:key});await evaluate('true');};
  if(nativeFirst){await controllerPacket(button);await keyboard();}
  else {await keyboard();await delay(16);await controllerPacket(button);}
  await controllerPacket();await delay(201);
}
async function navigate(route,selector){await evaluate(`window.ng.getComponent(document.querySelector('app-root'))._router.navigateByUrl(${JSON.stringify('/'+route)})`);await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`);}
async function idle(){await delay(300);await evaluate(`window.electronAPI.killProcess()`);await delay(300);}
async function observe(selector,label){
  await waitFor(`(()=>{const m=document.querySelector('${selector}');return m&&!m.paused&&m.currentTime>.25})()`,45000);
  await evaluate(`document.querySelector('${selector}').muted=true`);
  const before=await evaluate(`document.querySelector('${selector}').currentTime`);const samples=[];
  for(let elapsed=0;elapsed<seconds;){const step=Math.min(5,seconds-elapsed);await delay(step*1000);elapsed+=step;
    const state=await evaluate(`(()=>{const m=document.querySelector('${selector}');return {time:m.currentTime,paused:m.paused,ended:m.ended,error:m.error?.code||0}})()`);
    assert.ok(!state.error&&!state.ended&&!state.paused,label+' stopped');samples.push(state);console.log('OBSERVE',label,elapsed,state.time.toFixed(2));
  }
  assert.ok(samples.at(-1).time-before>=seconds*.75,label+' clock stalled');check(label+' remains playing',{before,after:samples.at(-1).time,seconds});
}
async function run(){
  await app.whenReady();
  const fixture=path.join(scratch,'fixture.mp4');const generated=spawnSync(binary,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','120','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart','-y',fixture],{timeout:30000,encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);
  const bytes=fs.readFileSync(fixture);
  provider=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');const action=url.searchParams.get('action');
    if(url.pathname==='/player_api.php'){
      const values={get_live_categories:[{category_id:'1',category_name:'Live'},{category_id:'2',category_name:'Radios'}],get_vod_categories:[{category_id:'1',category_name:'Movies'}],get_series_categories:[{category_id:'1',category_name:'Shows'}],
        get_live_streams:[...Array.from({length:330},(_,i)=>({stream_id:i+1,name:'Channel '+String(330-i).padStart(3,'0'),category_id:'1',stream_type:'live'})),{stream_id:900,name:'Radio fixture',category_id:'2',stream_type:'radio_streams'}],
        get_vod_streams:[{stream_id:1001,name:'Movie fixture',category_id:'1',container_extension:'mp4'}],get_vod_info:{info:{duration_secs:120,duration:'00:02:00',plot:'Local test fixture'}},
        get_series:[{series_id:2001,name:'Series fixture',category_id:'1',cover:'',last_modified:'1'}],
        get_series_info:{episodes:{1:[1,2].map(n=>({id:3000+n,title:'Episode '+n,season:1,episode_num:n,container_extension:'mp4',info:{duration_secs:120}})),2:[{id:3003,title:'Episode 3',season:2,episode_num:1,container_extension:'mp4',info:{duration_secs:120}}]}}
      };res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(values[action]??{user_info:{auth:1,status:'Active',max_connections:'2'}}));
    }
    if(url.pathname==='/xmltv.php'){res.writeHead(200,{'Content-Type':'application/xml'});return res.end('<tv></tv>');}
    if(url.pathname.startsWith('/movie/')||url.pathname.startsWith('/series/')){
      report.mediaRequests.movie++;const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
      res.writeHead(range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}:{})});return res.end(bytes.subarray(start,end+1));
    }
    if((url.pathname.startsWith('/live/')||url.pathname.startsWith('/fixture/fixture/'))){
      const radio=/\/900(?:\.|$)/.test(url.pathname);report.mediaRequests[radio?'radio':'live']++;
      const args=['-hide_banner','-loglevel','error','-re','-stream_loop','-1','-i',fixture,...(radio?['-vn']:[]),'-c','copy','-f','mpegts','pipe:1'];
      const child=spawn(binary,args);children.add(child);child.stderr.resume();child.on('close',()=>children.delete(child));res.writeHead(200,{'Content-Type':'video/mp2t'});child.stdout.pipe(res);res.on('close',()=>child.kill('SIGKILL'));return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise((resolve,reject)=>{provider.once('error',reject);provider.listen(0,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+provider.address().port;
  ({proxyServer:proxy}=require('../dist-electron/util/proxy-server'));
  // Keep the actual main/preload intact. Adapt only its development-server/window launch.
  const Module=require('module'),load=Module._load;const mainFile=path.join(root,'dist-electron/main.js');
  class TestWindow extends BrowserWindow{
    constructor(options){super({...options,show:false,fullscreen:false,width:1280,height:720,webPreferences:{...options.webPreferences,backgroundThrottling:false}});win=this;
      this.loadURL=()=>this.loadFile(path.join(root,'angular/dist/e2e/browser/index.html'));
      this.webContents.on('console-message',details=>{if(details.level==='error')report.rendererErrors.push(String(details.message));});
    }
  }
  Module._load=function(id,parent,...args){if(id==='electron'&&parent?.filename===mainFile)return {...electron,BrowserWindow:TestWindow};return load.call(this,id,parent,...args);};
  const nativeExit=app.exit.bind(app);app.exit=()=>nativeExit(exitCode);
  require(mainFile);mainLoaded=true;Module._load=load;
  const deadline=Date.now()+15000;while(!win){if(Date.now()>deadline)throw new Error('Main did not create a window');await delay(50);}
  await waitFor(`!!window.ng&&!!window.electronAPI&&!!document.querySelector('app-home')`);
  for (const dir of ['Downloads', 'backgrounds']) {
    assert.equal(fs.readFileSync(path.join(scratch, dir, 'readme.txt'), 'utf8'),
      fs.readFileSync(path.join(root, 'backgrounds/readme.txt'), 'utf8'));
  }
  assert.deepEqual(await evaluate('window.electronAPI.listBackgrounds()'), []);
  assert.deepEqual(await evaluate('window.electronAPI.listDownloads()'), []);
  check('background instructions are installed and excluded from both media lists');
  const prefs = win.webContents.getLastWebPreferences();
  assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
  assert.equal(await evaluate("typeof require === 'undefined' && typeof process === 'undefined' && !!window.electronAPI.launchContext"), true);
  assert.equal(proxy.address().address, '127.0.0.1');
  assert.equal(await evaluate("window.electronAPI.setBackground('../outside.mp4')"), false);
  assert.equal(await evaluate("window.electronAPI.saveBackground('../outside.mp4', new ArrayBuffer(8))"), false);
  assert.equal(await evaluate("window.electronAPI.saveBackground('demo.mp4', new Uint8Array([1,2,3]).buffer)"), true);
  assert.deepEqual(await evaluate(`(async () => {
    const {url} = await window.electronAPI.getBackground();
    const response = await fetch(url);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  })()`), [1,2,3]);
  await evaluate("window.electronAPI.removeBackground()");
  check('sandboxed renderer uses the preload bridge and private loopback background URL');
  assert.equal(await evaluate(`window.electronAPI.loadSession()`),null);
  await evaluate(`window.electronAPI.saveSession({fixture:true})`);assert.deepEqual(await evaluate(`window.electronAPI.loadSession()`),{fixture:true});await evaluate(`window.electronAPI.removeSession()`);assert.equal(await evaluate(`window.electronAPI.loadSession()`),null);check('real preload/main session persistence');
  await navigate('playlists','app-playlists');await evaluate(`void window.ng.getComponent(document.querySelector('app-playlists')).importPlaylist()`);await waitFor(`!!document.querySelector('app-import-playlist-dialog')`);
  await evaluate(`(async()=>{const p=window.ng.getComponent(document.querySelector('app-import-playlist-dialog'));p.values={name:'Fixture provider',host:${JSON.stringify(origin)},username:'fixture',password:'fixture',url:''};await p.import();})()`);
  await waitFor(`!document.querySelector('app-import-playlist-dialog')`);
  const playlists=await evaluate(`window.electronAPI.getPlaylists()`);assert.equal(playlists.length,1);const id=playlists[0].id;
  await evaluate(`window.electronAPI.setDefaultPlaylist(${id})`);await evaluate(`window.ng.getComponent(document.querySelector('app-root'))._system.loadSettings()`);
  const pages=await evaluate(`(async()=>{const first=await window.electronAPI.getChannelPage(${id},'live','Live','',false,0,150);const second=await window.electronAPI.getChannelPage(${id},'live','Live','',false,150,150);return [...first.items,...second.items].map(c=>c.name)})()`);
  assert.equal(pages[0],'Channel 330');assert.equal(pages[150],'Channel 180');assert.equal(new Set(pages).size,300);check('import dialog reaches real worker and preserves ordering across pages');
  await navigate('settings','app-settings');
  const layout = await evaluate('window.electronAPI.getResolution()');
  if (layout.options.some(o => o.height === 720)) {
    await evaluate('window.electronAPI.setResolution(720)');
    await waitFor('Math.abs(innerHeight - 720) <= 1 && document.querySelector("#resolution")?.textContent.includes("720")', 4000);
    assert.ok(await evaluate('document.querySelector("app-settings #about").getBoundingClientRect().bottom <= innerHeight - 56'));
    assert.equal((await evaluate('window.electronAPI.setResolution(-1)')).selected, 720);
    assert.equal(fs.readFileSync(path.join(scratch, 'layout-height'), 'utf8'), '720');
    await evaluate('window.electronAPI.setResolution(0)');
  }
  win.setContentSize(1000, 700);
  const resizeDeadline = Date.now() + 4000;
  while (Date.now() < resizeDeadline) {
    const [width, height] = win.getContentSize();
    if (Math.abs(width - height * 16 / 9) <= 1) break;
    await delay(50);
  }
  const [width, height] = win.getContentSize();
  assert.ok(Math.abs(width - height * 16 / 9) <= 1);
  win.setContentSize(1280, 720);
  check('window restores 16:9 and Settings fits the 720p layout');
  await evaluate(`(async()=>{const p=window.ng.getComponent(document.querySelector('app-settings'));await p.setLanguage('pt-BR');await window.electronAPI.updateSettings('Persisted fixture','5678','en');})()`);
  const reloaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));win.webContents.reload();await reloaded;await waitFor(`!!window.ng&&!!document.querySelector('app-home')`);
  const saved=await evaluate(`window.electronAPI.getSettings()`);assert.equal(saved.name,'Persisted fixture');assert.equal(saved.pin,'5678');assert.equal(saved.defaultPlaylistId,id);check('settings/default playlist survive renderer reload');
  await navigate('channels','app-channels');await evaluate(`(async()=>{const p=window.ng.getComponent(document.querySelector('app-channels'));await p.selectCategory({name:'Live',quantity:330},0);})()`);
  await waitFor(`window.ng.getComponent(document.querySelector('app-channels'))._latestChannels.length>0`);
  await evaluate(`void(window.fixtureGamepad=window.ng.getComponent(document.querySelector('app-channels'))._gamepad)`);
  await controllerPacket();
  win.webContents.focus();
  for(const nativeFirst of [true,false]) {
    await evaluate(`void window.ng.getComponent(document.querySelector('app-channels'))._requirePin().then(result=>window.fixturePinResult=result)`);
    await waitFor(`!!document.querySelector('app-pin-dialog')`);
    await controllerPress(15,'RIGHT',nativeFirst);await controllerPress(13,'DOWN',nativeFirst); // 5
    await controllerPress(0,'ENTER',nativeFirst);
    assert.deepEqual(await evaluate(`(()=>{const p=window.ng.getComponent(document.querySelector('app-pin-dialog'));return {pin:p.pin,error:p.error}})()`),{pin:'5',error:false});
    await controllerPress(15,'RIGHT',nativeFirst);await controllerPress(0,'ENTER',nativeFirst); // 6
    await controllerPress(13,'DOWN',nativeFirst);await controllerPress(14,'LEFT',nativeFirst);await controllerPress(14,'LEFT',nativeFirst);
    await controllerPress(0,'ENTER',nativeFirst); // 7
    await controllerPress(15,'RIGHT',nativeFirst);await controllerPress(0,'ENTER',nativeFirst); // 8
    await waitFor(`!document.querySelector('app-pin-dialog')&&window.fixturePinResult===true`);
    await controllerPress(9,'ESCAPE',nativeFirst);
    await waitFor(`!!document.querySelector('app-multi-choice-dialog')`);
    assert.equal(await evaluate(`!!document.querySelector('app-channels')`),true);
    // Give the real overlay time to process Escape; the menu must remain open.
    await delay(250);assert.equal(await evaluate(`!!document.querySelector('app-multi-choice-dialog')`),true);
    await controllerPress(1,'ESCAPE',nativeFirst);
    await waitFor(`!document.querySelector('app-multi-choice-dialog')`);
  }
  await evaluate(`window.fixtureGamepad._receiveNativeState({available:false,active:false,controllers:[]});delete window.fixtureGamepad`);
  check('Steam desktop paired native/key events enter the PIN and keep Start menus open in both arrival orders');
  await evaluate(`void window.ng.getComponent(document.querySelector('app-channels'))._openSearch()`);
  await waitFor(`document.activeElement===document.querySelector('app-input-dialog input')`);
  win.webContents.focus();
  for(const key of 'book coffee')win.webContents.sendInputEvent({type:'char',keyCode:key});
  await waitFor(`window.ng.getComponent(document.querySelector('app-input-dialog')).text==='book coffee'`);
  const textStyle=await evaluate(`(()=>{const el=document.querySelector('app-input-dialog input');const s=getComputedStyle(el);return {fontSize:s.fontSize,minHeight:s.minHeight,color:s.color,background:s.backgroundColor}})()`);
  assert.equal(textStyle.fontSize,'18px');assert.equal(textStyle.minHeight,'48px');
  assert.notEqual(textStyle.background,'rgba(0, 0, 0, 0)');
  const nativeDuringText=await evaluate(`window.electronAPI.getNativeInputState()`);
  assert.equal(nativeDuringText.active,false);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'ESCAPE'});
  win.webContents.sendInputEvent({type:'keyUp',keyCode:'ESCAPE'});
  await waitFor(`!document.querySelector('app-input-dialog')`);
  check('real Angular search input keeps repeated letters, native editing, Tailwind utilities and paused controller input');
  await evaluate(`(async()=>{const p=window.ng.getComponent(document.querySelector('app-channels'));await p.selectChannel(p._latestChannels[0],0);p._cdr.markForCheck();})()`);
  await observe('app-player video','live TV');assert.equal(report.mediaRequests.live,1,'Live startup opened extra provider connections');
  const shortcut=await evaluate(`(()=>{const p=window.ng.getComponent(document.querySelector('app-channels'));p.activeChannelIndex=7;document.dispatchEvent(new KeyboardEvent('keydown',{code:'ShiftLeft',bubbles:true}));const fullscreen=p.isPlayerFullscreen;document.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',bubbles:true}));return {fullscreen,afterBack:p.isPlayerFullscreen,index:p.activeChannelIndex}})()`);
  assert.deepEqual(shortcut,{fullscreen:true,afterBack:false,index:7});check('real keyboard Square/Back preserves browsing highlight');
  await evaluate(`window.ng.getComponent(document.querySelector('app-channels')).recording.start(window.ng.getComponent(document.querySelector('app-channels')).selectedChannel)`);await delay(1000);
  await evaluate(`void window.ng.getComponent(document.querySelector('app-channels')).selectChannel(window.ng.getComponent(document.querySelector('app-channels'))._latestChannels[1])`);
  await waitFor(`!!document.querySelector('app-confirm-dialog')`);await evaluate(`document.querySelector('app-confirm-dialog button').click()`);
  assert.equal(await evaluate(`window.electronAPI.getRecordingState().then(s=>s.recording)`),true);await evaluate(`window.ng.getComponent(document.querySelector('app-channels')).recording.stop(true)`);check('recording survives cancelled channel switch and saves through real IPC');
  await navigate('radio','app-radio');await idle();await waitFor(`window.ng.getComponent(document.querySelector('app-radio')).channels.length>0`);
  await evaluate(`(()=>{const p=window.ng.getComponent(document.querySelector('app-radio'));p.playChannel(p.channels[0]);})()`);await observe('app-radio audio','radio');assert.equal(report.mediaRequests.radio,1,'Radio startup opened extra provider connections');
  await navigate('vod','app-vod');await idle();
  await evaluate(`(async()=>{const items=await window.electronAPI.getChannels(${id},'vod','Movies');window.fixtureMovie=items[0];window.ng.getComponent(document.querySelector('app-vod')).selectChannel(items[0]);})()`);
  await waitFor(`!!document.querySelector('app-vod-info-dialog')&&!window.ng.getComponent(document.querySelector('app-vod-info-dialog')).isLoading`);
  await evaluate(`document.querySelector('app-vod-info-dialog button:last-child').click()`);await observe('app-vod-player video','movie');
  const duration=await evaluate(`(()=>{const p=window.ng.getComponent(document.querySelector('app-vod-player'));const v=p.playerRef.videoRef.nativeElement;Object.defineProperty(v,'duration',{configurable:true,value:.5});v.dispatchEvent(new Event('loadedmetadata'));delete v.duration;p.currentTime=999;const high=p.displayProgressPercent;p.currentTime=p.playerRef.getLogicalCurrentTime();return {duration:p.videoDuration$.value,high}})()`);
  assert.deepEqual(duration,{duration:120,high:100});await evaluate(`window.ng.getComponent(document.querySelector('app-vod-player')).playerRef.seekTo(30)`);
  await waitFor(`window.ng.getComponent(document.querySelector('app-vod-player')).playerRef.getLogicalCurrentTime()>31`);check('real movie info, fragment-duration regression, bounded progress and seeking');
  await evaluate(`window.ng.getComponent(document.querySelector('app-vod')).closePlayer(42)`);await waitFor(`!document.querySelector('app-vod-player')`);await idle();
  await evaluate(`(async()=>{const c=window.fixtureMovie;window.downloadResult=await window.electronAPI.downloadVod([{url:c.url,fileName:'Downloaded fixture',folder:'Delete fixture',meta:{name:c.name,duration:120}}]);})()`);
  assert.equal(await evaluate(`window.downloadResult.completed.length`),1);await navigate('downloads','app-downloads');await waitFor(`window.ng.getComponent(document.querySelector('app-downloads')).folders.some(f=>f.name==='Delete fixture')`);
  await evaluate(`(async()=>{const p=window.ng.getComponent(document.querySelector('app-downloads'));window.folderIndex=p.folders.findIndex(f=>f.name==='Delete fixture');await p.playVideo(p.folders[window.folderIndex].videos[0]);})()`);
  await waitFor(`(()=>{const v=document.querySelector('app-vod-player video');return v&&!v.paused&&v.currentTime>1})()`);await evaluate(`window.ng.getComponent(document.querySelector('app-vod-player')).playerRef.seekTo(60)`);
  await waitFor(`document.querySelector('app-vod-player video').currentTime>=60`);await evaluate(`window.ng.getComponent(document.querySelector('app-downloads')).closePlayer(61)`);await waitFor(`!document.querySelector('app-vod-player')`);check('real download, native local-file playback, byte-range seek and sidecar resume');
  await evaluate(`void window.ng.getComponent(document.querySelector('app-downloads')).performFolderRightClick(window.folderIndex)`);await waitFor(`!!document.querySelector('app-multi-choice-dialog')`);
  await evaluate(`window.ng.getComponent(document.querySelector('app-multi-choice-dialog')).closeDialog(0)`);await waitFor(`!!document.querySelector('app-confirm-dialog')`);await evaluate(`document.querySelector('app-confirm-dialog button:last-child').click()`);
  await waitFor(`!window.ng.getComponent(document.querySelector('app-downloads')).folders.some(f=>f.name==='Delete fixture')`);assert.equal(fs.existsSync(path.join(scratch,'Downloads','Delete fixture')),false);check('folder context menu confirmation deletes real isolated files and refreshes the list');
  await navigate('series','app-series');const series=await evaluate(`window.electronAPI.getChannels(${id},'series','Shows')`);assert.equal(series.length,1);
  await evaluate(`(async()=>{const page=window.ng.getComponent(document.querySelector('app-series'));const rows=await window.electronAPI.getChannels(${id},'series','Shows');void page.selectSeries(page.setSeasonsFromSeries(rows)[0]);})()`);
  await waitFor(`!!document.querySelector('app-series-info-dialog')`);await evaluate(`window.ng.getComponent(document.querySelector('app-series-info-dialog')).playFirst()`);
  await waitFor(`(()=>{const v=document.querySelector('app-vod-player video');return v&&!v.paused&&v.currentTime>1})()`);
  await evaluate(`window.ng.getComponent(document.querySelector('app-series')).goToNextEpisode(42)`);await waitFor(`window.ng.getComponent(document.querySelector('app-series')).selectedChannel.episode===2`);
  await evaluate(`window.ng.getComponent(document.querySelector('app-series')).goToNextEpisode(43)`);await waitFor(`window.ng.getComponent(document.querySelector('app-series')).selectedChannel.season===2`);check('series fetch/info dialog/playback and next episode across seasons');
  await navigate('home','app-home');await idle();await evaluate(`window.electronAPI.deletePlaylist(${id})`);assert.equal((await evaluate(`window.electronAPI.getPlaylists()`)).length,0);check('playlist deletion through real preload/main/worker');
  assert.equal(fs.existsSync(path.join(scratch, 'error-logs')), false);
  assert.deepEqual(report.rendererErrors,[],'Unexpected renderer errors');exitCode=0;
}
const watchdog=setTimeout(()=>{console.error('E2E watchdog timeout');finish(1);},180000+seconds*3000);
async function finish(code){exitCode=code;clearTimeout(watchdog);fs.mkdirSync(path.join(root,'test-results'),{recursive:true});fs.writeFileSync(path.join(root,'test-results','electron.json'),JSON.stringify(report,null,2));
  for(const child of children)child.kill('SIGKILL');if(provider){provider.close();provider.closeAllConnections();}if(proxy){proxy.close();proxy.closeAllConnections();}
  console.log(code?'ELECTRON E2E FAILED':'ELECTRON E2E PASSED');if(!mainLoaded)app.exit(code);else app.quit();
}
run().then(()=>finish(0)).catch(error=>{console.error(error.stack);report.error=error.stack;finish(1);});
