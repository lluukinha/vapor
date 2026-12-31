import { app } from "electron";
import path from "path";
import fs from "fs";

const SESSION_FILE = "session.json";
const getConvertedPlaylistName = (name: string) => {
  if (!name || path.basename(name) !== name) throw new Error('Invalid playlist name');
  return `${name}.playlist.vaportv`;
};

export const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

export const downloadsDir = () => path.join(app.getPath('userData'), 'Downloads');

export const ensureDir = (dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// True when filePath resolves to something inside the Downloads folder.
// Guards the /local-image endpoint and delete-download against path traversal.
export const isInsideDownloads = (filePath: string): boolean => {
  const root = path.resolve(downloadsDir());
  const resolved = path.resolve(filePath);
  return resolved === root || resolved.startsWith(root + path.sep);
}

export const saveUserData = (data: any) => {
  const filePath = path.join(app.getPath('userData'), SESSION_FILE);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

export const savePlaylist = (fileName: string, data: any) => {
  const filePath = path.join(app.getPath('userData'), getConvertedPlaylistName(fileName));
  fs.writeFileSync(filePath, data, 'utf-8');
}

export const getPlaylistFilePath = (fileName: string) => path.join(app.getPath('userData'), getConvertedPlaylistName(fileName));

export const getPlaylist = (fileName: string) => {
  const filePath = getPlaylistFilePath(fileName);
}