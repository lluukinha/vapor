import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';
const standardDirs = windows
  ? [process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'FFmpeg', 'bin'), 'C:\\ffmpeg\\bin']
  : ['/usr/local/bin', '/usr/bin', '/bin', ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/opt/local/bin'] : [])];

export function findFfmpeg(directories = [...(process.env.PATH ?? '').split(path.delimiter), ...standardDirs]): string | null {
  for (const entry of new Set(directories)) {
    const dir = entry?.replace(/^"(.*)"$/, '$1');
    // Never implicitly search the working directory.
    if (!dir || !path.isAbsolute(dir)) continue;
    const file = path.join(dir, windows ? 'ffmpeg.exe' : 'ffmpeg');
    if (!fs.existsSync(file)) continue;
    const result = spawnSync(file, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    if (result.status === 0 && result.stdout.startsWith('ffmpeg version ')) return file;
  }
  return null;
}

// Check once per launch, including when missing, so playback retries don't repeat the search.
let binary: string | null | undefined;
export function systemFfmpeg(): string | null {
  if (binary === undefined) binary = findFfmpeg();
  return binary;
}

export function getFfmpegPath(): string {
  const binary = systemFfmpeg();
  if (!binary) throw new Error('FFmpeg unavailable. Install FFmpeg, add it to PATH and restart the app.');
  return binary;
}
