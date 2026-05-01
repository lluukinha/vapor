import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('iptv', {
  fetchText: async (url: string) => {
    const res = await fetch(url);
    return res.text();
  }
});

contextBridge.exposeInMainWorld('electronAPI', {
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
  getEpgPrograms: (playlistId: number) => ipcRenderer.invoke('get-epg-programs', playlistId),
  getEpgDay: (playlistId: number, channelKey: string) => ipcRenderer.invoke('get-epg-day', playlistId, channelKey),
  favouriteChannel: (channelId: number, isFavourite: boolean) => ipcRenderer.invoke('favourite-channel', channelId, isFavourite),
  updatePlaylist: (playlistId: number, playlistInfo: any) => ipcRenderer.invoke('update-playlist', playlistId, playlistInfo),
  refreshPlaylist: (playlistId: number, force = false) => ipcRenderer.invoke('refresh-playlist', playlistId, force),
  forceDownloadEpg: (playlistId: number) => ipcRenderer.invoke('force-download-epg', playlistId),
  getVodInfo: (playlistId: number, vodUrl: string) => ipcRenderer.invoke('get-vod-info', playlistId, vodUrl),
});