import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { spawn } from 'child_process';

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
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);
  fs.writeFileSync(
    filePath,
    JSON.stringify(data, null, 2),
    'utf-8'
  );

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

export function getFfmpegPath() {
  const isDev = !app.isPackaged;

  if (process.platform === 'darwin') {
    return isDev
      ? path.join(process.cwd(), 'resources', 'ffmpeg-mac', 'ffmpeg')
      : path.join(process.resourcesPath, 'ffmpeg-mac', 'ffmpeg');
  }

  if (process.platform === 'win32') {
    return isDev
      ? path.join(process.cwd(), 'resources', 'ffmpeg-win', 'bin', 'ffmpeg.exe')
      : path.join(process.resourcesPath, 'ffmpeg-win', 'ffmpeg.exe');
  }

  return "ffmpeg";
}

// 🔥 PROXY IPTV VIA FFMPEG
const server = http.createServer((req, res) => {
  if (!req.url?.startsWith('/stream')) {
    res.writeHead(404);
    return res.end();
  }

  const url = new URL(req.url, `http://localhost:${3333}`);
  const target = url.searchParams.get('url');

  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

  console.log('🎬 Iniciando FFmpeg para:', target);
  const ffmpegPath = getFfmpegPath();

  const ffmpeg = spawn(ffmpegPath, [
    '-loglevel', 'error',

    // IPTV costuma cair, isso mantém vivo
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '5',

    '-i', target,

    // 🔥 FORÇAR TRANSCODE
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-tune', 'zerolatency',
    '-profile:v', 'baseline',
    '-level', '3.0',
    '-c:a', 'aac',
    '-ar', '44100',
    '-ac', '2',

    // 🔥 MP4 STREAMÁVEL
    '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov',

    'pipe:1'
  ]);

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  ffmpeg.stdout.pipe(res);

  ffmpeg.stderr.on('data', data => {
    console.error('FFmpeg:', data.toString());
  });

  req.on('close', () => {
    console.log('⛔ Cliente desconectou (não vou matar o FFmpeg agora)');
    // console.log('⛔ Cliente desconectou, encerrando FFmpeg');
    // ffmpeg.kill('SIGKILL');
  });
});

server.listen(3333, () => {
  console.log(`🎥 FFmpeg stream proxy em http://localhost:${3333}`);
});

app.whenReady().then(createWindow);