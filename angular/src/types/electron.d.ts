import { Observable } from "rxjs";
import { ISession } from "../app/models/session.model";
import { IChannel } from "../app/models/channel.model";

export {};

export interface LayoutResolution {
  automatic: { width: number; height: number };
  options: { width: number; height: number }[];
  selected: number;
}

export interface NativeGamepad {
  id: number;
  name: string;
  vendor: number;
  product: number;
  buttons: number[];
  axes: number[];
}

export interface NativeInputState {
  available: boolean;
  active: boolean;
  controllers: NativeGamepad[];
  error?: string;
}

import { EpgEntry, EpgProgram } from '../app/models/channel.model';

export interface VodInfo {
  name?: string;
  cover_big?: string;
  movie_image?: string;
  backdrop_path?: string[];
  description?: string;
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  releasedate?: string;
  episode_run_time?: string;
  rating?: string;
  country?: string;
  duration?: string;
  duration_secs?: number;
  tmdb_id?: string;
}

export interface DownloadMeta {
  name: string;
  logo?: string | null;
  duration?: number;
  plot?: string | null;
  show?: string | null;
  season?: number | null;
  episode?: number | null;
}

export interface DownloadItem {
  url: string;
  fileName: string;
  folder?: string;   // series name for episodes; date folder when absent
  meta: DownloadMeta;
}

export interface DownloadProgress {
  index: number;
  total: number;
  name: string;
  mode: 'http' | 'remux';
  received: number;
  size: number;
  percent: number;   // -1 when the total size is unknown
}

export interface DownloadResult {
  completed: string[];
  failed: string[];
  skipped: string[];
  cancelled: boolean;
  busy?: boolean;
}

export interface LocalVideo {
  name: string;
  fileName: string;
  filePath: string;
  folder: string;
  poster: string | null;
  duration: number;
  currentTime: number;
  plot: string | null;
  show: string | null;
  season: number | null;
  episode: number | null;
  size: number;
}

export interface LocalFolder {
  name: string;
  isRoot: boolean;
  videos: LocalVideo[];
}

export interface LocalMediaInfo {
  directPlay: boolean;
  duration: number;
}

export interface RecordingState {
  recording: boolean;
  channelName: string | null;
  startedAt: number | null;
  reason?: string;   // set when the recording stopped on its own (streamEnded, lowDisk, quit)
}

export interface RecordingStartResult {
  ok: boolean;
  fileName?: string;
  error?: string;
}

export interface RecordingStopResult {
  ok: boolean;
  fileName?: string;
  error?: string;
}

declare global {
  interface Window {
    electronAPI: {
      readonly proxyBase: string;
      getResolution(): Promise<LayoutResolution>;
      setResolution(height: number): Promise<LayoutResolution>;
      onResolutionChanged(callback: (layout: LayoutResolution) => void): () => void;
      getNativeInputState(): Promise<NativeInputState>;
      setTextInputActive?(active: boolean): void;
      onNativeInputState(callback: (state: NativeInputState) => void): () => void;
      readonly launchContext: {
        sessionMode: 'gaming' | 'desktop';
        isSteamOS: boolean;
        launchedBySteam: boolean;
        inputProfile: 'keyboard' | 'steam-desktop';
      };
      fetchText(url: string): Promise<string>;
      saveSession(data: ISession): Promise<boolean>;
      loadSession(): Promise<ISession>;
      removeSession(): Promise<void>;
      savePlaylist(playlistInfo: any, data: any): any;

      /* DB RELATED */
      updateSettings(name: string, pin: string, language: string): any;
      saveBackground(filename: string, buffer: ArrayBuffer): Promise<boolean>;
      removeBackground(): Promise<boolean>;
      getBackground(): Promise<{ url: string; filename: string } | null>;
      openBackgroundsFolder(): Promise<void>;
      listBackgrounds(): Promise<string[]>;
      setBackground(filename: string): Promise<boolean>;
      setDefaultPlaylist(playlistId: number): any;
      getPlaylists(): any[];
      getSettings(): any;
      killProcess(): void;
      deletePlaylist(playlistId: number): any;
      getHome(playlistId: number): any[];
      getCategories(playlistId: number, type: string, filter?: string): Observable<{ name: string, quantity: number, isFullyLocked: number, isFullyHidden: number }[]>;
      getChannels(playlistId: number, type: string, category: string, filter?: string): Observable<IChannel[]>;
      getChannelPage(playlistId: number, type: string, category: string, filter: string, showHidden: boolean, offset: number, limit: number): Promise<{ items: IChannel[]; hasMore: boolean }>;
      getSeriesInfo(playlistId: number, name: string): Promise<any>;
      getShowEpisodes(playlistId: number, showName: string): Promise<IChannel[]>;
      fetchSeriesEpisodes(playlistId: number, channelId: number): Promise<{ success: boolean }>;
      getSeriesInfoMap(playlistId: number): Promise<Record<string, { seriesId: number; name: string; cover: string; backdrop: string; plot: string; cast: string; director: string; genre: string; releaseDate: string; rating: string; episodesFetched: number }>>;
      getResumeChannels(playlistId: number, type: string): Observable<IChannel[]>;
      hideCategory(playlistId: number, type: string, category: string, isHidden: boolean): any;
      blockCategory(playlistId: number, type: string, category: string, isBlocked: boolean): any;
      hideChannel(channelId: number, isHidden: boolean): any;
      blockChannel(channelId: number, isBlocked: boolean): any;
      updateChannelDuration(channelId: number, duration: number): any;
      updateChannelCurrentTime(channelId: number, currentTime: number): any;
      clearSeriesProgress(playlistId: number, show: string): any;
      clearAllProgress(playlistId: number, type: string): any;
      /* DB RELATED */

      platform: string;
      powerSaveStart(): Promise<void>;
      powerSaveStop(): Promise<void>;
      quit(): void;
      openExternal(url: string): Promise<void>;
      downloadEpg(playlistId: number): Promise<void>;
      getEpgPrograms(playlistId: number, keys?: string[]): Promise<Record<string, EpgProgram> | null>;
      getEpgDay(playlistId: number, channelKey: string): Promise<EpgEntry[] | null>;
      favouriteChannel(channelId: number, isFavourite: boolean): Promise<void>;
      updatePlaylist(playlistId: number, playlistInfo: any): Promise<boolean>;
      refreshPlaylist(playlistId: number, force?: boolean): Promise<{ success: boolean }>;
      forceDownloadEpg(playlistId: number): Promise<{ success: boolean }>;
      getVodInfo(playlistId: number, vodUrl: string): Promise<VodInfo | null>;

      /* DOWNLOADS */
      downloadVod(items: DownloadItem[]): Promise<DownloadResult>;
      cancelDownload(): Promise<void>;
      listDownloads(): Promise<LocalFolder[]>;
      getDownloadsCount(): Promise<number>;
      deleteDownload(filePath: string): Promise<boolean>;
      deleteDownloadFolder(name: string): Promise<boolean>;
      saveDownloadProgress(filePath: string, currentTime: number, duration?: number): Promise<void>;
      probeLocalDuration(filePath: string, currentTime?: number): Promise<number>;
      getLocalMediaInfo(filePath: string): Promise<LocalMediaInfo>;
      openDownloadsFolder(): Promise<void>;
      onDownloadProgress(callback: (progress: DownloadProgress) => void): () => void;

      /* LIVE RECORDING */
      startRecording(channelName: string, url: string, logo?: string | null): Promise<RecordingStartResult>;
      stopRecording(): Promise<RecordingStopResult>;
      getRecordingState(): Promise<RecordingState>;
      onRecordingState(callback: (state: RecordingState) => void): () => void;
    };
  }
}
