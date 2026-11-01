import { ElementRef } from '@angular/core';
import { RadioComponent } from './radio';
import { unit, channel } from '../../../testing/unit';
async function setup() {
  vi.useFakeTimers(); vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {}); vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const h = unit(RadioComponent, { api: { getChannels: vi.fn().mockResolvedValue([channel({ id: 2 }), channel({ id: 1 })]) } });
  const p = h.component; const audio = document.createElement('audio'); p.audioRef = new ElementRef(audio); await p.ngOnInit(); p.ngAfterViewInit();
  return { ...h, p, audio, play };
}
describe('radio playback and navigation', () => {
  it('retains backend order and starts audio through the radio endpoint', async () => {
    const { p, audio, play } = await setup(); expect(p.channels.map((c: any) => c.id)).toEqual([2, 1]); p.playChannel(p.channels[0]);
    expect(audio.src).toContain('/radio-stream?'); expect(play).toHaveBeenCalledTimes(1); audio.onplaying!(new Event('playing')); expect(p.isLoadingAudio).toBe(false);
  });
  it('limits navigation to available channels', async () => {
    const { p, buttons } = await setup(); buttons.next('up'); expect(p.activeIndex).toBe(0); buttons.next('down'); buttons.next('down'); expect(p.activeIndex).toBe(1);
  });
  it('retries a failed stream only five times', async () => {
    const { p, audio, play } = await setup(); play.mockClear(); p.playChannel(p.channels[0]);
    for (let i = 0; i < 5; i++) { const task = audio.onerror!(new Event('error')); await vi.advanceTimersByTimeAsync(1000); await task; }
    await audio.onerror!(new Event('error')); expect(play).toHaveBeenCalledTimes(6); expect(p.isLoadingAudio).toBe(false);
  });
  it('does not revive the previous station after switching during a retry', async () => {
    const { p, audio } = await setup(); p.playChannel(p.channels[0]); const retry = audio.onerror!(new Event('error'));
    p.playChannel(channel({ url: 'https://example.invalid/new-radio' })); await vi.advanceTimersByTimeAsync(1000); await retry;
    expect(decodeURIComponent(audio.src)).toContain('new-radio');
  });
  it('does not restart a pending retry after stopping playback', async () => {
    const { p, audio } = await setup(); p.playChannel(p.channels[0]); const retry = audio.onerror!(new Event('error')); p.stopPlayback();
    await vi.advanceTimersByTimeAsync(1000); await retry; expect(audio.getAttribute('src')).toBeNull();
  });
  it('does not restart pending audio after leaving the page', async () => {
    const { p, audio } = await setup(); p.playChannel(p.channels[0]); const retry = audio.onerror!(new Event('error')); p.ngOnDestroy();
    await vi.advanceTimersByTimeAsync(1000); await retry; expect(audio.getAttribute('src')).toBeNull();
  });
  it('backs out of background mode before returning home', async () => {
    const { p, buttons, router, system } = await setup(); buttons.next('secondary'); expect(p.isBackgroundMode).toBe(true); expect(system.isLoaded$.value).toBe(false);
    buttons.next('cancel'); expect(p.isBackgroundMode).toBe(false); expect(router.navigateByUrl).not.toHaveBeenCalled(); buttons.next('cancel'); expect(router.navigateByUrl).toHaveBeenCalledWith('/home');
  });
});
