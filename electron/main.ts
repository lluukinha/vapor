import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true
    }
  });

  win.loadURL('http://localhost:4200');
}

ipcMain.handle('fetch-text', async (_, url: string) => {
  const res = await fetch(url);
  return res.text();
});

app.whenReady().then(createWindow);