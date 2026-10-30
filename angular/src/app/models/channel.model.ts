export interface EpgEntry { title: string; start: number; stop: number; }
export interface EpgProgram { previous: EpgEntry | null; current: EpgEntry | null; upcoming: EpgEntry[]; }

export const FAVOURITES_CATEGORY = '__favourites__';
export const SEARCH_CATEGORY = '__search__';

export interface IChannel {
  id: number;
  name: string;
  tvgId?: string;
  tvgName?: string;
  logo?: string;
  category: string;
  group: string;
  url: string;
  type: MediaTypeEnum;
  episode?: number;
  show?: string;
  season?: number;
  duration: number;
  currentTime?: number;
  plot?: string;
  thumbnail?: string;
  isHidden: boolean;
  isBlocked: boolean;
  isFavourite: boolean;
  directPlay?: boolean;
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
  SERIES = "series",
  RADIO = "radio"
}

export interface ChannelCategory {
  name: string;
  quantity?: number;
  channels?: IChannel[];
  isFullyLocked?: boolean;
  isFullyHidden?: boolean;
}

export interface SeriesCategory {
  name: string;
  quantity?: number;
  series?: ISeriesShow[];
  isFullyLocked?: boolean;
  isFullyHidden?: boolean;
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