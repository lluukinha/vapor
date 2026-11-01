import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { HomeComponent } from './home';
import { GamepadService } from '../../services/gamepad.service';
import { SystemService } from '../../services/system.service';
import { ElectronService } from '../../services/electron.service';
describe('cached home navigation',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('accepts input during background refresh and unsubscribes on exit',async()=>{
    const buttonPressed$=new Subject<string>();
    vi.stubGlobal('electronAPI',{getDownloadsCount:async()=>0,getHome:async()=>[{type:'live',quantity:1}]});
    TestBed.configureTestingModule({providers:[
      {provide:Router,useValue:{navigateByUrl:vi.fn()}},{provide:GamepadService,useValue:{buttonPressed$}},
      {provide:ElectronService,useValue:{}},{provide:SystemService,useValue:{defaultPlaylistId$:new BehaviorSubject(1),playlists$:new BehaviorSubject([]),isStartupLoading$:new BehaviorSubject(true)}},
    ]}).overrideComponent(HomeComponent,{set:{imports:[],template:''}});
    const fixture=TestBed.createComponent(HomeComponent);fixture.detectChanges();buttonPressed$.next('down');
    await vi.waitFor(()=>expect(fixture.componentInstance.selectedSectionIndex).toBe(1));
    fixture.destroy();buttonPressed$.next('down');expect(fixture.componentInstance.selectedSectionIndex).toBe(1);
  });
});
