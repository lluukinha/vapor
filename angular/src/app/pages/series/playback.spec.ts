import { SeriesComponent } from './series';
import { unit, channel } from '../../../testing/unit';
function setup() {
  const h = unit(SeriesComponent); const p = h.component;
  const eps = [1,2,3].map(id => channel({ id, type: 'series', show: 'Show', season: id === 3 ? 2 : 1, episode: id === 3 ? 1 : id }));
  const show = { name: 'Show', seasons: [{ season: 1, episodes: eps.slice(0,2) }, { season: 2, episodes: eps.slice(2) }] };
  p.selectedSeries = show; p.selectedSeason = show.seasons[0]; p.selectedChannel = eps[0]; return { ...h, p, eps, show };
}
describe('series episode playback', () => {
  it('moves within and across seasons while saving the outgoing position', () => {
    const { p, api, eps } = setup(); expect(p.hasPreviousEpisode).toBe(false); p.goToNextEpisode(47.5); expect(p.selectedChannel).toBe(eps[1]);
    expect(api.updateChannelCurrentTime).toHaveBeenCalledWith(1,47.5); expect(eps[0].currentTime).toBe(47); p.goToNextEpisode(80);
    expect(p.selectedChannel).toBe(eps[2]); expect(p.selectedSeason.season).toBe(2); expect(p.hasNextEpisode).toBe(false);
    p.goToPreviousEpisode(10); expect(p.selectedChannel).toBe(eps[1]); expect(p.selectedSeason.season).toBe(1); expect(p.currentPlayerTime$.value).toBe(0);
  });
  it('does not leave the first or final episode at the list boundaries', () => {
    const { p, eps, show } = setup(); p.goToPreviousEpisode(0); expect(p.selectedChannel).toBe(eps[0]); p.selectedSeason = show.seasons[1]; p.selectedChannel = eps[2];
    p.goToNextEpisode(100); expect(p.selectedChannel).toBe(eps[2]); expect(p.hasNextEpisode).toBe(false);
  });
  it('chooses the most recent partially watched episode for resume', () => {
    const { p, eps, show } = setup(); eps[0].currentTime = 20; eps[1].currentTime = 60; expect(p.getResumeEpisode(show)).toBe(eps[1]);
  });
  it('starts a selected episode at its beginning and ignores an invalid selection', () => {
    const { p, eps } = setup(); p.onEpisodeSelectedFromPlayer(1); expect(p.selectedChannel).toBe(eps[1]); expect(p.currentPlayerTime$.value).toBe(0);
    p.onEpisodeSelectedFromPlayer(99); expect(p.selectedChannel).toBe(eps[1]);
  });
  it('the info-dialog flow advances a nearly completed resume to the next episode', async () => {
    const { p, eps, show, api, dialog } = setup(); eps[1].currentTime = 100; p.selectedCategory$.next(p.CONTINUE_WATCHING);
    api.getShowEpisodes.mockResolvedValue(eps); dialog.openSeriesInfo.mockResolvedValue(null); await p.selectSeries(show);
    const data = dialog.openSeriesInfo.mock.calls[0][0]; expect(data.resumeEpisode.id).toBe(3); expect(data.resumeTime).toBe(0); expect(p.isShowingPlayer$.value).toBe(false);
  });
  it('requires a PIN for a locked episode returned by the dialog', async () => {
    const { p, eps, show, api, dialog } = setup(); p.selectedCategory$.next(p.CONTINUE_WATCHING); api.getShowEpisodes.mockResolvedValue(eps);
    const locked = channel({ ...eps[0], isBlocked: true }); dialog.openSeriesInfo.mockResolvedValue({ episode: locked, startTime: 0 }); dialog.openPin.mockResolvedValue(false);
    await p.selectSeries(show); expect(p.isShowingPlayer$.value).toBe(false);
    dialog.openPin.mockResolvedValue(true); await p.selectSeries(show); expect(p.isShowingPlayer$.value).toBe(true); expect(p.selectedChannel).toBe(locked);
  });
  it('closing the player persists progress and returns focus to the shows', async () => {
    const { p, api } = setup(); p.isShowingPlayer$.next(true); await p.closePlayer(44.7); expect(api.updateChannelCurrentTime).toHaveBeenCalledWith(1,44.7);
    expect(p.isShowingPlayer$.value).toBe(false); expect(p.activeSection).toBe('series');
  });
});
