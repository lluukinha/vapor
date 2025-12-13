export interface IChannel {
  name: string;
  tvgId?: string;
  tvgName?: string;
  logo?: string;
  group: string;
  url: string;
  type: MediaTypeEnum;
}

type ChannelGroups = Record<string, IChannel[]>;

export interface ParsedPlaylist {
  live: ChannelGroups;
  vod: ChannelGroups;
}

export enum MediaTypeEnum {
  LIVE = "live",
  VOD = "vod"
}

export interface ChannelCategory {
  name: string;
  channels: IChannel[];
}