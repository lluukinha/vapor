export interface IChannel {
  id: string;
  name: string;
  tvgId?: string;
  tvgName?: string;
  logo?: string;
  group: string;
  url: string;
  type: MediaTypeEnum;
  episode?: number;
}

export type ChannelGroups = Record<string, IChannel[]>;
export type SeriesGroups = Record<string, ISeriesShow[]>;

export interface ParsedPlaylist {
  live: ChannelGroups;
  vod: ChannelGroups;
  series: SeriesGroups;
}

export enum MediaTypeEnum {
  LIVE = "live",
  VOD = "vod",
  SERIES = "series"
}

export interface ChannelCategory {
  name: string;
  channels: IChannel[];
}

export interface SeriesCategory {
  name: string;
  series: ISeriesShow[];
};

export interface ISeriesSeason {
  season: number;
  episodes: IChannel[];
}

export interface ISeriesShow {
  name: string;
  logo: string;
  seasons: ISeriesSeason[];
}