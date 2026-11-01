import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { TranslocoService } from '@jsverse/transloco';
import { ChannelsComponent } from './channels';
import { SystemService } from '../../services/system.service';
import { GamepadService } from '../../services/gamepad.service';
import { DialogService } from '../../services/dialog.service';
import { RecordingService } from '../../services/recording.service';
describe('live page lifetime',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('does not query a destroyed page after the playlist changes',async()=>{
    const playlist=new BehaviorSubject(1);const getCategories=vi.fn().mockResolvedValue([]);
    vi.stubGlobal('electronAPI',{getCategories,getEpgPrograms:async()=>null});
    TestBed.configureTestingModule({providers:[{provide:Router,useValue:{}},
      {provide:SystemService,useValue:{defaultPlaylistId$:playlist,catalogueChanged$:new BehaviorSubject(0),bgVideoPaused$:new BehaviorSubject(false)}},
      {provide:GamepadService,useValue:{buttonPressed$:new Subject()}},{provide:DialogService,useValue:{}},
      {provide:RecordingService,useValue:{isRecording$:new BehaviorSubject(false)}},{provide:TranslocoService,useValue:{translate:(key:string)=>key}}]})
      .overrideComponent(ChannelsComponent,{set:{imports:[],template:''}});
    const fixture=TestBed.createComponent(ChannelsComponent);fixture.detectChanges();
    await fixture.whenStable();expect(getCategories).toHaveBeenCalledTimes(1);fixture.destroy();
    getCategories.mockClear();playlist.next(2);await Promise.resolve();expect(getCategories).not.toHaveBeenCalled();
  });
});

// Workflow tests use the real page's handlers and state; media decoding is covered in Electron.
import { unit, channel } from '../../../testing/unit';
describe('live channel workflows', () => {
  function setup(recording = false) {
    const h = unit(ChannelsComponent); h.recording.isRecording$.next(recording); h.component.ngOnInit(); return { ...h, p: h.component };
  }
  it('Square opens the playing channel and Back preserves the browsing selection', () => {
    const { p, buttons } = setup(); const playing = channel({ id: 1 }); p.selectedChannel = playing; p.activeChannelIndex = 7; p.activeSection = 'channels';
    buttons.next('secondary'); expect(p.isPlayerFullscreen).toBe(true); expect(p.selectedChannel).toBe(playing);
    buttons.next('cancel'); expect(p.isPlayerFullscreen).toBe(false); expect(p.activeChannelIndex).toBe(7); expect(p.selectedChannel).toBe(playing);
  });
  it('Square without a playing channel does nothing and fullscreen Square toggles fit', () => {
    const { p, buttons } = setup(); buttons.next('secondary'); expect(p.isPlayerFullscreen).toBe(false);
    p.selectedChannel = channel(); buttons.next('secondary'); const fit = p.videoFit; buttons.next('secondary'); expect(p.videoFit).not.toBe(fit);
  });
  it('reselecting the playing channel enters fullscreen without stopping a recording', async () => {
    const { p, recording, dialog } = setup(true); const playing = channel(); p.selectedChannel = playing; await p.selectChannel(playing);
    expect(p.isPlayerFullscreen).toBe(true); expect(recording.stop).not.toHaveBeenCalled(); expect(dialog.openConfirm).not.toHaveBeenCalled();
  });
  it('declining a channel switch preserves the current recording and stream', async () => {
    const { p, recording, dialog } = setup(true); const playing = channel(); p.selectedChannel = playing; dialog.openConfirm.mockResolvedValue(false);
    await p.selectChannel(channel({ id: 2 })); expect(p.selectedChannel).toBe(playing); expect(recording.stop).not.toHaveBeenCalled();
  });
  it('saves the recording before switching when confirmed', async () => {
    const { p, recording, dialog } = setup(true); p.selectedChannel = channel(); dialog.openConfirm.mockResolvedValue(true);
    const next = channel({ id: 2 }); await p.selectChannel(next); expect(recording.stop).toHaveBeenCalledWith(true); expect(p.selectedChannel).toBe(next);
  });
  it('rejects locked channels without a valid PIN and remembers a session unlock', async () => {
    const { p, dialog } = setup(); const locked = channel({ isBlocked: true }); dialog.openPin.mockResolvedValue(false);
    await p.selectChannel(locked); expect(p.selectedChannel).toBeNull(); dialog.openPin.mockResolvedValue(true); await p.selectChannel(locked);
    expect(p.selectedChannel).toBe(locked); await p.selectChannel(locked); expect(dialog.openPin).toHaveBeenCalledTimes(2);
  });
  it('persists favourite toggles and refreshes the visible catalogue', async () => {
    const { p, api } = setup(); const c = channel(); await p._toggleFavourite(c); expect(c.isFavourite).toBe(true); expect(api.favouriteChannel).toHaveBeenCalledWith(1, true);
    await p._toggleFavourite(c); expect(api.favouriteChannel).toHaveBeenLastCalledWith(1, false);
  });
  it('saves an active recording when the channels page is destroyed', () => {
    const { p, recording } = setup(true); p.ngOnDestroy(); expect(recording.stop).toHaveBeenCalledWith(true);
    recording.isRecording$.next(false);
  });
});
