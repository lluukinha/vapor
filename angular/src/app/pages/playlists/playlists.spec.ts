import { PlaylistsComponent } from './playlists';
import { unit } from '../../../testing/unit';
describe('playlist management controls', () => {
  it('requires confirmation before deleting and reloads through SystemService', async () => {
    const { component:p, dialog, system } = unit(PlaylistsComponent); dialog.openMultiChoice.mockResolvedValue(3); dialog.openConfirm.mockResolvedValue(false);
    await p.openOptions({id:1}); expect(system.deletePlaylist).not.toHaveBeenCalled(); dialog.openConfirm.mockResolvedValue(true); await p.openOptions({id:1}); expect(system.deletePlaylist).toHaveBeenCalledWith(1);
  });
  it('changes the default playlist', async () => {
    const { component:p, system } = unit(PlaylistsComponent); await p.setDefaultPlaylist(2); expect(system.setDefaultPlaylist).toHaveBeenCalledWith(2);
  });
  it('refreshes only after confirmation and restores input on failure', async () => {
    const { component:p, dialog, system } = unit(PlaylistsComponent); dialog.openMultiChoice.mockResolvedValue(1); dialog.openConfirm.mockResolvedValue(true);
    system.refreshPlaylist.mockResolvedValue({success:false}); await p.openOptions({id:1,isFile:false}); expect(system.refreshPlaylist).toHaveBeenCalledWith(1,true); expect(p.refreshingId).toBeNull(); expect(p._canInput$.value).toBe(true);
  });
  it('disables provider refresh actions for file playlists and handles menu cancellation', async () => {
    const { component:p, dialog, system } = unit(PlaylistsComponent); await p.openOptions({id:1,isFile:true}); const options=dialog.openMultiChoice.mock.calls[0][2];
    expect(options[1].disabled).toBe(true); expect(options[2].disabled).toBe(true); expect(system.refreshPlaylist).not.toHaveBeenCalled(); expect(p._canInput$.value).toBe(true);
  });
  it('refreshes EPG independently of the catalogue', async () => {
    const { component:p, dialog, system } = unit(PlaylistsComponent); dialog.openMultiChoice.mockResolvedValue(2); await p.openOptions({id:1,isFile:false});
    expect(system.forceDownloadEpg).toHaveBeenCalledWith(1); expect(system.refreshPlaylist).not.toHaveBeenCalled();
  });
});
