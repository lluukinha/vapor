import { BehaviorSubject } from 'rxjs';
import { VodPlayerComponent } from './vod-player';
import { unit, channel, deferred } from '../../../testing/unit';
function setup() {
  vi.useFakeTimers(); const h = unit(VodPlayerComponent); const p = h.component;
  const video = { paused: true, ended: false, currentTime: 10, play: vi.fn().mockResolvedValue(undefined), pause: vi.fn() };
  p.playerRef = { videoRef: { nativeElement: video }, videoDuration$: new BehaviorSubject(120), getLogicalCurrentTime: vi.fn(() => 10), seekTo: vi.fn() };
  p.vod = channel(); p.ngOnInit(); return { ...h, p, video };
}
describe('movie and episode controls', () => {
  it.each([[180,120,100],[-10,120,0],[NaN,120,0],[10,Infinity,0],[10,0,0],[30,120,25]])('bounds progress at time %s / %s', (time, duration, expected) => {
    const { p } = setup(); p.currentTime = time; p.videoDuration$.next(duration); expect(p.displayProgressPercent).toBe(expected);
  });
  it('clamps pointer seeks and ignores unavailable duration or zero-width bars', () => {
    const { p } = setup(); const event = (x: number, width = 100) => ({ currentTarget: { getBoundingClientRect: () => ({ left: 10, width }) }, clientX: x });
    p.onProgressBarClick(event(-100)); p.onProgressBarClick(event(999));
    expect(p.playerRef.seekTo.mock.calls).toEqual([[0],[120]]); p.onProgressBarClick(event(50, 0));
    p.playerRef.videoDuration$.next(NaN); p.onProgressBarClick(event(50)); expect(p.playerRef.seekTo).toHaveBeenCalledTimes(2);
  });
  it('combines repeated seek presses into one bounded seek', async () => {
    const { p, buttons } = setup(); buttons.next('right'); buttons.next('right');
    expect(p.currentTime).toBe(70); expect(p.playerRef.seekTo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500); expect(p.playerRef.seekTo).toHaveBeenCalledExactlyOnceWith(70);
    buttons.next('left'); buttons.next('left'); buttons.next('left');
    await vi.advanceTimersByTimeAsync(500); expect(p.playerRef.seekTo).toHaveBeenLastCalledWith(0);
  });
  it('pauses, resumes and toggles picture fit', () => {
    const { p, video, buttons } = setup(); p.pausePlay(); expect(video.play).toHaveBeenCalledTimes(1);
    video.paused = false; p.pausePlay(); expect(video.pause).toHaveBeenCalledTimes(1);
    buttons.next('secondary'); expect(p.videoFit).toBe('cover'); buttons.next('secondary'); expect(p.videoFit).toBe('contain');
  });
  it('asks before closing and freezes input while the question is open', async () => {
    const { p, buttons, dialog } = setup(); const question = deferred<boolean>(); dialog.openConfirm.mockReturnValue(question.promise);
    const close = vi.fn(); p.close.subscribe(close); const task = p._openCloseConfirm(); buttons.next('right');
    expect(p.playerRef.seekTo).not.toHaveBeenCalled(); question.resolve(false); await task; expect(close).not.toHaveBeenCalled();
    dialog.openConfirm.mockResolvedValue(true); await p._openCloseConfirm(); expect(close).toHaveBeenCalledWith(10);
  });
  it('automatically confirms the next-episode prompt once after its countdown', async () => {
    const { p } = setup(); p.hasNext = true; p.videoDuration$.next(120); p.playerRef.getLogicalCurrentTime.mockReturnValue(65);
    const next = vi.fn(); p.nextRequested.subscribe(next); await vi.advanceTimersByTimeAsync(500);
    expect(p.isShowingNextPrompt).toBe(true); await vi.advanceTimersByTimeAsync(15000); expect(next).toHaveBeenCalledExactlyOnceWith(65);
  });
  it('lets another input dismiss the next prompt without advancing', async () => {
    const { p, buttons } = setup(); p.hasNext = true; p.videoDuration$.next(120); p.playerRef.getLogicalCurrentTime.mockReturnValue(65);
    const next = vi.fn(); p.nextRequested.subscribe(next); await vi.advanceTimersByTimeAsync(500); buttons.next('cancel');
    await vi.advanceTimersByTimeAsync(16000); expect(p.isShowingNextPrompt).toBe(false); expect(next).not.toHaveBeenCalled();
  });
  it('does not advance from a final episode and clears old prompts on a new episode', async () => {
    const { p } = setup(); const next = vi.fn(); p.nextRequested.subscribe(next); p.showNext = true;
    p.videoEnded(); expect(next).not.toHaveBeenCalled(); p.hasNext = true; p.videoDuration$.next(120);
    p.playerRef.getLogicalCurrentTime.mockReturnValue(100); await vi.advanceTimersByTimeAsync(500); p.vod = channel({ id: 2 }); p.hasNext = false;
    await vi.advanceTimersByTimeAsync(16000); expect(next).not.toHaveBeenCalled();
  });
  it('selects episodes with the controller and releases timers and subscriptions on exit', async () => {
    const { p, buttons } = setup(); const selected = vi.fn(); p.episodeSelected.subscribe(selected); p.episodeCount = 3;
    p._activeRow = 'buttons'; buttons.next('down'); buttons.next('right'); buttons.next('confirm'); expect(selected).toHaveBeenCalledWith(1);
    p.ngOnDestroy(); buttons.next('right'); await vi.advanceTimersByTimeAsync(20000); expect(p.activeEpisodeIndex).toBe(1); expect(vi.getTimerCount()).toBe(0);
  });
});
