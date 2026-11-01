# Controller input

## Native Electron path

Electron starts an isolated utility process using SDL3 through Koffi. SDL discovers and normalizes physical controllers, including the Steam Controller (2026), Steam Deck, DualSense and other SDL-supported gamepads. This implementation handles standard buttons, sticks and triggers; it does not implement rumble, adaptive triggers, gyro or touchpad gestures.

The utility process forwards snapshots through Electron IPC and the preload bridge to Angular's `GamepadService`. Angular uses the same UI actions for all controllers and prefers native input over the browser Gamepad API. Native Steam Controller B, Y and Start are separate buttons; no Steam keyboard remapping is required. Keyboard emulation near a native action is suppressed, including an emulated key arriving shortly before its native packet.

When a controller is detected, mapped navigation keys are intercepted in document capture, before component key handlers, focused buttons and CDK's Escape dispatcher. The old document-bubble filter ran after those handlers: Steam desktop A/Enter could validate a partial PIN, and Start/Escape could immediately cancel a newly opened context menu. Keyboard-first events wait briefly for the controller packet; matching controller activity cancels them. Native and browser controller paths both use this filter. Editable fields and composition events retain native handling, and ordinary keyboard-only dialog handlers still run normally. PIN verification requires four digits; A selects the highlighted keypad digit and Start requests submission.

Controllers are opened while the app is focused and released when it loses focus, an editable field gains focus, or the app quits. Native and browser controller navigation pause during text entry so operating Steam's keyboard cannot close a dialog or trigger actions behind it. Held buttons are not replayed when editing ends, and sticks must return to neutral before navigation resumes. Missing libraries, unavailable device access or worker failure leave the browser/keyboard fallback available. Steam layouts and system device permissions are not changed.

Restart Electron with `npm start` to load the bridge; Angular hot reload alone is insufficient. In Electron DevTools, `await window.electronAPI.getNativeInputState()` shows native availability, controller identities and any backend error. Browser-only `ng serve` has no native bridge.

### Packaging and verification

Koffi is a production dependency. The `beforePack` hook copies SDL3 and its license into the app resources; native addon binaries are unpacked from ASAR. A packaged app loads that bundled SDL rather than relying on the user's system installation. The build fails if the required library cannot be staged.

Build with SDL **3.4.10 or newer** for the target OS/architecture. On a matching Linux host the hook can use the installed SDL3. For Windows/macOS or cross builds, supply the target SDL library with `SDL3_LIBRARY_PATH`, or stage it under `resources/native-input/<platform>-<arch>/` (`SDL3.dll`, `libSDL3.0.dylib` or `libSDL3.so.0`). This is a build-time dependency; recipients do not configure SDL. Build Linux releases on a baseline compatible with the intended distribution. Native hardware validation here covers SteamOS Linux; Windows/macOS and other controller models still need platform/hardware testing.

- `npm run test:renderer` checks routing, native/browser fallback and duplicate suppression.
- `ELECTRON_RUN_AS_NODE=1 ./node_modules/electron/dist/electron tests/native-input.test.cjs` checks native mapping and process lifecycle without opening hardware.
- `node scripts/probe-native-input.js --watch` reads physical controller buttons for 25 seconds.
- `npm run test:input:smoke` checks the real Electron utility process, bundled SDL, device opening and focus release using an isolated temporary profile.
- `node scripts/run-native-input-smoke.js --package-resources=/path/to/package/resources` performs the same smoke check against packaged code and libraries.

## Keyboard fallback profiles

The Electron preload detects the desktop session and exposes `window.electronAPI.launchContext` to Angular. A `gamescope` desktop session is Gaming Mode; KDE/Plasma is Desktop Mode. `SteamDeck=1`, Big Picture, fullscreen, development builds and nested Gamescope alone do not identify Gaming Mode.

The app automatically uses the Steam desktop fallback when launched directly on the SteamOS desktop, including Electron loading the Angular development server. Gaming Mode, per-app Steam launches on the desktop, and other operating systems use the ordinary keyboard profile. Native gamepad events keep their standard mappings in both modes. Custom Steam layouts can override the automatic profile with `VAPOR_INPUT_PROFILE=keyboard` or `VAPOR_INPUT_PROFILE=steam-desktop` before starting Electron.

Restart Electron after rebuilding the preload (`npm start`); Angular hot reload alone cannot update launch detection. To inspect the selected context in Electron DevTools, evaluate `window.electronAPI.launchContext`.

If Angular is opened directly in a browser with no Electron preload, it cannot inspect the desktop session. For browser-only development use `http://localhost:4200/?inputProfile=steam-desktop`. The `inputProfile=keyboard` query parameter selects the ordinary profile.

## SteamOS desktop fallback

These bindings match the distinct keys in the installed SteamOS desktop template:

| Desktop controller output | App action |
| --- | --- |
| A sends Enter | Confirm / activate |
| B sends Escape | Cancel / back |
| Y sends Space | Search / tertiary action |
| L1 sends Ctrl | Left bumper action |
| R1 sends Alt | Right bumper action |
| View sends Tab | Select / global actions |
| Arrow keys | Navigate |

**If native input is unavailable, the desktop template sends Escape for both B and Start.** The keyboard fallback cannot distinguish them. Escape remains Cancel; F10 is an additional keyboard shortcut for Options. This limitation applies only to emulated keyboard input, not the native controller bridge.

X opens Steam's keyboard in that desktop template, so the app receives no X key to reinterpret. Left Shift is available for the secondary action if assigned in Steam. The triggers send mouse clicks and retain ordinary mouse behavior; Q/E remain optional trigger-action bindings. The app does not change Steam's layouts automatically.

## Ordinary keyboard / per-app Steam profile

Use this keyboard profile in Steam Input for the app's shortcut if keyboard emulation is needed:

| Controller input | Emulated keyboard key | App action |
| --- | --- | --- |
| A | Space | Confirm / activate |
| B | Escape | Cancel / back |
| X | Left Shift | Secondary action |
| Y | Ctrl | Tertiary action / search |
| Start / Menu | Enter | Start / options |
| View / Back | Right Shift (or Alt) | Select / global actions |
| D-pad / navigation stick | Arrow keys | Navigate |
| L1 | `[` | Left bumper action |
| R1 | `]` | Right bumper action |
| L2 | Q | Left trigger action |
| R2 | E | Right trigger action |

These are the app's per-app bindings, not the Steam desktop layout. Give each action a distinct binding for full gamepad-equivalent control.

Text inputs retain native typing, editing, paste and IME composition. Keyboard events already handled by a dialog are not dispatched as a second global action. The footer continues to show keyboard shortcuts when no gamepad is detected; receiving an emulated key does not identify its physical source.

## SteamOS on-screen keyboard text

Gamescope exports `GTK_IM_MODULE=Steam`. The first import in Electron's main entry replaces that inherited value with GTK's built-in `gtk-im-context-simple` for this app in Gaming Mode. It runs synchronously before toolkit initialization and window creation. Other sessions and explicit IBus/Fcitx choices are preserved. No Steam launch options or system settings are changed, and text is never deduplicated using timing or repeated-character filters.

The full GTK context identifier matters: `simple` alone fell back to the Wayland module in the native check on this machine. [GTK's implementation](https://github.com/GNOME/gtk/blob/gtk-3-24/gtk/gtkimmodule.c) defines `gtk-im-context-simple` as the built-in context. The suspected Steam IM/injected-key overlap is still a diagnosis to verify with the actual Steam overlay, not a confirmed trace of its duplicate events.

Restart Electron fully after rebuilding; Angular hot reload cannot apply the startup change. Open Steam's normal keyboard with its usual shortcut. `npm run test:text-input:smoke` starts an isolated Electron profile with inherited Gaming Mode/Steam IM variables and checks the actual GTK context, native text insertion, repeated letters, backspace and Unicode. Add `--package-resources=/path/to/package/resources` to `node scripts/run-text-input-smoke.js` to inspect packaged code, SQLite and Koffi instead.

These smoke checks and Angular tests **do not reproduce controller operation of Steam's overlay**. Before release, test the packaged app in Gaming Mode: open a search, type `book coffee`, edit with backspace and cursor movement, enter accented text in an appropriate layout, then submit and cancel. Verify each selection inserts exactly once, repeated letters remain, and controller navigation resumes after closing the field. Also repeat text entry on the Desktop. The release blocker remains open until the Gaming Mode check passes.
