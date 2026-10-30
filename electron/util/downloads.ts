import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { ChildProcess, spawn } from 'child_process';
import { downloadsDir, ensureDir, isInsideDownloads, VIDEO_EXTENSIONS } from './file-storage';
import { getFfmpegPath, probeDuration } from './proxy-server';

const PART_SUFFIX = '.part';
const MAX_REDIRECTS = 5;
const PROGRESS_THROTTLE_MS = 250;

// Providers reject requests without one: the tested Xtream host answers a plain GET with
// no User-Agent with 403 Forbidden, and only serves the file once a player-like UA is sent.
export const USER_AGENT = 'VLC/3.0.20 LibVLC/3.0.20';

export interface DownloadMeta {
  name: string;
  logo?: string | null;
  duration?: number;
  plot?: string | null;
  show?: string | null;
  season?: number | null;
  episode?: number | null;
}

export interface DownloadItem {
  url: string;
  fileName: string;   // without extension — the extension comes from the source url
  /**
   * Subfolder under Downloads/. Episodes pass their series name so a show collects in one place
   * across days; anything without one (movies, recordings) falls back to today's date.
   */
  folder?: string;
  meta: DownloadMeta;
}

export interface DownloadProgress {
  index: number;          // 0-based position in the batch
  total: number;          // batch size
  name: string;
  mode: 'http' | 'remux';
  received: number;       // bytes written so far
  size: number;           // total bytes, 0 when unknown
  percent: number;        // 0-100, -1 when unknown
}

export interface DownloadResult {
  completed: string[];
  failed: string[];
  skipped: string[];
  cancelled: boolean;
}

export interface Sidecar {
  name: string;
  fileName: string;
  poster?: string | null;
  duration: number;
  currentTime: number;
  plot?: string | null;
  show?: string | null;
  season?: number | null;
  episode?: number | null;
  sourceUrl?: string | null;
  downloadedAt?: string;
}

export interface LocalVideo {
  name: string;
  fileName: string;
  filePath: string;
  folder: string;
  poster: string | null;   // absolute path, served through /local-image
  duration: number;
  currentTime: number;
  plot: string | null;
  show: string | null;
  season: number | null;
  episode: number | null;
  size: number;
}

export interface LocalFolder {
  name: string;
  isRoot: boolean;
  videos: LocalVideo[];
}

/**
 * The active job's handles. Deliberately separate from proxy-server's `currentFfmpeg`:
 * every /stream request and the kill-process IPC kill that one, which would tear down a
 * download the moment the user played something (and vice versa).
 */
let activeJob: {
  cancelled: boolean;
  req?: http.ClientRequest;
  stream?: fs.WriteStream;
  ffmpeg?: ChildProcess;
} | null = null;

export const todayFolder = (): string => {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  // Local date on purpose — toISOString() would roll over a day early/late depending on the timezone.
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const sanitize = (name: string): string => {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  return (cleaned || 'video').slice(0, 120);
};

const extensionFor = (url: string): string => {
  const ext = path.extname(new URL(url, 'http://x').pathname).toLowerCase();
  return VIDEO_EXTENSIONS.includes(ext) ? ext : '.mp4';
};

/**
 * Is this exact title already downloaded in this folder? Matched on the base name across every
 * video extension, because the remux fallback can turn an .mkv source into an .mp4 on disk.
 */
export const existingVideo = (dir: string, base: string): string | null => {
  try {
    const found = fs.readdirSync(dir).find(file =>
      VIDEO_EXTENSIONS.includes(path.extname(file).toLowerCase()) &&
      path.basename(file, path.extname(file)).toLowerCase() === base.toLowerCase()
    );
    return found ? path.join(dir, found) : null;
  } catch {
    return null;
  }
};

export const uniquePath = (dir: string, base: string, ext: string): string => {
  let candidate = path.join(dir, `${base}${ext}`);
  let counter = 2;
  while (fs.existsSync(candidate) || fs.existsSync(candidate + PART_SUFFIX)) {
    candidate = path.join(dir, `${base} (${counter++})${ext}`);
  }
  return candidate;
};

const sidecarPathFor = (filePath: string): string =>
  path.join(path.dirname(filePath), `${path.basename(filePath, path.extname(filePath))}.json`);

const readSidecar = (filePath: string): Sidecar | null => {
  try {
    const sidecar = sidecarPathFor(filePath);
    if (!fs.existsSync(sidecar)) return null;
    return JSON.parse(fs.readFileSync(sidecar, 'utf-8')) as Sidecar;
  } catch {
    return null;
  }
};

export const writeSidecar = (filePath: string, data: Sidecar) => {
  try {
    fs.writeFileSync(sidecarPathFor(filePath), JSON.stringify(data, null, 2), 'utf-8');
  } catch {}
};

export const safeUnlink = (filePath: string) => {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
};

/**
 * Windows can still hold a lock on a just-written file (antivirus, indexer), so a rename may
 * fail with EPERM for a moment. Returns false instead of throwing — a single failed file must
 * never abort the rest of a batch.
 */
export const renameWithRetry = async (from: string, to: string, attempts = 4): Promise<boolean> => {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      fs.renameSync(from, to);
      return true;
    } catch (e) {
      if (attempt === attempts) {
        console.error('⬇️ Could not rename', from, '->', to, (e as Error).message);
        return false;
      }
      await new Promise(resolve => setTimeout(resolve, 200 * attempt));
    }
  }
  return false;
};

/**
 * Duration of a file on disk. Separate from the proxy server's probe, which sends HTTP-only
 * reconnect flags that make FFmpeg exit before it prints anything for a local input.
 * Resolves 0 rather than rejecting — a missing duration is not worth failing a download over.
 */
export const probeLocalDuration = (filePath: string): Promise<number> => {
  return new Promise(resolve => {
    if (!fs.existsSync(filePath)) return resolve(0);

    const ffmpeg = spawn(getFfmpegPath(), [
      '-hide_banner', '-loglevel', 'info',
      '-i', filePath,
      '-t', '1', '-f', 'null', '-',
    ]);

    let duration = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(duration);
    };

    const timeout = setTimeout(() => {
      try { ffmpeg.kill('SIGKILL'); } catch {}
      finish();
    }, 15000);

    ffmpeg.stderr.on('data', data => {
      const match = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(data.toString());
      if (match && !duration) {
        duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        try { ffmpeg.kill('SIGKILL'); } catch {}
        finish();
      }
    });

    ffmpeg.once('error', finish);
    ffmpeg.once('exit', finish);
  });
};

// What Chromium decodes by itself. HEVC is left out because it depends on the GPU. AC3, E-AC3,
// DTS and MP2 are not in Electron's build, and given one of those Chromium plays the picture
// and silently drops the sound — no error, so nothing to fall back on. Those all transcode.
const DIRECT_CONTAINERS = ['mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm'];
const DIRECT_VIDEO_CODECS = ['h264', 'vp8', 'vp9', 'av1'];
const DIRECT_AUDIO_CODECS = ['aac', 'mp3', 'opus', 'vorbis', 'flac'];

const isDirectlyPlayable = (header: string): boolean => {
  const container = /Input #0, (.+?), from /.exec(header)?.[1];
  if (!container || !DIRECT_CONTAINERS.includes(container)) return false;

  // Cover art is stored as a video stream. Chromium ignores it, so it must not count here.
  const streams = [...header.matchAll(/Stream #\d+:\d+.*?: (Video|Audio): (\w+).*/g)]
    .filter(([line]) => !line.includes('(attached pic)'));
  const video = streams.filter(([, type]) => type === 'Video');
  const audio = streams.filter(([, type]) => type === 'Audio');

  return video.length > 0
    && video.every(([, , codec]) => DIRECT_VIDEO_CODECS.includes(codec))
    && audio.every(([, , codec]) => DIRECT_AUDIO_CODECS.includes(codec));
};

/**
 * Whether a file on disk can go to <video> untouched (through /local-file) instead of being
 * transcoded by /stream. Given no output file, FFmpeg prints the input's header and exits
 * without decoding anything, so this takes a fraction of a second.
 */
export const canPlayDirectly = (filePath: string): Promise<boolean> => {
  return new Promise(resolve => {
    if (!fs.existsSync(filePath)) return resolve(false);

    const ffmpeg = spawn(getFfmpegPath(), ['-hide_banner', '-i', filePath]);

    let header = '';
    let settled = false;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };

    const timeout = setTimeout(() => {
      try { ffmpeg.kill('SIGKILL'); } catch {}
      finish(false);
    }, 15000);

    ffmpeg.stderr.on('data', data => { header += data.toString(); });
    ffmpeg.once('error', () => finish(false));
    ffmpeg.once('close', () => finish(isDirectlyPlayable(header)));
  });
};

/** Removes `.part` leftovers from a hard quit (before-quit calls app.exit(0) with no cleanup). */
export const cleanupPartials = () => {
  const root = downloadsDir();
  if (!fs.existsSync(root)) return;

  const removeIn = (dir: string) => {
    try {
      for (const file of fs.readdirSync(dir)) {
        if (file.endsWith(PART_SUFFIX)) safeUnlink(path.join(dir, file));
      }
    } catch {}
  };

  removeIn(root);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) removeIn(path.join(root, entry.name));
  }
};

const requestWithRedirects = (
  url: string,
  redirectsLeft: number,
  onResponse: (res: http.IncomingMessage) => void,
  onError: (err: Error) => void,
) => {
  if (activeJob?.cancelled) return onError(new Error('cancelled'));

  const client = url.startsWith('https:') ? https : http;
  const req = client.get(url, { headers: { 'User-Agent': USER_AGENT, 'Accept': '*/*' } }, res => {
    const status = res.statusCode ?? 0;
    const location = res.headers.location;

    // The provider 302s to a tokenized origin, so following redirects is mandatory.
    if (status >= 300 && status < 400 && location) {
      res.resume();
      if (redirectsLeft <= 0) return onError(new Error('Too many redirects'));
      return requestWithRedirects(new URL(location, url).toString(), redirectsLeft - 1, onResponse, onError);
    }

    if (status < 200 || status >= 300) {
      res.resume();
      return onError(new Error(`HTTP ${status}`));
    }

    onResponse(res);
  });

  req.on('error', onError);
  if (activeJob) activeJob.req = req;
};

/** Attempt 1: byte-for-byte copy. Resolves the finished part-file path, rejects on any failure. */
const downloadViaHttp = (
  item: DownloadItem,
  partPath: string,
  report: (received: number, size: number) => void,
): Promise<void> => {
  return new Promise((resolve, reject) => {
    const stream = fs.createWriteStream(partPath);
    if (activeJob) activeJob.stream = stream;

    let received = 0;
    let size = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(err);
    };

    // Attached before the request so a write failure (bad path, disk full) is caught even if it
    // happens before any response arrives — an unhandled 'error' here would take the app down.
    stream.on('error', fail);

    requestWithRedirects(item.url, MAX_REDIRECTS, res => {
      size = parseInt(res.headers['content-length'] ?? '0', 10) || 0;

      res.on('data', chunk => {
        received += chunk.length;
        report(received, size);
      });

      res.on('error', fail);

      res.pipe(stream);

      // 'close' rather than 'finish': the file descriptor is only released afterwards, and
      // renaming a file that still has an open handle fails with EPERM on Windows.
      stream.on('close', () => {
        if (settled) return;
        // A socket that ends early still closes the stream; treating that as success would
        // publish a truncated video to the Downloads page.
        if (size > 0 && received < size) {
          settled = true;
          return reject(new Error(`Incomplete download (${received}/${size} bytes)`));
        }
        settled = true;
        report(received, size || received);
        resolve();
      });
    }, fail);
  });
};

/** Attempt 2: remux with -c copy. Handles sources a plain GET cannot serve. */
const downloadViaRemux = async (
  item: DownloadItem,
  partPath: string,
  report: (received: number, size: number) => void,
): Promise<void> => {
  let durationSecs = item.meta.duration ?? 0;
  if (!durationSecs) {
    try {
      durationSecs = await probeDuration(item.url);
    } catch {
      durationSecs = 0;
    }
  }

  if (activeJob?.cancelled) throw new Error('cancelled');

  return new Promise((resolve, reject) => {
    const flags = [
      '-hide_banner', '-loglevel', 'error',
      '-user_agent', USER_AGENT,
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-i', item.url,
      '-c', 'copy',
      // Matroska only accepts video/audio/subtitles — "-map 0" pulls in data streams
      // (real provider files carry them) and makes the muxer refuse to write a header.
      '-map', '0:v?', '-map', '0:a?', '-map', '0:s?',
      '-f', 'matroska',
      '-progress', 'pipe:1',
      '-y', partPath,
    ];

    const ffmpeg = spawn(getFfmpegPath(), flags);
    if (activeJob) activeJob.ffmpeg = ffmpeg;

    let stderr = '';

    ffmpeg.stdout.on('data', data => {
      // -progress emits key=value lines; out_time_us against the probed duration gives the percent.
      for (const line of data.toString().split('\n')) {
        const [key, value] = line.split('=');
        if (key === 'total_size') {
          const written = parseInt(value, 10) || 0;
          if (!durationSecs) report(written, 0);
        }
        if (key === 'out_time_us' && durationSecs > 0) {
          const seconds = (parseInt(value, 10) || 0) / 1_000_000;
          const fraction = Math.min(seconds / durationSecs, 1);
          const written = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
          report(written, fraction > 0 ? Math.round(written / fraction) : 0);
        }
      }
    });

    ffmpeg.stderr.on('data', data => { stderr += data.toString(); });

    ffmpeg.on('error', reject);

    ffmpeg.on('close', code => {
      if (activeJob?.ffmpeg === ffmpeg) activeJob.ffmpeg = undefined;
      if (activeJob?.cancelled) return reject(new Error('cancelled'));
      if (code === 0) return resolve();
      reject(new Error(`FFmpeg exited with ${code}: ${stderr.trim().slice(0, 300)}`));
    });
  });
};

export const downloadPoster = (url: string, destination: string, redirectsLeft = MAX_REDIRECTS): Promise<void> => {
  return new Promise(resolve => {
    const stream = fs.createWriteStream(destination);
    let settled = false;

    // Best effort only — a missing poster must never fail the video download.
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      if (!ok) safeUnlink(destination);
      resolve();
    };

    // Attached before the request: an open/write failure emits 'error' with no listener
    // otherwise, which crashes the process rather than skipping the poster.
    stream.on('error', () => done(false));

    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': USER_AGENT } }, res => {
      const status = res.statusCode ?? 0;

      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return done(false);
        // Close this stream first — the retry opens the same destination again, and two
        // handles writing one file interleave their output.
        settled = true;
        stream.destroy();
        return downloadPoster(new URL(res.headers.location, url).toString(), destination, redirectsLeft - 1)
          .then(resolve);
      }

      if (status !== 200) {
        res.resume();
        return done(false);
      }

      res.on('error', () => done(false));
      stream.on('close', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      res.pipe(stream);
    });

    req.on('error', () => done(false));
    req.setTimeout(15000, () => { req.destroy(); done(false); });
  });
};

export const startDownload = async (
  items: DownloadItem[],
  onProgress: (progress: DownloadProgress) => void,
): Promise<DownloadResult> => {
  if (activeJob) return { completed: [], failed: [], skipped: [], cancelled: false };

  activeJob = { cancelled: false };
  const result: DownloadResult = { completed: [], failed: [], skipped: [], cancelled: false };

  try {
    for (let index = 0; index < items.length; index++) {
      if (activeJob.cancelled) break;

      const item = items[index];
      // Per item, not per batch: episodes go to their series folder, everything else to today's.
      const dateDir = ensureDir(path.join(downloadsDir(), item.folder ? sanitize(item.folder) : todayFolder()));
      const base = sanitize(item.fileName);

      // Already there — don't fetch it again. This is what stops a season downloaded over
      // several days from collecting duplicates.
      if (existingVideo(dateDir, base)) {
        result.skipped.push(item.meta.name);
        continue;
      }

      let target = uniquePath(dateDir, base, extensionFor(item.url));
      let partPath = target + PART_SUFFIX;

      let lastEmit = 0;
      const makeReporter = (mode: 'http' | 'remux') => (received: number, size: number) => {
        const now = Date.now();
        const isFinal = size > 0 && received >= size;
        if (!isFinal && now - lastEmit < PROGRESS_THROTTLE_MS) return;
        lastEmit = now;
        onProgress({
          index,
          total: items.length,
          name: item.meta.name,
          mode,
          received,
          size,
          percent: size > 0 ? Math.min(Math.round((received / size) * 100), 100) : -1,
        });
      };

      let ok = false;

      try {
        onProgress({ index, total: items.length, name: item.meta.name, mode: 'http', received: 0, size: 0, percent: -1 });
        await downloadViaHttp(item, partPath, makeReporter('http'));
        ok = true;
      } catch (httpError) {
        safeUnlink(partPath);
        if (activeJob.cancelled) break;

        console.log(`⬇️ Raw copy failed for "${item.meta.name}", retrying with FFmpeg:`, (httpError as Error).message);

        // Matroska takes any codec combination -c copy can produce, unlike mp4.
        target = uniquePath(dateDir, base, '.mkv');
        partPath = target + PART_SUFFIX;
        lastEmit = 0;

        try {
          onProgress({ index, total: items.length, name: item.meta.name, mode: 'remux', received: 0, size: 0, percent: -1 });
          await downloadViaRemux(item, partPath, makeReporter('remux'));
          ok = true;
        } catch (remuxError) {
          safeUnlink(partPath);
          if (!activeJob.cancelled) {
            console.error(`⬇️ Remux also failed for "${item.meta.name}":`, (remuxError as Error).message);
            result.failed.push(item.meta.name);
          }
        }
      }

      activeJob.req = undefined;
      activeJob.stream = undefined;

      if (activeJob.cancelled) {
        safeUnlink(partPath);
        break;
      }

      if (!ok) continue;

      if (!await renameWithRetry(partPath, target)) {
        // One stubborn file must not abort the rest of a series batch.
        result.failed.push(item.meta.name);
        continue;
      }

      let duration = item.meta.duration ?? 0;
      if (!duration) duration = await probeLocalDuration(target);

      let poster: string | null = null;
      if (item.meta.logo && /^https?:/i.test(item.meta.logo)) {
        const posterName = `${path.basename(target, path.extname(target))}.jpg`;
        await downloadPoster(item.meta.logo, path.join(dateDir, posterName));
        if (fs.existsSync(path.join(dateDir, posterName))) poster = posterName;
      }

      writeSidecar(target, {
        name: item.meta.name,
        fileName: path.basename(target),
        poster,
        duration,
        currentTime: 0,
        plot: item.meta.plot ?? null,
        show: item.meta.show ?? null,
        season: item.meta.season ?? null,
        episode: item.meta.episode ?? null,
        sourceUrl: item.url,
        downloadedAt: new Date().toISOString(),
      });

      result.completed.push(path.basename(target));
    }

    result.cancelled = activeJob.cancelled;
    return result;
  } finally {
    activeJob = null;
  }
};

export const cancelDownload = () => {
  if (!activeJob) return;
  activeJob.cancelled = true;
  try { activeJob.req?.destroy(); } catch {}
  try { activeJob.stream?.destroy(); } catch {}
  try { activeJob.ffmpeg?.kill('SIGKILL'); } catch {}
};

export const isDownloading = () => !!activeJob;

const toLocalVideo = (dir: string, folderName: string, isRoot: boolean, fileName: string): LocalVideo => {
  const filePath = path.join(dir, fileName);
  const sidecar = readSidecar(filePath);
  const posterPath = sidecar?.poster ? path.join(dir, sidecar.poster) : null;

  let size = 0;
  try { size = fs.statSync(filePath).size; } catch {}

  return {
    // Everything falls back to the file itself: a video copied in by hand needs no sidecar.
    name: sidecar?.name || path.basename(fileName, path.extname(fileName)),
    fileName,
    filePath,
    folder: folderName,
    poster: posterPath && fs.existsSync(posterPath) ? posterPath : null,
    duration: sidecar?.duration ?? 0,
    currentTime: sidecar?.currentTime ?? 0,
    plot: sidecar?.plot ?? null,
    show: sidecar?.show ?? null,
    season: sidecar?.season ?? null,
    episode: sidecar?.episode ?? null,
    size,
  };
};

const listVideoFiles = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isFile() && VIDEO_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()))
      .map(entry => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
};

/** Reads the Downloads tree off disk. Driven by the video files, not by the sidecars. */
export const listDownloads = (): LocalFolder[] => {
  const root = downloadsDir();
  if (!fs.existsSync(root)) return [];

  const folders: LocalFolder[] = [];

  // Files dropped straight into Downloads/ still need to be reachable.
  const rootVideos = listVideoFiles(root);
  if (rootVideos.length) {
    folders.push({
      name: '',
      isRoot: true,
      videos: rootVideos.map(file => toLocalVideo(root, '', true, file)),
    });
  }

  // Named folders (series) first and alphabetical, since those are the ones you go looking for
  // by name; date folders after them, newest first.
  const isDateFolder = (name: string) => /^\d{4}-\d{2}-\d{2}$/.test(name);
  const dirs = fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((a, b) => {
      const aIsDate = isDateFolder(a);
      const bIsDate = isDateFolder(b);
      if (aIsDate !== bIsDate) return aIsDate ? 1 : -1;
      return aIsDate ? b.localeCompare(a) : a.localeCompare(b);
    });

  for (const name of dirs) {
    const videos = listVideoFiles(path.join(root, name))
      .map(file => toLocalVideo(path.join(root, name), name, false, file));
    if (videos.length) folders.push({ name, isRoot: false, videos });
  }

  return folders;
};

export const countDownloads = (): number =>
  listDownloads().reduce((total, folder) => total + folder.videos.length, 0);

export const deleteDownload = (filePath: string): boolean => {
  if (!isInsideDownloads(filePath) || !fs.existsSync(filePath)) return false;

  const sidecar = readSidecar(filePath);
  const dir = path.dirname(filePath);

  if (sidecar?.poster) safeUnlink(path.join(dir, sidecar.poster));
  safeUnlink(sidecarPathFor(filePath));
  safeUnlink(filePath);

  // Drop the folder once its last video is gone, so the Local page stops listing it.
  try {
    if (path.resolve(dir) !== path.resolve(downloadsDir()) && fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  } catch {}

  return true;
};

/** Stores the resume position (and a probed duration) without touching the database. */
export const saveDownloadProgress = (filePath: string, currentTime: number, duration?: number) => {
  if (!isInsideDownloads(filePath) || !fs.existsSync(filePath)) return;

  const existing = readSidecar(filePath);
  writeSidecar(filePath, {
    name: existing?.name || path.basename(filePath, path.extname(filePath)),
    fileName: path.basename(filePath),
    poster: existing?.poster ?? null,
    duration: duration && duration > 0 ? duration : (existing?.duration ?? 0),
    currentTime: Math.floor(currentTime),
    plot: existing?.plot ?? null,
    show: existing?.show ?? null,
    season: existing?.season ?? null,
    episode: existing?.episode ?? null,
    sourceUrl: existing?.sourceUrl ?? null,
    downloadedAt: existing?.downloadedAt,
  });
};
