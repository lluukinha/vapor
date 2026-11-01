import path from 'path';
import fs from 'fs';

// What Chromium decodes by itself. HEVC is left out because it depends on the GPU. AC3, E-AC3,
// DTS and MP2 are not in Electron's build, and given one of those Chromium plays the picture
// and silently drops the sound — no error, so nothing to fall back on. Those all transcode.
const DIRECT_VIDEO_CODECS = ['h264', 'vp8', 'vp9', 'av1'];
const DIRECT_AUDIO_CODECS = ['aac', 'mp3', 'opus', 'vorbis', 'flac'];

// Only what /local-file serves. Anything else (AVI) transcodes without being read.
const MP4_EXTENSIONS = ['.mp4', '.mov'];
const MATROSKA_EXTENSIONS = ['.mkv', '.webm'];

// Garbage under a video extension must not walk a multi-GB file eight bytes at a time.
const MAX_BOXES = 10_000;
const MAX_ELEMENT_BYTES = 4 * 1024 * 1024;

export interface MediaHeader {
  directPlay: boolean;
  videoCodec?: string;
  audioCodec?: string;
  duration: number;   // seconds, 0 when the header does not say
}

interface Stream {
  kind: 'video' | 'audio';
  codec: string;      // FFmpeg's name for it where we recognise it, the raw tag otherwise
}

interface ParsedHeader {
  streams: Stream[];
  duration: number;
}

const readAt = (fd: number, position: number, length: number): Buffer => {
  const buffer = Buffer.alloc(Math.max(length, 0));
  const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, position);
  return buffer.subarray(0, bytesRead);
};

const isDirectlyPlayable = (streams: Stream[]): boolean => {
  const video = streams.filter(s => s.kind === 'video');
  const audio = streams.filter(s => s.kind === 'audio');

  return video.length > 0
    && video.every(s => DIRECT_VIDEO_CODECS.includes(s.codec))
    && audio.every(s => DIRECT_AUDIO_CODECS.includes(s.codec));
};

/* MP4 / MOV — a tree of boxes: size (4) + type (4), size 1 meaning a 64-bit size follows. */

interface Box { type: string; start: number; end: number; }

const MP4_CODECS: Record<string, string> = {
  avc1: 'h264', avc3: 'h264', vp08: 'vp8', vp09: 'vp9', av01: 'av1',
  '.mp3': 'mp3', Opus: 'opus', fLaC: 'flac',
};

/** The boxes directly inside [from, to). Only their headers are read, so an mdat of several GB costs nothing. */
const boxesIn = (fd: number, from: number, to: number): Box[] => {
  const boxes: Box[] = [];
  let pos = from;

  while (pos + 8 <= to && boxes.length < MAX_BOXES) {
    const header = readAt(fd, pos, 16);
    if (header.length < 8) break;

    let size = header.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) {
      if (header.length < 16) break;
      size = Number(header.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = to - pos;   // runs to the end of its parent
    }
    if (size < headerSize) break;

    boxes.push({ type: header.toString('latin1', 4, 8), start: pos + headerSize, end: Math.min(pos + size, to) });
    pos += size;
  }

  return boxes;
};

const childBox = (fd: number, parent: Box | undefined, type: string): Box | undefined =>
  parent && boxesIn(fd, parent.start, parent.end).find(box => box.type === type);

// mp4a covers both AAC and MP3; the esds descriptor's objectTypeIndication says which.
const mp4aCodec = (entry: Buffer): string => {
  const at = entry.indexOf('esds', 8, 'latin1');
  if (at < 0) return 'mp4a';

  let pos = at + 8;   // past the box type and its version/flags
  const skipLength = () => {
    for (let i = 0; i < 4 && (entry[pos++] & 0x80); i++);
  };

  if (entry[pos++] !== 0x03) return 'mp4a';   // ES_Descriptor
  skipLength();
  pos += 2;                                   // ES_ID
  const flags = entry[pos++];
  if (flags & 0x80) pos += 2;                 // dependsOn_ES_ID
  if (flags & 0x40) pos += 1 + entry[pos];    // URL
  if (flags & 0x20) pos += 2;                 // OCR_ES_Id
  if (entry[pos++] !== 0x04) return 'mp4a';   // DecoderConfigDescriptor
  skipLength();

  const objectType = entry[pos];
  if ([0x40, 0x66, 0x67, 0x68].includes(objectType)) return 'aac';
  if (objectType === 0x69 || objectType === 0x6b) return 'mp3';
  return 'mp4a';
};

const mp4Stream = (fd: number, trak: Box): Stream | null => {
  const mdia = childBox(fd, trak, 'mdia');
  const hdlr = childBox(fd, mdia, 'hdlr');
  const stsd = childBox(fd, childBox(fd, childBox(fd, mdia, 'minf'), 'stbl'), 'stsd');
  if (!hdlr || !stsd) return null;

  // hdlr: version/flags (4), pre_defined (4), then the handler type. Subtitles, timecode and
  // chapter tracks have their own handlers, and Chromium ignores them just as this does.
  const handler = readAt(fd, hdlr.start + 8, 4).toString('latin1');
  const kind = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : null;
  if (!kind) return null;

  // stsd: version/flags (4), entry count (4), then the first sample entry, whose type is the codec.
  const entry = readAt(fd, stsd.start + 8, Math.min(stsd.end - stsd.start - 8, MAX_ELEMENT_BYTES));
  if (entry.length < 8) return null;
  const fourcc = entry.toString('latin1', 4, 8);

  return { kind, codec: fourcc === 'mp4a' ? mp4aCodec(entry) : MP4_CODECS[fourcc] ?? fourcc };
};

const mp4Duration = (fd: number, mvhd: Box): number => {
  const b = readAt(fd, mvhd.start, 32);
  if (b.length < 32) return 0;

  // Version 1 widens the times and the duration to 64 bits.
  const isV1 = b[0] === 1;
  const timescale = b.readUInt32BE(isV1 ? 20 : 12);
  const duration = isV1 ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16);
  if (!timescale || duration === 0xffffffff) return 0;
  return duration / timescale;
};

const readMp4 = (fd: number, fileSize: number): ParsedHeader | null => {
  // A raw provider copy often keeps moov after the media data, at the very end of the file.
  const moov = boxesIn(fd, 0, fileSize).find(box => box.type === 'moov');
  if (!moov) return null;

  const children = boxesIn(fd, moov.start, moov.end);
  const mvhd = children.find(box => box.type === 'mvhd');

  return {
    streams: children
      .filter(box => box.type === 'trak')
      .map(trak => mp4Stream(fd, trak))
      .filter((s): s is Stream => s !== null),
    duration: mvhd ? mp4Duration(fd, mvhd) : 0,
  };
};

/* Matroska / WebM — EBML elements: a variable-length ID, then a variable-length size. */

const EBML_MAGIC = 0x1a45dfa3;
const MKV = {
  segment: 0x18538067,
  info: 0x1549a966,
  tracks: 0x1654ae6b,
  cluster: 0x1f43b675,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  trackEntry: 0xae,
  trackType: 0x83,
  codecId: 0x86,
};

const MATROSKA_CODECS: Record<string, string> = {
  'V_MPEG4/ISO/AVC': 'h264', V_VP8: 'vp8', V_VP9: 'vp9', V_AV1: 'av1',
  'A_MPEG/L3': 'mp3', A_OPUS: 'opus', A_VORBIS: 'vorbis', A_FLAC: 'flac',
};

interface Element { id: number; start: number; end: number; unknownSize: boolean; }

/** An EBML variable-length integer. IDs keep their length-marker bit; sizes drop it. */
const readVint = (buf: Buffer, offset: number, isId: boolean) => {
  const first = buf[offset];
  if (!first) return null;

  const length = Math.clz32(first) - 23;   // leading zeros of the first byte, plus one
  if (offset + length > buf.length) return null;

  let value = isId ? first : first & (0xff >> length);
  let allOnes = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + buf[offset + i];
    if (buf[offset + i] !== 0xff) allOnes = false;
  }

  return { value, length, allOnes };
};

/** The element starting at buf[offset]; `base` is where buf sits in the file. */
const readElement = (buf: Buffer, offset: number, base: number): Element | null => {
  const id = readVint(buf, offset, true);
  if (!id) return null;
  const size = readVint(buf, offset + id.length, false);
  if (!size) return null;

  const start = base + offset + id.length + size.length;
  return { id: id.value, start, end: start + size.value, unknownSize: size.allOnes };
};

const elementsIn = (buf: Buffer, from: number, to: number): Element[] => {
  const elements: Element[] = [];
  for (let pos = from; pos < to;) {
    const element = readElement(buf, pos, 0);
    if (!element || element.unknownSize || element.end > buf.length) break;
    elements.push(element);
    pos = element.end;
  }
  return elements;
};

const readUint = (buf: Buffer, element: Element): number => {
  let value = 0;
  for (let i = element.start; i < element.end; i++) value = value * 256 + buf[i];
  return value;
};

const readMatroska = (fd: number, fileSize: number): ParsedHeader | null => {
  const head = readAt(fd, 0, 64);
  if (head.length < 4 || head.readUInt32BE(0) !== EBML_MAGIC) return null;
  const ebml = readElement(head, 0, 0);
  if (!ebml) return null;

  const segment = readElement(readAt(fd, ebml.end, 12), 0, ebml.end);
  if (!segment || segment.id !== MKV.segment) return null;
  const segmentEnd = segment.unknownSize ? fileSize : Math.min(segment.end, fileSize);

  // Info and Tracks come before the first Cluster in what FFmpeg and mkvmerge write, so the
  // walk stops there rather than stepping through every cluster of the file.
  let info: Buffer | null = null;
  let tracks: Buffer | null = null;
  for (let pos = segment.start; pos < segmentEnd && !(info && tracks);) {
    const element = readElement(readAt(fd, pos, 12), 0, pos);
    if (!element || element.unknownSize || element.id === MKV.cluster) break;

    if (element.id === MKV.info || element.id === MKV.tracks) {
      const payload = readAt(fd, element.start, Math.min(element.end - element.start, MAX_ELEMENT_BYTES));
      if (element.id === MKV.info) info = payload;
      else tracks = payload;
    }
    pos = element.end;
  }
  if (!tracks) return null;

  const tracksBuf = tracks;
  const streams = elementsIn(tracksBuf, 0, tracksBuf.length)
    .filter(element => element.id === MKV.trackEntry)
    .map((entry): Stream | null => {
      let type = 0;
      let codecId = '';
      for (const field of elementsIn(tracksBuf, entry.start, entry.end)) {
        if (field.id === MKV.trackType) type = readUint(tracksBuf, field);
        if (field.id === MKV.codecId) codecId = tracksBuf.toString('latin1', field.start, field.end).replace(/\0+$/, '');
      }

      // Cover art is an attachment in Matroska, not a track, so it never shows up here.
      const kind = type === 1 ? 'video' : type === 2 ? 'audio' : null;
      if (!kind) return null;
      // AAC comes under several IDs (A_AAC, A_AAC/MPEG4/LC, A_AAC/MPEG2/LC/SBR, ...).
      return { kind, codec: codecId.startsWith('A_AAC') ? 'aac' : MATROSKA_CODECS[codecId] ?? codecId };
    })
    .filter((s): s is Stream => s !== null);

  let duration = 0;
  if (info) {
    let timecodeScale = 1_000_000;   // nanoseconds per tick, the spec's default
    let ticks = 0;
    for (const field of elementsIn(info, 0, info.length)) {
      if (field.id === MKV.timecodeScale) timecodeScale = readUint(info, field);
      if (field.id === MKV.duration) {
        ticks = field.end - field.start === 4 ? info.readFloatBE(field.start) : info.readDoubleBE(field.start);
      }
    }
    duration = (ticks * timecodeScale) / 1e9;
  }

  return { streams, duration };
};

/**
 * Reads a downloaded video's own header in this process: which codecs it holds, so whether it can
 * go to <video> untouched through /local-file, and how long it is. Only the header is read, so it
 * takes a few milliseconds even for a multi-GB file, with no FFmpeg process to start.
 * Returns null for anything it cannot read; callers treat that as "transcode".
 */
export const readMediaHeader = (filePath: string): MediaHeader | null => {
  const ext = path.extname(filePath).toLowerCase();
  const reader = MP4_EXTENSIONS.includes(ext) ? readMp4
    : MATROSKA_EXTENSIONS.includes(ext) ? readMatroska
    : null;
  if (!reader) return null;

  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const parsed = reader(fd, fs.fstatSync(fd).size);
    if (!parsed) return null;
    return { directPlay: isDirectlyPlayable(parsed.streams), duration: parsed.duration,
      videoCodec: parsed.streams.find(s=>s.kind==='video')?.codec, audioCodec: parsed.streams.find(s=>s.kind==='audio')?.codec };
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
};
