import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { ChildProcess, spawn } from 'child_process';

let currentFfmpeg: ChildProcess | null = null;
const durationCache = new Map<string, number>();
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

const getFfmpegPath = () => {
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

// ANTES de spawn FFmpeg, adiciona esta detecção:
const detectStreamType = (target: string): 'hls' | 'ffmpeg' => {
  return target.search('m3u8') > -1 ? 'hls' : 'ffmpeg';
}

const parseDurationLine = (line: string): number | null => {
  // aceita espaços antes de "Duration:"
  const m = line.match(/^\s*Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;

  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);

  if (Number.isNaN(h) || Number.isNaN(min) || Number.isNaN(sec)) return null;
  return h * 3600 + min * 60 + sec;
};


// NO SERVER - TOTALMENTE CORRIGIDO
const server = http.createServer((req, res) => {

  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');

  // 🔹 DURATION (novo endpoint)
  if (req.url?.startsWith('/duration')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const url = new URL(req.url, 'http://localhost:3333');
    const target = url.searchParams.get('url');

    if (!target) {
      res.writeHead(400);
      return res.end();
    }

    const duration = durationCache.get(target) ?? null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ duration, live: false }));
  }

  if (!req.url?.startsWith('/stream')) {
    res.writeHead(404);
    return res.end();
  }

  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

    // 🔴 MATA FFmpeg anterior SE existir
   if (currentFfmpeg) {
    console.log('🔄 Troca de canal - matando FFmpeg anterior');
    currentFfmpeg.kill('SIGKILL');
    currentFfmpeg.once('close', () => {
      startNewFfmpeg(target, res, req); // PASSA req agora
    });
    return;
  }

  const streamType = detectStreamType(target);
  if (streamType === 'hls') {
    console.log('⚡ HLS nativo - 0% CPU!');
    proxyHlsDirect(target, req, res);
  } else {
    console.log('🎬 FFmpeg necessário');
    startNewFfmpeg(target, res, req);
  }
});

const proxyHlsDirect = (target: string, req: http.IncomingMessage, res: http.ServerResponse) => {
  console.log('⚡ Proxy HLS direto:', target);

  const url = new URL(target);
  const client = url.protocol === 'https:' ? https : http;

  const proxyReq = client.request(url, {
    method: 'GET',
    headers: {
      ...req.headers,
      host: url.host
    }
  });

  proxyReq.on('response', (proxyRes) => {
    res.writeHead(200, {
      'Content-Type': proxyRes.headers['content-type'] || 'application/vnd.apple.mpegurl',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    proxyRes.pipe(res);
  });

  proxyReq.on('error', (e) => {
    console.error('❌ Proxy erro:', e);
    res.writeHead(500).end();
  });

  proxyReq.end();
}

const startNewFfmpeg = (target: string, res: http.ServerResponse, req: http.IncomingMessage) => {
  console.log('🎬 Iniciando FFmpeg para:', target);
  const ffmpegPath = getFfmpegPath();

  const ffmpeg = spawn(ffmpegPath, [
    '-hide_banner',
    '-loglevel', 'info',
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '5',
    '-i', target,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-tune', 'zerolatency',
    '-profile:v', 'baseline',
    '-level', '3.0',
    '-c:a', 'aac',
    '-ar', '44100',
    '-ac', '2',
    '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov',
    'pipe:1'
  ]);

  currentFfmpeg = ffmpeg;

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  ffmpeg.stdout.pipe(res);

  ffmpeg.on('close', (code) => {
    console.log(`⚰️ FFmpeg morreu (code ${code ?? 'null'})`);
    currentFfmpeg = null;
  });

  let stderrBuf = '';
  let detectedDuration: number | null = null;

  ffmpeg.stderr.on('data', data => {
    const text = data.toString();
    stderrBuf += text;

    // processa linhas completas
    let idx: number;
    while ((idx = stderrBuf.indexOf('\n')) !== -1) {
      const line = stderrBuf.slice(0, idx).replace(/\r$/, '');
      stderrBuf = stderrBuf.slice(idx + 1);
      // se quiser logar, logue por linha (bem mais legível)
      // console.log('FFmpeg:', line);

      if (!detectedDuration) {
        const d = parseDurationLine(line);
        if (d != null) {
          detectedDuration = d;
          durationCache.set(target, d);
          console.log('⏱️ Duração detectada:', d);
        }
      }
    }
  });

  // Cleanup quando cliente fecha
  req.on('close', () => {
    console.log('⛔ Cliente desconectou');
    if (currentFfmpeg) {
      // currentFfmpeg.kill('SIGKILL');
      currentFfmpeg = null;
    }
  });
}

server.listen(3333, () => {
  console.log(`🎥 FFmpeg stream proxy em http://localhost:${3333}`);
});

app.whenReady().then(createWindow);