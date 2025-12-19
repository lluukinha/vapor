import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { ChildProcess, spawn } from 'child_process';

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

// ANTES de spawn FFmpeg, adiciona esta detecção:
const detectStreamType = async (target: string): Promise<'hls' | 'ffmpeg'> => {
  try {
    console.log('🔍 Detectando tipo:', target);

    // 1️⃣ HEAD request + Content-Type (mais rápido)
    const res = await fetch(target, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
    const contentType = res.headers.get('content-type') || '';

    if (contentType.includes('application/vnd.apple.mpegurl') || 
        contentType.includes('application/x-mpegURL')) {
        console.log('✅ HLS detectado por Content-Type');
        return 'hls';
    }

    // 2️⃣ Response size < 10KB = provavelmente playlist M3U8
    if (res.headers.get('content-length') && parseInt(res.headers.get('content-length')!) < 10240) {
      const sample = await res.text();
      if (sample.includes('#EXTM3U') || sample.includes('#EXT-X')) {
        console.log('✅ HLS detectado por #EXTM3U');
        return 'hls';
      }
    }
  } catch (e) {
    console.log('⚠️ Detecção falhou, usa FFmpeg:', e);
  }
  return 'ffmpeg'; // Fallback seguro
}

// NO TOPO (igual)
let currentFfmpeg: ChildProcess | null = null;

// NO SERVER - TOTALMENTE CORRIGIDO
const server = http.createServer(async (req, res) => {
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

  // 🔴 MATA FFmpeg anterior SE existir
  if (currentFfmpeg) {
    console.log('🔄 Troca de canal - matando FFmpeg anterior');
    currentFfmpeg.kill('SIGKILL');
    currentFfmpeg.once('close', () => {
      startNewFfmpeg(target, res, req); // PASSA req agora
    });
    return;
  }

  const streamType = await detectStreamType(target);
  if (streamType === 'hls') {
    console.log('⚡ HLS nativo - 0% CPU!');
    proxyHlsDirect(target, req, res);
  } else {
    console.log('🎬 FFmpeg necessário');
    startNewFfmpeg(target, res, req);
  }

  // Inicia novo se não tem anterior
  // startNewFfmpeg(target, res, req);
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
    '-loglevel', 'error',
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

  ffmpeg.stderr.on('data', data => {
    console.error('FFmpeg:', data.toString());
  });

  // Cleanup quando cliente fecha
  req.on('close', () => {
    console.log('⛔ Cliente desconectou');
    if (currentFfmpeg) {
      currentFfmpeg.kill('SIGKILL');
      currentFfmpeg = null;
    }
  });
}



// const server = http.createServer((req, res) => {
//   if (!req.url?.startsWith('/stream')) {
//     res.writeHead(404);
//     return res.end();
//   }

//   const url = new URL(req.url, `http://localhost:${3333}`);
//   const target = url.searchParams.get('url');

//   if (!target) {
//     res.writeHead(400);
//     return res.end('Missing url');
//   }

//   console.log('🎬 Iniciando FFmpeg para:', target);
//   const ffmpegPath = getFfmpegPath();

//   const ffmpeg = spawn(ffmpegPath, [
//     '-loglevel', 'error',

//     // IPTV costuma cair, isso mantém vivo
//     '-reconnect', '1',
//     '-reconnect_streamed', '1',
//     '-reconnect_delay_max', '5',

//     '-i', target,

//     // 🔥 FORÇAR TRANSCODE
//     '-c:v', 'libx264',
//     '-preset', 'veryfast',
//     '-tune', 'zerolatency',
//     '-profile:v', 'baseline',
//     '-level', '3.0',
//     '-c:a', 'aac',
//     '-ar', '44100',
//     '-ac', '2',

//     // 🔥 MP4 STREAMÁVEL
//     '-f', 'mp4',
//     '-movflags', 'frag_keyframe+empty_moov',

//     'pipe:1'
//   ]);

//   res.writeHead(200, {
//     'Content-Type': 'video/mp4',
//     'Access-Control-Allow-Origin': '*',
//     'Accept-Ranges': 'bytes',
//     'Cache-Control': 'no-cache',
//     'Connection': 'keep-alive'
//   });

//   ffmpeg.stdout.pipe(res);

//   ffmpeg.stderr.on('data', data => {
//     console.error('FFmpeg:', data.toString());
//   });

//   req.on('close', () => {
//     console.log('⛔ Cliente desconectou (não vou matar o FFmpeg agora)');
//     // console.log('⛔ Cliente desconectou, encerrando FFmpeg');
//     // ffmpeg.kill('SIGKILL');
//   });
// });

server.listen(3333, () => {
  console.log(`🎥 FFmpeg stream proxy em http://localhost:${3333}`);
});

app.whenReady().then(createWindow);