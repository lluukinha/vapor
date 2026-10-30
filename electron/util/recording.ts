import path from 'path';
import fs from 'fs';
import { ChildProcess, spawn } from 'child_process';
import { downloadsDir, ensureDir } from './file-storage';
import { getFfmpegPath } from './proxy-server';
import { readMediaHeader } from './media-header';
import {
  downloadPoster,
  probeLocalDuration,
  renameWithRetry,
  safeUnlink,
  sanitize,
  todayFolder,
  uniquePath,
  USER_AGENT,
  writeSidecar,
} from './downloads';

// Not ".part": cleanupPartials() deletes those on startup, which would throw away a recording
// that a crash left behind. These are recovered instead — see recoverStrayRecordings().
const REC_SUFFIX = '.rec.ts';
const GRACEFUL_STOP_MS = 3000;
const DISK_CHECK_MS = 30_000;
const MIN_FREE_BYTES = 1024 * 1024 * 1024;   // stop before filling the disk

export interface RecordingState {
  recording: boolean;
  channelName: string | null;
  startedAt: number | null;
}

export interface RecordingStopResult {
  ok: boolean;
  fileName?: string;
  error?: string;
}

/**
 * The running recording. Deliberately its own child-process handle, never proxy-server's
 * `currentFfmpeg`: every /stream request and the kill-process IPC kill that one, so a channel
 * zap or a playback retry would otherwise destroy the recording mid-flight.
 */
let active: {
  ffmpeg: ChildProcess;
  channelName: string;
  tempPath: string;
  targetPath: string;
  logo: string | null;
  startedAt: number;
  stopping: boolean;
  diskTimer?: ReturnType<typeof setInterval>;
  // Held so a second stop (notably the one on quit) can await the finalize already running
  // instead of returning 'busy' and letting app.exit() kill the remux half-written.
  finalizing?: Promise<RecordingStopResult>;
} | null = null;

type StateListener = (state: RecordingState & { reason?: string }) => void;
let listener: StateListener | null = null;

/** Lets main.ts push state changes (including auto-stops) to the renderer. */
export const onRecordingStateChange = (cb: StateListener | null) => { listener = cb; };

const emit = (reason?: string) => listener?.({ ...getRecordingState(), reason });

export const getRecordingState = (): RecordingState => ({
  recording: !!active && !active.stopping,
  channelName: active?.channelName ?? null,
  startedAt: active?.startedAt ?? null,
});

export const isRecording = () => !!active;

const timeStamp = (date: Date): string => {
  const pad = (n: number) => n.toString().padStart(2, '0');
  // Colons are illegal in Windows filenames, so the clock is hyphen-separated.
  return `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
};

const readableTime = (date: Date): string => {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const hasFreeSpace = (dir: string): boolean => {
  try {
    const stats = fs.statfsSync(dir);
    return stats.bavail * stats.bsize > MIN_FREE_BYTES;
  } catch {
    return true;   // never fail a recording over an unavailable disk stat
  }
};

export const startRecording = async (
  channelName: string,
  url: string,
  logo?: string | null,
): Promise<{ ok: boolean; fileName?: string; error?: string }> => {
  if (active) return { ok: false, error: 'busy' };
  if (!/^https?:/i.test(url)) return { ok: false, error: 'unsupported' };

  const startedAtDate = new Date();
  const dir = ensureDir(path.join(downloadsDir(), todayFolder()));

  if (!hasFreeSpace(dir)) return { ok: false, error: 'lowDisk' };

  // "Discovery Channel" -> "Discovery-Channel-12-30-12"
  const base = `${sanitize(channelName).replace(/\s+/g, '-')}-${timeStamp(startedAtDate)}`;
  const targetPath = uniquePath(dir, base, '.mp4');
  const tempPath = targetPath.replace(/\.mp4$/, '') + REC_SUFFIX;

  const flags = [
    '-hide_banner', '-loglevel', 'error',
    '-user_agent', USER_AGENT,
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
    '-i', url,
    '-c', 'copy',
    // MPEG-TS while recording: it has no trailer to write, so the file stays usable even if the
    // process dies. It is remuxed to a seekable mp4 when the recording stops.
    '-f', 'mpegts',
    '-y', tempPath,
  ];

  const ffmpeg = spawn(getFfmpegPath(), flags);

  active = {
    ffmpeg,
    channelName,
    tempPath,
    targetPath,
    logo: logo ?? null,
    startedAt: startedAtDate.getTime(),
    stopping: false,
  };

  let stderr = '';
  ffmpeg.stderr.on('data', data => { stderr += data.toString(); });

  // A dead channel (some return 403) fails within a moment; report that instead of showing a
  // REC badge over a recording that was never running.
  const earlyExit = await new Promise<string | null>(resolve => {
    const settle = setTimeout(() => resolve(null), 1500);
    ffmpeg.once('exit', code => {
      clearTimeout(settle);
      resolve(`FFmpeg exited with ${code}: ${stderr.trim().slice(0, 300)}`);
    });
    ffmpeg.once('error', err => {
      clearTimeout(settle);
      resolve(err.message);
    });
  });

  if (earlyExit) {
    safeUnlink(tempPath);
    active = null;
    emit();
    return { ok: false, error: earlyExit };
  }

  // If the stream dies later on, salvage what was captured rather than leaving a stray temp file.
  ffmpeg.once('exit', () => {
    if (active && active.ffmpeg === ffmpeg && !active.stopping) {
      void stopRecording('streamEnded');
    }
  });

  active.diskTimer = setInterval(() => {
    if (active && !active.stopping && !hasFreeSpace(path.dirname(active.tempPath))) {
      void stopRecording('lowDisk');
    }
  }, DISK_CHECK_MS);

  emit();
  return { ok: true, fileName: path.basename(targetPath) };
};

/** Asks FFmpeg to finish cleanly; a hard kill would truncate the last TS packet. */
const stopFfmpeg = (ffmpeg: ChildProcess): Promise<void> => {
  return new Promise(resolve => {
    if (ffmpeg.exitCode !== null || ffmpeg.signalCode !== null) return resolve();

    const done = () => {
      clearTimeout(timeout);
      resolve();
    };

    const timeout = setTimeout(() => {
      try { ffmpeg.kill('SIGKILL'); } catch {}
      done();
    }, GRACEFUL_STOP_MS);

    ffmpeg.once('exit', done);
    try {
      ffmpeg.stdin?.write('q');
      ffmpeg.stdin?.end();
    } catch {
      try { ffmpeg.kill('SIGKILL'); } catch {}
      done();
    }
  });
};

/**
 * Remuxes a captured TS into a seekable mp4 without re-encoding. Fast: I/O bound.
 * `keepSeconds` cuts the capture down to its first seconds — see stopRecording for why.
 */
const remuxToMp4 = async (tempPath: string, targetPath: string, keepSeconds?: number): Promise<boolean> => {
  // Written to a .part first: if the app is killed mid-remux, cleanupPartials() sweeps it away
  // on the next start instead of leaving a half-written mp4 on the Downloads page.
  const workPath = targetPath + '.part';

  const exited = await new Promise<boolean>(resolve => {
    const ffmpeg = spawn(getFfmpegPath(), [
      '-hide_banner', '-loglevel', 'error',
      '-i', tempPath,
      '-c', 'copy',
      // "-map 0" would pull in data streams that mp4 refuses to mux.
      '-map', '0:v?', '-map', '0:a?',
      // Counted from the start of the capture, not from the broadcast's own timestamps.
      ...(keepSeconds ? ['-t', keepSeconds.toFixed(3)] : []),
      // Explicit, because the muxer cannot be inferred from the ".mp4.part" work file.
      '-f', 'mp4',
      '-movflags', '+faststart',
      '-y', workPath,
    ]);

    let stderr = '';
    ffmpeg.stderr.on('data', data => { stderr += data.toString(); });
    ffmpeg.once('error', () => resolve(false));
    ffmpeg.once('close', code => {
      if (code !== 0) console.error('⏺️ Remux failed:', stderr.trim().slice(0, 300));
      resolve(code === 0);
    });
  });

  if (!exited || !fs.existsSync(workPath) || fs.statSync(workPath).size === 0) {
    safeUnlink(workPath);
    return false;
  }

  return renameWithRetry(workPath, targetPath);
};

const finalize = async (
  tempPath: string,
  targetPath: string,
  channelName: string,
  logo: string | null,
  startedAt: number,
  // Omitted for a capture recovered after a crash: when it stopped is not known, so it stays whole.
  keepSeconds?: number,
): Promise<RecordingStopResult> => {
  if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
    safeUnlink(tempPath);
    return { ok: false, error: 'empty' };
  }

  const remuxed = await remuxToMp4(tempPath, targetPath, keepSeconds);

  if (!remuxed) {
    // Keep the capture rather than losing it; it can still be remuxed by hand.
    safeUnlink(targetPath);
    return { ok: false, error: 'remuxFailed' };
  }

  // Read now, from the file itself, so playing it from Downloads needs no probe at all.
  const header = readMediaHeader(targetPath);
  const duration = header?.duration || await probeLocalDuration(targetPath);

  let poster: string | null = null;
  if (logo && /^https?:/i.test(logo)) {
    const posterName = `${path.basename(targetPath, '.mp4')}.jpg`;
    await downloadPoster(logo, path.join(path.dirname(targetPath), posterName));
    if (fs.existsSync(path.join(path.dirname(targetPath), posterName))) poster = posterName;
  }

  writeSidecar(targetPath, {
    name: `${channelName} - ${readableTime(new Date(startedAt))}`,
    fileName: path.basename(targetPath),
    poster,
    duration,
    directPlay: !!header?.directPlay,
    currentTime: 0,
    plot: null,
    show: null,
    season: null,
    episode: null,
    sourceUrl: null,
    downloadedAt: new Date(startedAt).toISOString(),
  });

  safeUnlink(tempPath);
  return { ok: true, fileName: path.basename(targetPath) };
};

export const stopRecording = async (reason?: string): Promise<RecordingStopResult> => {
  if (!active) return { ok: false, error: 'notRecording' };
  // Already finalizing: wait for that to finish rather than starting a second one.
  if (active.finalizing) return active.finalizing;

  const job = active;

  // The capture runs about a minute ahead of the picture. On connecting, the provider sends its
  // last minute of buffered broadcast in a burst, and the player's own connection got that same
  // burst, so the screen shows everything a minute late. Only the first (stop - start) seconds of
  // the capture were on screen while REC was showing; the minute after them had not aired yet.
  const keepSeconds = (Date.now() - job.startedAt) / 1000;

  job.stopping = true;
  if (job.diskTimer) clearInterval(job.diskTimer);
  emit(reason);

  job.finalizing = (async () => {
    await stopFfmpeg(job.ffmpeg);
    const result = await finalize(job.tempPath, job.targetPath, job.channelName, job.logo, job.startedAt, keepSeconds);
    active = null;
    emit(reason);
    return result;
  })();

  return job.finalizing;
};

/**
 * Finalizes captures left behind by a crash or a hard quit, so at most the last seconds are lost.
 * Runs at startup, next to cleanupPartials().
 */
export const recoverStrayRecordings = async () => {
  const root = downloadsDir();
  if (!fs.existsSync(root)) return;

  const dirs = [root];
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(path.join(root, entry.name));
    }
  } catch {
    return;
  }

  for (const dir of dirs) {
    let files: string[] = [];
    try {
      files = fs.readdirSync(dir).filter(file => file.endsWith(REC_SUFFIX));
    } catch {
      continue;
    }

    for (const file of files) {
      const tempPath = path.join(dir, file);
      const base = file.slice(0, -REC_SUFFIX.length);
      const targetPath = uniquePath(dir, base, '.mp4');
      // The name is "<Channel Name>-HH-MM-SS", so both parts can be read back out of it.
      const stamped = /^(.*)-(\d{2})-(\d{2})-(\d{2})$/.exec(base);
      const channelName = (stamped?.[1] ?? base).replace(/-/g, ' ');

      let startedAt = fs.statSync(tempPath).mtimeMs;
      if (stamped) {
        const started = new Date(fs.statSync(tempPath).mtimeMs);
        started.setHours(Number(stamped[2]), Number(stamped[3]), Number(stamped[4]), 0);
        startedAt = started.getTime();
      }

      console.log('⏺️ Recovering interrupted recording:', file);
      const result = await finalize(tempPath, targetPath, channelName, null, startedAt);

      if (!result.ok && fs.existsSync(tempPath)) {
        // Park it under a name recovery ignores, so a permanently unremuxable capture is not
        // retried (with its 15 s probe) on every single launch. The bytes are still there.
        console.error('⏺️ Could not recover', file, result.error);
        await renameWithRetry(tempPath, path.join(dir, `${base}.failed.ts`));
      }
    }
  }
};
