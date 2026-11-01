import { DownloadsComponent } from './downloads';
import { unit, deferred } from '../../../testing/unit';
const video = (extra: any = {}) => ({ name: 'Movie', fileName: 'Movie.mp4', filePath: '/isolated/Downloads/Show/Movie.mp4', folder: 'Show', poster: null, duration: 120, currentTime: 0, ...extra });
const folder = (name = 'Show') => ({ name, isRoot: false, videos: [video()] });
function setup() { const h = unit(DownloadsComponent, { api: { listDownloads: vi.fn().mockResolvedValue([folder()]), deleteDownloadFolder: vi.fn().mockResolvedValue(true), deleteDownload: vi.fn().mockResolvedValue(true), getLocalMediaInfo: vi.fn().mockResolvedValue({ directPlay: true, duration: 120 }) } }); h.component.folders = [folder()]; return { ...h, p: h.component }; }
describe('download library workflows', () => {
  it('deletes a folder only after both menu selection and confirmation', async () => {
    const { p, api, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(0); dialog.openConfirm.mockResolvedValue(true); api.listDownloads.mockResolvedValue([]);
    await p.performFolderRightClick(0); expect(api.deleteDownloadFolder).toHaveBeenCalledExactlyOnceWith('Show');
    expect(p.folders).toEqual([]); expect(p.selectedFolderName).toBeNull(); expect(p.activeSection).toBe('category');
  });
  it.each([null, 0])('does not delete when the menu or confirmation is cancelled (%s)', async choice => {
    const { p, api, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(choice); dialog.openConfirm.mockResolvedValue(false);
    await p.performFolderRightClick(0); expect(api.deleteDownloadFolder).not.toHaveBeenCalled(); expect(p._canInput$.value).toBe(true);
  });
  it('cannot delete the synthetic root group or open folder menus over playback', async () => {
    const { p, dialog } = setup(); p.folders[0].isRoot = true; await p.performFolderRightClick(0); p.folders[0].isRoot = false;
    p.isShowingPlayer$.next(true); await p.performFolderRightClick(0); expect(dialog.openMultiChoice).not.toHaveBeenCalled();
  });
  it.each(['refused', 'rejected'])('reports deletion failure and restores input (%s)', async mode => {
    const { p, api, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(0); dialog.openConfirm.mockResolvedValue(true);
    mode === 'refused' ? api.deleteDownloadFolder.mockResolvedValue(false) : api.deleteDownloadFolder.mockRejectedValue(new Error('disk error'));
    await p.performFolderRightClick(0); expect(dialog.openMessage).toHaveBeenCalledWith('downloads.deleteFolderError'); expect(p._canInput$.value).toBe(true);
  });
  it('prevents a second menu while a folder confirmation is pending', async () => {
    const { p, dialog } = setup(); const pending = deferred(); dialog.openMultiChoice.mockReturnValue(pending.promise);
    const task = p.performFolderRightClick(0); await p.performFolderRightClick(0); expect(dialog.openMultiChoice).toHaveBeenCalledTimes(1); pending.resolve(null); await task;
  });
  it('clamps selection after deletion and restores the surviving folder name', async () => {
    const { p, api } = setup(); p.activeCategoryIndex = 5; p.activeVideoIndex = 9; p.selectedFolderName = 'Deleted';
    api.listDownloads.mockResolvedValue([folder('Remaining')]); await p.loadData(); expect(p.activeCategoryIndex).toBe(0); expect(p.activeVideoIndex).toBe(0); expect(p.selectedFolderName).toBe('Remaining');
  });
  it('offers resume or restart for local files without probing direct media', async () => {
    const { p, api, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(0); await p.playVideo(video({ currentTime: 45 }));
    expect(p.currentPlayerTime).toBe(45); expect(p.selectedChannel.directPlay).toBe(true); expect(p.selectedChannel.id).toBe(0);
    expect(api.updateChannelDuration).not.toHaveBeenCalled();
    dialog.openMultiChoice.mockResolvedValue(1); await p.playVideo(video({ currentTime: 45 })); expect(p.currentPlayerTime).toBe(0);
  });
  it('cancelling resume leaves the library open', async () => {
    const { p, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(null); await p.playVideo(video({ currentTime: 45 }));
    expect(p.isShowingPlayer$.value).toBe(false); expect(p._canInput$.value).toBe(true);
  });
  it('falls back to probing unsupported local media and saves progress in the sidecar', async () => {
    const { p, api } = setup(); api.getLocalMediaInfo.mockRejectedValue(new Error('unsupported')); api.probeLocalDuration = vi.fn().mockResolvedValue(120);
    const v = video({ duration: 0 }); await p.playVideo(v); expect(api.probeLocalDuration).toHaveBeenCalledWith(v.filePath, 0);
    await p.closePlayer(42.9); expect(api.saveDownloadProgress).toHaveBeenCalledWith(v.filePath, 42.9, 120); expect(api.updateChannelCurrentTime).not.toHaveBeenCalled();
  });
  it('requires confirmation for individual file deletion too', async () => {
    const { p, api, dialog } = setup(); dialog.openMultiChoice.mockResolvedValue(0); dialog.openConfirm.mockResolvedValue(false);
    await p.performVideoRightClick(video(), 0); expect(api.deleteDownload).not.toHaveBeenCalled();
    dialog.openConfirm.mockResolvedValue(true); await p.performVideoRightClick(video(), 0); expect(api.deleteDownload).toHaveBeenCalledWith(video().filePath);
  });
});
