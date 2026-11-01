import { ElementRef } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { PlayerComponent } from './player';
import { IptvService } from '../../services/iptv.service';
import { unit, channel } from '../../../testing/unit';

function setup(duration: any = 120, directPlay = false) {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const getDuration = vi.fn(() => of({ duration: 120 }));
  const h = unit(PlayerComponent, { providers: [{ provide: IptvService, useValue: { getDuration } }] });
  const p = h.component; p.videoRef = new ElementRef(document.createElement('video')); p.isVod = true;
  p.channelInfo = channel({ duration, directPlay });
  return { ...h, p, video: p.videoRef.nativeElement as HTMLVideoElement, play, getDuration };
}
describe('established player behaviour', () => {
  it('starts live TV without opening a metadata connection', async () => {
    const { p, getDuration, video } = setup(0); p.isVod = false;
    await p.play(p.channelInfo.url);
    expect(video.src).toContain('/stream?'); expect(getDuration).not.toHaveBeenCalled();
  });
  it('keeps full remote duration and logical seek offset when a fragment reports metadata', async () => {
    const { p, video } = setup(5400); await p.play(p.channelInfo.url, 300);
    Object.defineProperty(video, 'duration', { configurable: true, value: 0.5 });
    video.dispatchEvent(new Event('loadedmetadata')); video.currentTime = 2;
    expect(p.videoDuration$.value).toBe(5400); expect(p.getLogicalCurrentTime()).toBe(302);
    await p.seekTo(600); expect(video.src).toContain('seek=600');
    video.currentTime = 3; expect(p.getLogicalCurrentTime()).toBe(603);
  });
  it('probes absent duration and persists a valid full length', async () => {
    const { p, getDuration, api } = setup(0); await p.play(p.channelInfo.url);
    expect(getDuration).toHaveBeenCalledTimes(1); expect(p.videoDuration$.value).toBe(120);
    expect(api.updateChannelDuration).toHaveBeenCalledWith(1, 120);
  });
  it.each([NaN, Infinity, -4, 0])('plays when a probe returns invalid duration %s', async bad => {
    const { p, getDuration, api, video } = setup(0); getDuration.mockReturnValue(of({ duration: bad }));
    await p.play(p.channelInfo.url); expect(video.src).toContain('/stream?');
    expect(p.videoDuration$.value).toBe(0); expect(api.updateChannelDuration).not.toHaveBeenCalled();
  });
  it('continues playback after metadata lookup fails', async () => {
    const { p, getDuration, video } = setup(0); getDuration.mockReturnValue(throwError(() => new Error('offline')));
    await p.play(p.channelInfo.url); expect(video.src).toContain('/stream?');
  });
  it('ignores a late probe after switching channels', async () => {
    const { p, getDuration, api, video } = setup(0); const pending = new Subject<any>(); getDuration.mockReturnValue(pending);
    const first = p.play(p.channelInfo.url); p.channelInfo = channel({ id: 2, url: 'https://example.invalid/second.mp4' });
    await p.play(p.channelInfo.url); pending.next({ duration: 5 }); await first;
    expect(decodeURIComponent(video.src)).toContain('second.mp4'); expect(p.videoDuration$.value).toBe(120);
    expect(api.updateChannelDuration).not.toHaveBeenCalled();
  });
  it('does not restart media or save metadata after destruction', async () => {
    const { p, getDuration, api, video, play } = setup(0); const pending = new Subject<any>(); getDuration.mockReturnValue(pending);
    const task = p.play(p.channelInfo.url); p.ngOnDestroy(); pending.next({ duration: 120 }); await task;
    expect(video.getAttribute('src')).toBeNull(); expect(play).not.toHaveBeenCalled(); expect(api.updateChannelDuration).not.toHaveBeenCalled();
  });
  it('uses native metadata and in-place seeking for downloaded direct files', async () => {
    const { p, video, getDuration, api } = setup(0, true); p.channelInfo.id = 0;
    await p.play('/downloads/fixture.mp4', 42);
    Object.defineProperty(video, 'duration', { configurable: true, value: 100 }); video.dispatchEvent(new Event('loadedmetadata'));
    const src = video.src; expect(video.currentTime).toBe(42); await p.seekTo(70);
    expect(video.currentTime).toBe(70); expect(video.src).toBe(src); expect(p.getLogicalCurrentTime()).toBe(70);
    expect(getDuration).not.toHaveBeenCalled(); expect(api.updateChannelDuration).not.toHaveBeenCalled();
  });
  it('bounds progress and emits an ended notification once', () => {
    const { p, video } = setup(); let frame!: FrameRequestCallback;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(cb => { frame = cb; return 1; });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
    const ended = vi.fn(); p.ended.subscribe(ended); p.videoDuration$.next(120); video.currentTime = 180;
    Object.defineProperty(video, 'ended', { value: true }); p.startProgressWatcher();
    frame(0); expect(p.progressPercent).toBe(100); frame(0); expect(ended).toHaveBeenCalledTimes(1);
    video.currentTime = -1; frame(0); expect(p.progressPercent).toBe(0);
  });
  it('exhausts bounded retries and does not retry after leaving the player', async () => {
    vi.useFakeTimers(); const { p, video, play } = setup(); await p.play(p.channelInfo.url);
    for (let i = 0; i < 5; i++) { const task = video.onerror!(new Event('error')); await vi.advanceTimersByTimeAsync(1000); await task; }
    await video.onerror!(new Event('error')); expect(p.hasError).toBe(true); expect(play).toHaveBeenCalledTimes(6);
    await p.play(p.channelInfo.url); const retry = video.onerror!(new Event('error')); p.ngOnDestroy();
    await vi.advanceTimersByTimeAsync(1000); await retry; expect(video.getAttribute('src')).toBeNull();
  });
});
