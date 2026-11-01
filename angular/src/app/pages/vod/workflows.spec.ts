import { VodComponent } from './vod';
import { unit, channel } from '../../../testing/unit';
describe('movie opening and resume', () => {
  it('repairs stale duration from provider information before opening playback', async () => {
    const { component:p, api, dialog } = unit(VodComponent, { api: { getVodInfo: vi.fn().mockResolvedValue({ duration_secs: '5400' }) } });
    p._isXtreamPlaylist = async () => true;
    dialog.openVodInfo.mockImplementation(async (_channel: any, _time: any, info: any) => { await info; return { startTime: 42 }; });
    const c = channel({ duration: 0.5 }); await p._confirmAndPlay(c); expect(c.duration).toBe(5400); expect(api.updateChannelDuration).toHaveBeenCalledWith(1,5400);
    expect(p.isShowingPlayer$.value).toBe(true); expect(p.currentPlayerTime).toBe(42);
  });
  it.each([null, {duration_secs:0}, {duration_secs:'invalid'}, {duration_secs:-1}])('does not replace a valid duration with invalid metadata (%s)', async info => {
    const { component:p, api, dialog } = unit(VodComponent, { api: { getVodInfo: vi.fn().mockResolvedValue(info) } }); p._isXtreamPlaylist = async () => true;
    dialog.openVodInfo.mockImplementation(async (_c:any,_t:any,promise:any) => { await promise; return null; }); const c = channel(); await p._confirmAndPlay(c);
    expect(c.duration).toBe(120); expect(api.updateChannelDuration).not.toHaveBeenCalled(); expect(p.isShowingPlayer$.value).toBe(false);
  });
  it.each([[0,45],[1,0],[null,null]])('handles resume choice %s for non-provider movies', async (choice, expected) => {
    const { component:p, dialog } = unit(VodComponent); p._isXtreamPlaylist = async () => false; dialog.openMultiChoice.mockResolvedValue(choice);
    await p._confirmAndPlay(channel({currentTime:45})); expect(p.isShowingPlayer$.value).toBe(expected!==null); if(expected!==null)expect(p.currentPlayerTime).toBe(expected);
  });
  it('requires confirmation for a new movie and honours PIN refusal', async () => {
    const { component:p, dialog } = unit(VodComponent); p._isXtreamPlaylist = async () => false; dialog.openConfirm.mockResolvedValue(false); await p._confirmAndPlay(channel());
    expect(p.isShowingPlayer$.value).toBe(false); dialog.openPin.mockResolvedValue(false); await p._confirmAndPlay(channel({isBlocked:true})); expect(p.isShowingPlayer$.value).toBe(false);
  });
});
