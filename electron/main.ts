import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import { proxyServer } from './util/proxy-server';


const SESSION_FILE = 'session.json';

function createWindow() {
  const isDev = !app.isPackaged;
  const win = new BrowserWindow({
    width: 1280,
    height: 720, // 16:9
    minWidth: 1280,
    minHeight: 720,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    title: 'Vapor IPTV',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true
    }
  });

  if (isDev) {
    win.loadURL('http://localhost:4200');
  } else {
    win.loadFile(
      // path.join(__dirname, '../renderer/index.html')
      path.join(process.resourcesPath, 'app.asar', 'renderer', 'browser', 'index.csr.html')
    );
  }
}

ipcMain.handle('fetch-text', async (_, url: string) => {
  const res = await fetch(url);
  return res.text();
});

ipcMain.handle('save-session', async (_, data) => {
  const filePath = path.join(app.getPath('userData'), 'storage', SESSION_FILE);
  fs.writeFileSync(
    filePath,
    JSON.stringify(data, null, 2),
    'utf-8'
  );

  return true;
});

ipcMain.handle('save-playlist', async (_, name, data) => {
  const filePath = path.join(app.getPath('userData'), 'storage', `${name}.playlist.vaportv`);
  fs.writeFileSync(filePath, data, 'utf-8');
  return true;
});

ipcMain.handle('load-session', async () => {
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);
  if (!fs.existsSync(filePath)) return null;

  const content = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(content);
});

ipcMain.handle('remove-session', async () => {
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    console.log('🗑️ Sessão removida:', filePath);
  }

  return true;
});

ipcMain.handle('quit', () => {
  app.quit();
});

proxyServer.listen(3333, () => {
  console.log(`🎥 FFmpeg stream proxy em http://localhost:${3333}`);
});

app.whenReady().then(createWindow);