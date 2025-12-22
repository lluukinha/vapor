import { app } from "electron";
import path from "path";
import fs from "fs";

const SESSION_FILE = "session.json";
const getConvertedPlaylistName = (name: string) => `${name}.playlist.vaportv`;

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