import { ParsedPlaylist } from "./channel.model"

export interface ISession {
  host: string;
  username: string;
  password: string;
  raw: string;
  channels: ParsedPlaylist;
}
