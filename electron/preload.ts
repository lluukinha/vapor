import { contextBridge, ipcRenderer } from 'electron';
import { readFileSync } from 'node:fs';
import { detectLaunchContext } from './util/launch-context';

let osRelease = '';
if (process.platform === 'linux') {
  try { osRelease = readFileSync('/etc/os-release', 'utf8'); } catch {}
}
const launchContext = detectLaunchContext(process.platform, process.env, osRelease);

contextBridge.exposeInMainWorld('iptv', {
  fetchText: async (url: string) => {
    const res = await fetch(url);
    return res.text();
  }
});

contextBridge.exposeInMainWorld('electronAPI', {
  launchContext,
  getResolution: () => ipcRenderer.invoke('get-resolution'),
  setResolution: (height: number) => ipcRenderer.invoke('set-resolution', height),
  onResolutionChanged: (callback: (layout: unknown) => void) => {
    const listener = (_event: unknown, layout: unknown) => callback(layout);
    ipcRenderer.on('resolution-changed', listener);
    return () => ipcRenderer.removeListener('resolution-changed', listener);
  },
  setTextInputActive: (active: boolean) => ipcRenderer.send('text-input-active', active),
  getNativeInputState: () => ipcRenderer.invoke('get-native-input-state'),
  onNativeInputState: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('native-input-state', listener);
    return () => ipcRenderer.removeListener('native-input-state', listener);
  },
  fetchText: (url: string) => ipcRenderer.invoke('fetch-text', url),
  saveSession: (data: any) => ipcRenderer.invoke('save-session', data),
  loadSession: () => ipcRenderer.invoke('load-session'),
  removeSession: () => ipcRenderer.invoke('remove-session'),
  savePlaylist: (playlistInfo: any, data: any) => ipcRenderer.invoke('save-playlist', playlistInfo, data),
  killProcess: () => ipcRenderer.invoke('kill-process'),

  /* DB RELATED */
  updateSettings: (name: string, pin: string, language: string) => ipcRenderer.invoke('update-settings', name, pin, language),
  saveBackground: (filename: string, buffer: ArrayBuffer) => ipcRenderer.invoke('save-background', filename, buffer),
  removeBackground: () => ipcRenderer.invoke('remove-background'),
  getBackground: () => ipcRenderer.invoke('get-background'),
  openBackgroundsFolder: () => ipcRenderer.invoke('open-backgrounds-folder'),
  listBackgrounds: () => ipcRenderer.invoke('list-backgrounds'),
  setBackground: (filename: string) => ipcRenderer.invoke('set-background', filename),
  setDefaultPlaylist: (playlistId: number) => ipcRenderer.invoke('set-default-playlist', playlistId),
  getPlaylists: () => ipcRenderer.invoke('get-playlists'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  deletePlaylist: (playlistId: number) => ipcRenderer.invoke('delete-playlist', playlistId),
  getHome: (playlistId: number) => ipcRenderer.invoke('get-home', playlistId),
  getCategories: (playlistId: number, type: string, filter?: string) => ipcRenderer.invoke('get-categories', playlistId, type, filter),
  getChannels: (playlistId: number, type: string, category: string, filter?: string) => ipcRenderer.invoke('get-channels', playlistId, type, category, filter),
  getChannelPage: (...args: any[]) => ipcRenderer.invoke('get-channel-page', ...args),
  getSeriesInfo: (playlistId: number, name: string) => ipcRenderer.invoke('get-series-info', playlistId, name),
  getShowEpisodes: (playlistId: number, showName: string) => ipcRenderer.invoke('get-show-episodes', playlistId, showName),
  fetchSeriesEpisodes: (playlistId: number, channelId: number) => ipcRenderer.invoke('fetch-series-episodes', playlistId, channelId),
  getSeriesInfoMap: (playlistId: number) => ipcRenderer.invoke('get-series-info-map', playlistId),
  getResumeChannels: (playlistId: number, type: string) => ipcRenderer.invoke('get-resume-channels', playlistId, type),
  hideCategory: (playlistId: number, type: string, category: string, isHidden: boolean) => ipcRenderer.invoke('hide-category', playlistId, type, category, isHidden),
  blockCategory: (playlistId: number, type: string, category: string, isBlocked: boolean) => ipcRenderer.invoke('block-category', playlistId, type, category, isBlocked),
  hideChannel: (channelId: number, isHidden: boolean) => ipcRenderer.invoke('hide-channel', channelId, isHidden),
  blockChannel: (channelId: number, isBlocked: boolean) => ipcRenderer.invoke('block-channel', channelId, isBlocked),
  updateChannelDuration: (channelId: number, duration: number) => ipcRenderer.invoke('update-channel-duration', channelId, duration),
  updateChannelCurrentTime: (channelId: number, currentTime: number) => ipcRenderer.invoke('update-channel-current-time', channelId, currentTime),
  clearSeriesProgress: (playlistId: number, show: string) => ipcRenderer.invoke('clear-series-progress', playlistId, show),
  clearAllProgress: (playlistId: number, type: string) => ipcRenderer.invoke('clear-all-progress', playlistId, type),
  /* DB RELATED */

  platform: process.platform,
  powerSaveStart: () => ipcRenderer.invoke('power-save-start'),
  powerSaveStop: () => ipcRenderer.invoke('power-save-stop'),
  quit: () => ipcRenderer.invoke('quit'),
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  downloadEpg: (playlistId: number) => ipcRenderer.invoke('download-epg', playlistId),
  getEpgPrograms: (playlistId: number, keys?: string[]) => ipcRenderer.invoke('get-epg-programs', playlistId, keys),
  getEpgDay: (playlistId: number, channelKey: string) => ipcRenderer.invoke('get-epg-day', playlistId, channelKey),
  favouriteChannel: (channelId: number, isFavourite: boolean) => ipcRenderer.invoke('favourite-channel', channelId, isFavourite),
  updatePlaylist: (playlistId: number, playlistInfo: any) => ipcRenderer.invoke('update-playlist', playlistId, playlistInfo),
  refreshPlaylist: (playlistId: number, force = false) => ipcRenderer.invoke('refresh-playlist', playlistId, force),
  forceDownloadEpg: (playlistId: number) => ipcRenderer.invoke('force-download-epg', playlistId),
  getVodInfo: (playlistId: number, vodUrl: string) => ipcRenderer.invoke('get-vod-info', playlistId, vodUrl),

  /* DOWNLOADS */
  downloadVod: (items: any[]) => ipcRenderer.invoke('download-vod', items),
  cancelDownload: () => ipcRenderer.invoke('cancel-download'),
  listDownloads: () => ipcRenderer.invoke('list-downloads'),
  getDownloadsCount: () => ipcRenderer.invoke('get-downloads-count'),
  deleteDownload: (filePath: string) => ipcRenderer.invoke('delete-download', filePath),
  deleteDownloadFolder: (name: string) => ipcRenderer.invoke('delete-download-folder', name),
  saveDownloadProgress: (filePath: string, currentTime: number, duration?: number) =>
    ipcRenderer.invoke('save-download-progress', filePath, currentTime, duration),
  probeLocalDuration: (filePath: string, currentTime?: number) =>
    ipcRenderer.invoke('probe-local-duration', filePath, currentTime),
  getLocalMediaInfo: (filePath: string) => ipcRenderer.invoke('local-media-info', filePath),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  // contextIsolation means the renderer cannot be handed the raw listener, so return an unsubscribe.
  onDownloadProgress: (callback: (progress: any) => void) => {
    const listener = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('download-progress', listener);
    return () => ipcRenderer.removeListener('download-progress', listener);
  },

  /* LIVE RECORDING */
  startRecording: (channelName: string, url: string, logo?: string | null) =>
    ipcRenderer.invoke('start-recording', channelName, url, logo),
  stopRecording: () => ipcRenderer.invoke('stop-recording'),
  getRecordingState: () => ipcRenderer.invoke('get-recording-state'),
  onRecordingState: (callback: (state: any) => void) => {
    const listener = (_event: any, state: any) => callback(state);
    ipcRenderer.on('recording-state', listener);
    return () => ipcRenderer.removeListener('recording-state', listener);
  },
});
