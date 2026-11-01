import { ElementRef } from '@angular/core';
import { unit, channel, deferred } from '../../testing/unit';
import { PinDialog } from './pin-dialog/pin-dialog';
import { ConfirmDialog } from './confirm-dialog/confirm-dialog';
import { MultiChoiceDialog } from './multi-choice-dialog/multi-choice-dialog';
import { EpgDayDialog } from './epg-day-dialog/epg-day-dialog';
import { VodInfoDialog } from './vod-info-dialog/vod-info-dialog';
import { SeriesInfoDialog } from './series-info-dialog/series-info-dialog';
import { VirtualKeyboardComponent } from './virtual-keyboard/virtual-keyboard';

describe('PIN and confirmation dialogs',()=>{
  it('accepts the saved PIN and rejects an incorrect one without closing',async()=>{
    vi.useFakeTimers();const {component:p,ref}=unit(PinDialog);p.containerRef=new ElementRef(document.createElement('div'));p.pin='0000';await p.verify();expect(p.error).toBe(true);expect(p.pin).toBe('');expect(ref.close).not.toHaveBeenCalled();
    p.pin='1234';await p.verify();expect(ref.close).toHaveBeenCalledWith(true);await vi.runAllTimersAsync();
  });
  it('supports PIN entry, backspace, cancellation and four-digit length',()=>{
    const {component:p,ref,buttons}=unit(PinDialog,{data:{mode:'enter'}});p.pressKey('1');p.pressKey('2');buttons.next('secondary');expect(p.pin).toBe('1');p.pressKey('2');p.pressKey('3');p.pressKey('4');p.pressKey('5');expect(p.pin).toBe('1234');expect(ref.close).toHaveBeenCalledWith('1234');buttons.next('cancel');expect(ref.close).toHaveBeenLastCalledWith(null);
  });
  it('wraps PIN-key navigation at row and column boundaries',()=>{
    const {component:p,buttons}=unit(PinDialog);buttons.next('left');expect(p.activeKeyIndex).toBe(2);buttons.next('up');expect(p.activeKeyIndex).toBe(11);
  });
  it('returns the selected confirmation and makes Escape cancel',()=>{
    const {component:p,ref,buttons}=unit(ConfirmDialog,{data:{message:'Delete?'}});buttons.next('left');buttons.next('confirm');expect(ref.close).toHaveBeenCalledWith(false);p.onKeyDown(new KeyboardEvent('keydown',{key:'Escape'}));expect(ref.close).toHaveBeenLastCalledWith(false);
  });
  it('informational confirmations dismiss successfully and unsubscribe when destroyed',()=>{
    const {component:p,ref,buttons}=unit(ConfirmDialog,{data:{message:'Saved',okOnly:true}});buttons.next('cancel');expect(ref.close).toHaveBeenCalledWith(true);p.ngOnDestroy();ref.close.mockClear();buttons.next('confirm');expect(ref.close).not.toHaveBeenCalled();
  });
  it('skips disabled menu choices and wraps around',()=>{
    const {component:p,buttons,ref}=unit(MultiChoiceDialog,{data:{options:[{name:'One'},{name:'Disabled',disabled:true},{name:'Three'}]}});buttons.next('down');expect(p.activeChoiceIndex).toBe(2);buttons.next('down');expect(p.activeChoiceIndex).toBe(0);buttons.next('up');buttons.next('confirm');expect(ref.close).toHaveBeenCalledWith(2);
  });
  it('cannot confirm a disabled menu option',()=>{
    const {buttons,ref}=unit(MultiChoiceDialog,{data:{options:[{name:'Disabled',disabled:true}]}});buttons.next('confirm');expect(ref.close).not.toHaveBeenCalled();buttons.next('cancel');expect(ref.close).toHaveBeenCalledWith(null);
  });
});
describe('metadata dialogs and programme navigation',()=>{
  it('opens EPG on the current programme and bounds controller movement',async()=>{
    vi.useFakeTimers();const now=Date.now();const programs=[{title:'Past',start:now-2000,stop:now-1000},{title:'Current',start:now-1000,stop:now+1000},{title:'Next',start:now+1000,stop:now+2000}];
    const {component:p,buttons,api}=unit(EpgDayDialog,{data:{playlistId:1,channel:channel({tvgId:'fixture'})},api:{getEpgDay:vi.fn().mockResolvedValue(programs)}});await p.ngOnInit();expect(api.getEpgDay).toHaveBeenCalledWith(1,'fixture');expect(p.activeIndex).toBe(1);expect(p.isPast(programs[0])).toBe(true);expect(p.isCurrent(programs[1])).toBe(true);buttons.next('down');buttons.next('down');expect(p.activeIndex).toBe(2);await vi.runAllTimersAsync();
  });
  it('handles absent EPG identifiers and empty programme data',async()=>{
    vi.useFakeTimers();const {component:p}=unit(EpgDayDialog,{data:{playlistId:1,channel:channel()}});await p.ngOnInit();expect(p.programs).toEqual([]);expect(p.isLoading).toBe(false);expect(p.activeIndex).toBe(0);await vi.runAllTimersAsync();
  });
  it.each([null,'reject'])('falls back when VOD metadata is missing or fails (%s)',async mode=>{
    const pending=deferred();const {ref}=unit(VodInfoDialog,{data:{channel:channel(),savedTime:0,infoPromise:pending.promise}});mode==='reject'?pending.reject(new Error('offline')):pending.resolve(null);await Promise.resolve();await Promise.resolve();expect(ref.close).toHaveBeenCalledWith({fallback:true});
  });
  it('offers resume and start-over after metadata loads',async()=>{
    const {component:p,buttons,ref}=unit(VodInfoDialog,{data:{channel:channel(),savedTime:45,infoPromise:Promise.resolve({duration:'01:30:00'})}});await Promise.resolve();buttons.next('confirm');expect(ref.close).toHaveBeenLastCalledWith({startTime:45});buttons.next('right');buttons.next('confirm');expect(ref.close).toHaveBeenLastCalledWith({startTime:0});buttons.next('cancel');expect(ref.close).toHaveBeenLastCalledWith(null);
  });
  it('series dialog chooses a season and episode or resumes the saved episode',()=>{
    vi.useFakeTimers();const first=channel({id:1}),second=channel({id:2});const show={name:'Show',seasons:[{season:1,episodes:[first]},{season:2,episodes:[second]}]};
    const {component:p,buttons,ref}=unit(SeriesInfoDialog,{data:{show,seriesInfo:null,resumeEpisode:second,resumeTime:45}});p.continueWatching();expect(ref.close).toHaveBeenLastCalledWith({episode:second,startTime:45});p.openSeasons();buttons.next('down');buttons.next('confirm');expect(p.selectedSeason.season).toBe(2);buttons.next('confirm');expect(ref.close).toHaveBeenLastCalledWith({episode:second,startTime:0});
  });
  it('a nested series options dialog prevents the same controller press selecting an episode',async()=>{
    const pending=deferred();const episode=channel();const {component:p,buttons,ref}=unit(SeriesInfoDialog,{data:{show:{name:'Show',seasons:[{season:1,episodes:[episode]}]},seriesInfo:null,resumeEpisode:null,resumeTime:0,onOptions:()=>pending.promise}});
    p.openSeasons();buttons.next('start');buttons.next('confirm');expect(ref.close).not.toHaveBeenCalled();pending.resolve(undefined);await Promise.resolve();await Promise.resolve();buttons.next('confirm');expect(ref.close).toHaveBeenCalledWith({episode,startTime:0});
  });
});
describe('virtual keyboard',()=>{
  it('emits upper/lower case and control keys without emitting caps itself',()=>{
    const {component:p}=unit(VirtualKeyboardComponent);const keys=vi.fn();p.keyPressed.subscribe(keys);p.pressKey('a');p.pressKey('caps');p.pressKey('a');p.pressKey('backspace');p.pressKey('spacebar');p.pressKey('✓');expect(keys.mock.calls.map(c=>c[0])).toEqual(['a','A','backspace','spacebar','✓']);
  });
  it('ignores controller input while hidden and bounds columns when moving to a shorter row',()=>{
    const {component:p,buttons}=unit(VirtualKeyboardComponent);p.ngOnInit();buttons.next('right');expect(p.activeCol).toBe(0);p.visible=true;p.activeCol=11;p.activeRow=1;buttons.next('down');expect(p.activeCol).toBeLessThan(p.rows[p.activeRow].length);p.ngOnDestroy();const row=p.activeRow;buttons.next('down');expect(p.activeRow).toBe(row);
  });
});
