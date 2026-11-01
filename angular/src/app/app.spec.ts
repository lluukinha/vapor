import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { App } from './app';
import { SystemService } from './services/system.service';
import { ElectronService } from './services/electron.service';
import { GamepadService } from './services/gamepad.service';
describe('background media',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
  it('uses a streamed background URL rather than an IPC video buffer',async()=>{
    vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});
    vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined);vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});
    vi.stubGlobal('electronAPI',{getBackground:async()=>({filename:'fixture.mp4',url:'http://localhost:3333/background?name=fixture.mp4'})});
    TestBed.configureTestingModule({providers:[{provide:Router,useValue:{navigateByUrl:vi.fn()}},{provide:ElectronService,useValue:{}},{provide:GamepadService,useValue:{}},
      {provide:SystemService,useValue:{setLoaded:vi.fn(),backgroundFile$:new BehaviorSubject('fixture.mp4'),bgVideoPaused$:new BehaviorSubject(true)}}]})
      .overrideComponent(App,{set:{imports:[],template:'<video #bgVideo></video>'}});
    const fixture=TestBed.createComponent(App);fixture.detectChanges();
    await vi.waitFor(()=>expect(fixture.componentInstance.bgUrl).toBe('http://localhost:3333/background?name=fixture.mp4'));fixture.destroy();
  });
});
