import fs from 'node:fs';

export interface LaunchContext {
  sessionMode: 'gaming' | 'desktop';
  isSteamOS: boolean;
  launchedBySteam: boolean;
  inputProfile: 'keyboard' | 'steam-desktop';
}

/** Reads the host's os-release: inside Flatpak, /etc/os-release describes the runtime instead. */
export function readOsRelease(
  readFile: (file: string) => string = file => fs.readFileSync(file, 'utf8'),
  isFlatpak: () => boolean = () => fs.existsSync('/.flatpak-info'),
): string {
  try { return readFile(isFlatpak() ? '/run/host/os-release' : '/etc/os-release'); }
  catch { return ''; }
}

export function detectLaunchContext(
  platform: string,
  env: Record<string, string | undefined>,
  osRelease: string,
): LaunchContext {
  // SteamDeck identifies hardware, and STEAM_GAMEPAD_UI also occurs in desktop Big Picture.
  // Use the actual desktop session. Ignore nested Gamescope and inherited Steam flags.
  const desktop = env.XDG_CURRENT_DESKTOP || env.XDG_SESSION_DESKTOP || env.DESKTOP_SESSION || '';
  const sessionMode = platform === 'linux' && desktop.toLowerCase().split(/[:\s]+/).includes('gamescope')
    ? 'gaming' : 'desktop';
  const isSteamOS = platform === 'linux' && /^ID=["']?steamos["']?\s*$/m.test(osRelease);
  const steamId = env.SteamAppId || env.SteamGameId || '';
  const launchedBySteam = /^\d+$/.test(steamId) && !['0', '769', '413080'].includes(steamId);
  const override = env.VAPOR_INPUT_PROFILE;
  const inputProfile = override === 'keyboard' || override === 'steam-desktop'
    ? override
    : isSteamOS && sessionMode === 'desktop' && !launchedBySteam ? 'steam-desktop' : 'keyboard';
  return { sessionMode, isSteamOS, launchedBySteam, inputProfile };
}
