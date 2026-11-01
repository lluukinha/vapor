import { detectLaunchContext } from './launch-context';

/** Run synchronously before Electron initializes GTK or creates any windows. */
export function configureSteamTextInput(platform: string, env: Record<string, string | undefined>): boolean {
  if (detectLaunchContext(platform, env, '').sessionMode !== 'gaming' || env.GTK_IM_MODULE?.toLowerCase() !== 'steam') return false;

  // Gamescope exports GTK_IM_MODULE=Steam. Steam's IM context can commit text
  // alongside injected key events in Electron, inserting an OSK character twice.
  // Use GTK's built-in context only for that inherited module in Gaming Mode.
  // Keep explicit IBus/Fcitx choices and other desktop sessions untouched.
  // "simple" alone is not a GTK3 context ID and can silently select Wayland.
  env.GTK_IM_MODULE = 'gtk-im-context-simple';
  return true;
}

configureSteamTextInput(process.platform, process.env);
