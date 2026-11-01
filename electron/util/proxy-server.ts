import { app } from 'electron';
import path from 'path';
import http from 'http';
import { ChildProcess, spawn } from 'child_process';
import { pipeline } from 'stream';
import fs from 'fs';
import { getPlaylistFilePath, isInsideDownloads, savePlaylist } from './file-storage';

let currentFfmpeg: ChildProcess | null = null;
let currentRadioFfmpeg: ChildProcess | null = null;
let streamGeneration = 0;
let radioStreamGeneration = 0;
const durationCache = new Map<string, number>();

const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];


export const killGlobalProcess = async () => {
  if (!!currentFfmpeg) await killProcess(currentFfmpeg);
}

const isVod = (url: string): boolean => {
  const lower = url.toLowerCase();
  return VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
}

export const getFfmpegPath = (): string => {
  const isDev = !app.isPackaged;

  let resolved: string;

  if (process.platform === 'darwin') {
    resolved = isDev
      ? path.join(process.cwd(), 'resources', 'ffmpeg-mac', 'ffmpeg')
      : path.join(process.resourcesPath, 'ffmpeg-mac', 'ffmpeg');
  } else if (process.platform === 'win32') {
    resolved = isDev
      ? path.join(process.cwd(), 'resources', 'ffmpeg-win', 'bin', 'ffmpeg.exe')
      : path.join(process.resourcesPath, 'ffmpeg-win', 'ffmpeg.exe');
  } else {
    resolved = isDev
      ? path.join(process.cwd(), 'resources', 'ffmpeg-linux', 'ffmpeg')
      : path.join(process.resourcesPath, 'ffmpeg-linux', 'ffmpeg');
  }

  if (!fs.existsSync(resolved)) {
    throw new Error(`FFmpeg binary not found at: ${resolved}`);
  }

  return resolved;
}

const handleDurationEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!target) {
    res.writeHead(400);
    return res.end();
  }

  try {
    const duration = !durationCache.has(target) ? await probeWithRetry(target) : durationCache.get(target);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ duration, live: false }));
  } catch {
    // A rejected probe would otherwise escape this async handler and the request would never be
    // answered, leaving the player awaiting getDuration() forever. Only the failure path changes.
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ duration: 0, live: false }));
  }
};

const handleStreamEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');
  const seekTo = parseFloat(url.searchParams.get('seek') || '0');

  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

  // Downloaded videos are played from disk through this endpoint, but nothing else may be:
  // the server listens on every interface with `Access-Control-Allow-Origin: *`, so without
  // this any web page or LAN host could stream arbitrary local media out of the machine.
  if (!isRemoteUrl(target) && !isInsideDownloads(target)) {
    res.writeHead(403);
    return res.end();
  }

  const myGeneration = ++streamGeneration;

  await killProcess(currentFfmpeg);
  currentFfmpeg = null;

  if (myGeneration !== streamGeneration) {
    res.writeHead(409);
    return res.end();
  }

  startNewFfmpeg(target, res, seekTo);
};

const handleRadioStreamEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('url');

  if (!target) {
    res.writeHead(400);
    return res.end('Missing url');
  }

  const myGeneration = ++radioStreamGeneration;

  await killProcess(currentRadioFfmpeg);
  currentRadioFfmpeg = null;

  if (myGeneration !== radioStreamGeneration) {
    res.writeHead(409);
    return res.end();
  }

  const ffmpegPath = getFfmpegPath();
  const flags = [
    '-hide_banner', '-loglevel', 'error',
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
    '-i', target,
    '-vn',
    '-c:a', 'libmp3lame',
    '-ar', '44100',
    '-ac', '2',
    '-f', 'mp3',
    'pipe:1',
  ];

  const ffmpeg = spawn(ffmpegPath, flags);
  currentRadioFfmpeg = ffmpeg;

  res.writeHead(200, {
    'Content-Type': 'audio/mpeg',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });

  res.on('close', async () => {
    if (ffmpeg && !ffmpeg.killed) await killProcess(ffmpeg);
  });

  ffmpeg.stdout.pipe(res);

  ffmpeg.on('close', () => {
    if (currentRadioFfmpeg === ffmpeg) currentRadioFfmpeg = null;
  });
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

  const response = await fetch(target);
  if (response.ok) {
    const body = await response.text();
    savePlaylist(name, body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, playlistName: name }));
  }

  res.writeHead(response.status);
  return res.end(await response.text());
};

const handleUploadPlaylistEndpoint = (req: http.IncomingMessage, res: http.ServerResponse) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method !== 'POST') {
    res.writeHead(405);
    return res.end();
  }

  const contentType = req.headers['content-type'];

  if (!contentType?.startsWith('multipart/form-data')) {
    res.writeHead(400);
    return res.end('Invalid content type');
  }

  const boundary = '--' + contentType.split('boundary=')[1];
  const chunks: Buffer[] = [];

  req.on('data', chunk => {
    chunks.push(chunk);
  });

  req.on('end', () => {
    const rawData = Buffer.concat(chunks);
    const parts = rawData.toString().split(boundary);
    let name = "iptv";

    for (const part of parts) {
      if (part.includes('name="name"')) {
        const [, value] = part.split('\r\n\r\n');
        if (value) {
          name = value.replace(/\r\n$/, '').trim();
        }
      }

      if (part.includes('name="file"')) {
        const [, fileContent] = part.split('\r\n\r\n');

        if (!fileContent) continue;

        const clean = fileContent.replace(/\r\n--$/, '');
        savePlaylist(name, clean);
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, playlistName: name }));
  });
};


const handleGetLocalPlaylistEndpoint = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const name = url.searchParams.get('name') || 'iptv';

  res.setHeader('Access-Control-Allow-Origin', '*');

  if (!fs.existsSync(getPlaylistFilePath(name))) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: false,
      errorMessage: `File ${name} not found.`,
    }));
  }

  const content = fs.readFileSync(getPlaylistFilePath(name), 'utf-8');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  return res.end(content);
};

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

// Serves posters saved next to a downloaded video. The renderer runs from file:// (production)
// or http://localhost:4200 (dev), so it cannot point an <img> at a local path directly.
const handleLocalImageEndpoint = (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('path');

  res.setHeader('Access-Control-Allow-Origin', '*');

  if (!target || !isInsideDownloads(target) || !fs.existsSync(target)) {
    res.writeHead(404);
    return res.end();
  }

  const contentType = IMAGE_CONTENT_TYPES[path.extname(target).toLowerCase()];
  if (!contentType) {
    res.writeHead(415);
    return res.end();
  }

  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });

  const stream = fs.createReadStream(target);
  // Deleting a download while its poster is loading would otherwise raise an unhandled
  // 'error' event and take the whole main process down.
  stream.on('error', () => res.destroy());
  return stream.pipe(res);
};

const VIDEO_CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
};

// Serves a downloaded video from disk as a plain file with byte ranges, for the files Chromium
// decodes itself (see readMediaHeader). <video> then seeks on its own by requesting another
// range, where /stream has to kill and respawn a transcode for every seek.
const handleLocalFileEndpoint = (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', `http://localhost:${3333}`);
  const target = url.searchParams.get('path');

  res.setHeader('Access-Control-Allow-Origin', '*');

  // Same rule as /stream: nothing outside Downloads may be read through this server.
  if (!target || !isInsideDownloads(target)) {
    res.writeHead(404);
    return res.end();
  }

  const contentType = VIDEO_CONTENT_TYPES[path.extname(target).toLowerCase()];
  if (!contentType) {
    res.writeHead(415);
    return res.end();
  }

  return serveRangedFile(req,res,target,contentType);
};

const handleBackgroundEndpoint = (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url ?? '', 'http://localhost:3333');
  const name = url.searchParams.get('name');
  if (!name || path.basename(name)!==name) return res.writeHead(404).end();
  const contentType = VIDEO_CONTENT_TYPES[path.extname(name).toLowerCase()] ?? IMAGE_CONTENT_TYPES[path.extname(name).toLowerCase()];
  if (!contentType) return res.writeHead(415).end();
  res.setHeader('Access-Control-Allow-Origin','*');
  return serveRangedFile(req,res,path.join(app.getPath('userData'),'backgrounds',name),contentType);
};

const serveRangedFile = (req: http.IncomingMessage, res: http.ServerResponse, target: string, contentType: string) => {
  let size: number;
  try {
    size = fs.statSync(target).size;
  } catch {
    res.writeHead(404);
    return res.end();
  }

  const headers: http.OutgoingHttpHeaders = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = size - 1;

  // Only the single-range form browsers send for media. Anything else gets the whole file,
  // which is a valid answer to a Range request.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else {
      // "bytes=-N" asks for the last N bytes.
      start = Math.max(size - Number(range[2]), 0);
    }

    if (start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }

    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': size });
  }

  // An empty file has no byte range to read.
  if (req.method === 'HEAD' || size === 0) return res.end();

  // pipeline() closes the file when the browser drops the request, which it does on every
  // seek. A bare pipe() would leave the handle open, and on Windows that blocks deleting it.
  pipeline(fs.createReadStream(target, { start, end }), res, () => {});
};

export const proxyServer = http.createServer(async (req, res) => {
  try {
  if ((req.method === 'GET' || req.method === 'HEAD') && req.url?.startsWith('/background?')) return handleBackgroundEndpoint(req,res);
  if (req.url === '/kill-ffmpeg') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!!currentFfmpeg) await killProcess(currentFfmpeg);
    currentFfmpeg = null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (req.method === 'GET' && req.url?.startsWith('/duration')) {
    return handleDurationEndpoint(req, res);
  }

  if (req.method === 'GET' && req.url?.startsWith('/playlist')) {
    return handleSavePlaylistEndpoint(req, res);
  }

  if (req.url?.startsWith('/upload-playlist')) {
    return handleUploadPlaylistEndpoint(req, res);
  }

  if (req.method === 'GET' && req.url?.startsWith('/localPlaylist')) {
    return handleGetLocalPlaylistEndpoint(req, res);
  }

  if (req.method === 'GET' && req.url?.startsWith('/local-image')) {
    return handleLocalImageEndpoint(req, res);
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && req.url?.startsWith('/local-file')) {
    return handleLocalFileEndpoint(req, res);
  }

  if (req.url?.startsWith('/radio-stream')) {
    return await handleRadioStreamEndpoint(req, res);
  }

  if (req.url?.startsWith('/stream')) {
    return await handleStreamEndpoint(req, res);
  }

  res.writeHead(404);
  return res.end();
  } catch {
    if (!res.destroyed) { if (!res.headersSent) res.writeHead(500); res.end(); }
  }
});

const killProcess = (proc: ChildProcess | null): Promise<void> => {
  return new Promise((resolve) => {
    if (!proc || proc.killed) return resolve();

    const cleanup = () => {
      proc.removeAllListeners();
      resolve();
    };

    proc.once('close', cleanup);
    proc.once('exit', cleanup);

    try {
      if (!proc.kill('SIGKILL')) cleanup();
    } catch {
      cleanup();
    }
  });
};

/**
 * Flags for playing a downloaded file from disk. Kept separate from getFlags on purpose:
 * the streaming flags carry HTTP-only options (-reconnect*) that make FFmpeg exit
 * immediately when the input is a local path.
 */
const getLocalFileFlags = (filePath: string, seekTo: number) => {
  const isMac = process.platform === 'darwin';

  const preInputFlags = ['-hide_banner', '-loglevel', 'error'];
  if (seekTo > 0 && !isMac) preInputFlags.push('-ss', seekTo.toString());

  const postInputFlags: string[] = [];
  if (seekTo > 0 && isMac) postInputFlags.push('-ss', seekTo.toString());

  return [
    ...preInputFlags,
    '-i', filePath,
    ...postInputFlags,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-profile:v', 'baseline',
    '-level', '3.0',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-ar', '44100',
    '-ac', '2',
    '-avoid_negative_ts', 'make_zero',
    '-fflags', '+genpts',
    '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof+faststart',
    'pipe:1'
  ];
}

const isRemoteUrl = (url: string) => /^https?:/i.test(url);

const getFlags = (url: string, seekTo: number) => {
  // Downloaded videos are played through this same endpoint, but from disk.
  if (!isRemoteUrl(url)) return getLocalFileFlags(url, seekTo);

  const liveFlags = [
    '-hide_banner',
    '-loglevel', 'info',
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '5',
    '-i', url,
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
  ];

  if (!isVod(url)) return liveFlags;

  const isMac = process.platform === 'darwin';

  // macOS FFmpeg (evermeet.cx): -reconnect_streamed causes a byte-range request on open
  // that the server rejects, producing "Stream ends prematurely at 0". Leave it out on mac.
  const preInputFlags = isMac
    ? ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_delay_max', '5']
    : ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'];

  // macOS: output seeking (-ss after -i) — avoids HTTP range request issues
  // Linux/Windows: input seeking (-ss before -i) — faster, jumps to keyframe directly
  if (seekTo > 0 && !isMac) {
    preInputFlags.push('-ss', seekTo.toString());
  }

  const postInputFlags: string[] = [];
  if (seekTo > 0 && isMac) {
    postInputFlags.push('-ss', seekTo.toString());
  }

  return [
    ...preInputFlags,
    '-i', url,
    ...postInputFlags,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-profile:v', 'baseline',
    '-level', '3.0',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-ar', '44100',
    '-ac', '2',
    '-avoid_negative_ts', 'make_zero',
    '-fflags', '+genpts',
    '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof+faststart',
    'pipe:1'
  ];
}

const startNewFfmpeg = (target: string, res: http.ServerResponse, seekTo: number) => {
  console.log('🎬 Iniciando FFmpeg para:', target);
  const ffmpegPath = getFfmpegPath();

  const ffmpeg = spawn(ffmpegPath, getFlags(target, seekTo));

  currentFfmpeg = ffmpeg;

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  res.on('close', async () => {
    if (ffmpeg && !ffmpeg.killed) {
      await killProcess(ffmpeg);
    }
  });

  ffmpeg.stdout.pipe(res);

  ffmpeg.on('close', (code) => {
    console.log(`⚰️ FFmpeg morreu (code ${code ?? 'null'})`);
    if (currentFfmpeg === ffmpeg) currentFfmpeg = null;
  });

  ffmpeg.stderr.on('data', (data) => {
    if (process.platform === 'darwin') console.log('[ffmpeg]', data.toString());
  });
}

const probeWithRetry = async (target: string, retries = 5, delayMs = 500): Promise<number> => {
  let lastError: any;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      console.log(`🔍 Probe tentativa ${attempt}/${retries}`);
      const duration = await probeDuration(target);
      return duration;
    } catch (err) {
      lastError = err;
      console.warn(`⚠️ Probe falhou (${attempt}/${retries})`);

      if (attempt < retries) {
        await new Promise(res => setTimeout(res, delayMs));
      }
    }
  }

  throw lastError;
};


export const probeDuration = async (target: string): Promise<number> => {
  return new Promise((resolve, reject) => {

    if (!!durationCache.get(target)) {
      return resolve(durationCache.get(target)!);
    }

    const ffmpegPath = getFfmpegPath();

    const reconnectFlags = process.platform === 'darwin'
      ? ['-reconnect', '1', '-reconnect_delay_max', '5']
      : ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'];

    const flags = [
      '-hide_banner',
      '-loglevel', 'info',
      ...reconnectFlags,
      '-i', target,
      '-t', '10',
      '-f', 'null',
      '-'
    ];

    console.log('🔍 Iniciando probe (timeout 10s)');

    const ffmpeg = spawn(ffmpegPath, flags);
    let duration = 0;
    let found = false;

    ffmpeg.stderr.on('data', data => {
      const line = data.toString();
      // console.log('PROBE:', line);

      const match = line.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (match && !found) {
        const h = Number(match[1]);
        const m = Number(match[2]);
        const s = Number(match[3]);
        duration = h * 3600 + m * 60 + s;
        found = true;
        durationCache.set(target, duration);
        console.log('⏱️ Duration FINAL:', duration);
        ffmpeg.kill('SIGKILL');  // 🔥 MATA IMEDIATO!
        resolve(duration);
      }
    });

    // Timeout safety
    const timeout = setTimeout(() => {
      console.log('fim 10s')
      if (!found) {
        ffmpeg.kill('SIGKILL');
        console.log('fim 10s 2')
        reject(new Error('Probe timeout'));
      }
    }, 10000);

    ffmpeg.once('exit', (code) => {
      clearTimeout(timeout);
      if (!found) reject(new Error(`Probe exited with code ${code}`));
    });
  });
};
