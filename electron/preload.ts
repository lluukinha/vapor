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
  savePlaylist: (name: string, data: any) => ipcRenderer.invoke('save-playlist', name, data),
  quit: () => ipcRenderer.invoke('quit')
});