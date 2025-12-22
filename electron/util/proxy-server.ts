import { app, ipcRenderer, net } from 'electron';
import path from 'path';
import http from 'http';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';

let currentFfmpeg: ChildProcess | null = null;
const durationCache = new Map<string, number>();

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

const handleDurationEndpoint = (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!target) {
    res.writeHead(400);
    return res.end();
  }

  const duration = durationCache.get(target) ?? null;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify({ duration, live: false }));
};

const handleStreamEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');
  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

    // 🔴 MATA FFmpeg anterior SE existir
  await killProcess(currentFfmpeg);

  currentFfmpeg = null;
  startNewFfmpeg(target, res);
};

const handleSavePlaylistEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  console.log(url);
  const target = url.searchParams.get('url');
  const name = url.searchParams.get('name') || 'iptv';

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

  console.log("buscando ", target);

  const response = await fetch(target);
  // return res.text();

  // const response = await net.fetch(decodeURIComponent(target));

  console.log(response);

  if (response.ok) {
    const body = await response.text();
    const filePath = path.join(app.getPath('userData'), `${name}.playlist.vaportv`);
    fs.writeFileSync(filePath, body, 'utf-8');
    // ipcRenderer.invoke('save-playlist', name, body);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, playlistName: name }));
  }

  res.writeHead(response.status);
  return res.end(await response.text());
};

const handleGetLocalPlaylistEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const name = url.searchParams.get('name') || 'iptv';

  res.setHeader('Access-Control-Allow-Origin', '*');
  const filePath = path.join(app.getPath('userData'), 'storage', `${name}.playlist.vaportv`);
  if (!fs.existsSync(filePath)) {
    res.writeHead(500);
    return res.end({ success: false, errorMessage: `File ${name} not found.`});
  }

  const content = fs.readFileSync(filePath, 'utf-8');
  res.writeHead(200, { 'Content-Type': 'text/html' });
  return res.end(content);
};

export const proxyServer = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url?.startsWith('/duration')) {
    return handleDurationEndpoint(req, res);
  }

  if (req.method === 'GET' && req.url?.startsWith('/playlist')) {
    return handleSavePlaylistEndpoint(req, res);
  }

  if (req.method === 'GET' && req.url?.startsWith('/localPlaylist')) {
    return handleGetLocalPlaylistEndpoint(req, res);
  }

  if (req.url?.startsWith('/stream')) {
    return await handleStreamEndpoint(req, res);
  }

  res.writeHead(404);
  return res.end();
});

const killProcess = (process: ChildProcess | null): Promise<void> => {
  return new Promise((resolve) => {
    if (!process) return resolve();

    process.once('close', () => resolve());
    process.kill('SIGKILL');
  });
};

const startNewFfmpeg = (target: string, res: http.ServerResponse) => {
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
    '-preset', 'ultrafast',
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
}