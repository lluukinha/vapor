import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

export interface PlaybackMetadata {
  duration: number;
  copyVideo: boolean;
  copyAudio: boolean;
  audioCodec?: string;
}

const unknown: PlaybackMetadata = { duration: 0, copyVideo: false, copyAudio: false };
const cache = new Map<string, { expires: number; value: PlaybackMetadata }>();
const pending = new Map<string, { promise: Promise<PlaybackMetadata>; abort: AbortController; users: number }>();

/** Shared, bounded metadata lookup. Cancelling the last consumer terminates the child. */
export function probeMedia(target: string, ffmpegPath: string, signal?: AbortSignal): Promise<PlaybackMetadata> {
  if (signal?.aborted) return Promise.reject(new Error('Probe cancelled'));
  const cached = cache.get(target);
  if (cached && cached.expires > Date.now()) {
    cache.delete(target); cache.set(target,cached);
    return Promise.resolve(cached.value);
  }
  let job = pending.get(target);
  if (!job) {
    const abort = new AbortController();
    const executable = path.join(path.dirname(ffmpegPath), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    const promise = new Promise<PlaybackMetadata>(resolve => {
      if (!fs.existsSync(executable)) { resolve(unknown); return; }
      const args = ['-v','error','-analyzeduration','500000','-probesize','262144','-show_entries','format=duration:stream=codec_type,codec_name','-of','json'];
      if (/^https?:/i.test(target)) args.push('-rw_timeout','1500000','-user_agent','okhttp/4.9.2');
      args.push('-i',target);
      const child = spawn(executable,args,{windowsHide:true});
      let output = '';
      let settled = false;
      const finish = (value: PlaybackMetadata) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        abort.signal.removeEventListener('abort',cancel);
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve(value);
      };
      const cancel = () => finish(unknown);
      const timer = setTimeout(cancel,2000);
      abort.signal.addEventListener('abort',cancel,{once:true});
      child.stdout.on('data',chunk => {
        output += chunk.toString();
        if (output.length > 65536) finish(unknown);
      });
      child.stderr.resume();
      child.once('error',cancel);
      child.once('close',code => {
        if (code !== 0) { finish(unknown); return; }
        try {
          const info = JSON.parse(output);
          const streams: { codec_type: string; codec_name: string }[] = info.streams ?? [];
          const video = streams.find(s=>s.codec_type==='video');
          const audio = streams.find(s=>s.codec_type==='audio');
          const duration = Number(info.format?.duration);
          finish({ duration: Number.isFinite(duration) && duration>0 ? duration : 0,
            copyVideo: video?.codec_name==='h264', copyAudio: !audio || ['aac','mp3'].includes(audio.codec_name), audioCodec:audio?.codec_name });
        } catch { finish(unknown); }
      });
    }).then(value => {
      if (!abort.signal.aborted) {
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(target,{value,expires:Date.now()+(value.copyVideo || value.duration>0 ? 600000 : 5000)});
      }
      pending.delete(target);
      return value;
    });
    job = { promise,abort,users:0 };
    pending.set(target,job);
  }
  const current = job;
  current.users++;
  return new Promise((resolve,reject) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal?.removeEventListener('abort',cancel);
      if (--current.users===0 && pending.get(target)===current) current.abort.abort();
    };
    const cancel = () => { release(); reject(new Error('Probe cancelled')); };
    signal?.addEventListener('abort',cancel,{once:true});
    current.promise.then(value=>{ if (!released) { release(); resolve(value); } },error=>{ release(); reject(error); });
  });
}
