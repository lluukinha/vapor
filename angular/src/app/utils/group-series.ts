import { IChannel, ISeriesShow, ISeriesSeason, MediaTypeEnum } from '../models/channel.model';

export function groupSeries(channels: IChannel[], showHidden = false): ISeriesShow[] {
    const shows = new Map<string, ISeriesShow>();
    const seasons = new Map<string, Map<number, ISeriesSeason>>();
    for (const channel of channels) {
      if (channel.isHidden && !showHidden) continue;
      const name = channel.show ?? '';
      let show = shows.get(name);
      if (!show) {
        show = { name, logo: channel.logo ?? '', seasons: [] };
        shows.set(name, show);
        seasons.set(name, new Map());
      } else if (!show.logo && channel.logo) show.logo = channel.logo;
      const seasonNumber = channel.season ?? 0;
      const seasonMap = seasons.get(name)!;
      let season = seasonMap.get(seasonNumber);
      if (!season) {
        season = { season: seasonNumber, episodes: [] };
        seasonMap.set(seasonNumber, season);
        show.seasons.push(season);
      }
      season.episodes.push({ ...channel, type: MediaTypeEnum.SERIES });
    }
    return [...shows.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
