import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('iptv', {
  fetchText: async (url: string) => {
    const res = await fetch(url);
    return res.text();
  }
});

contextBridge.exposeInMainWorld('electronAPI', {
  fetchText: (url: string) =>
    ipcRenderer.invoke('fetch-text', url)
});