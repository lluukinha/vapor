Playback recovery — 2026-10-30

The earlier performance batch changed playback too broadly and introduced regressions. This recovery restores the established remote playback paths from revision `4a4b2ef`, while retaining the independently requested fullscreen shortcut and download-folder deletion.

The movie-duration regression has a concrete source-level cause: the experimental `onloadedmetadata` handler accepted a finite browser duration for any remote stream, treated that stream as native playback, replaced the full movie duration, and reset its seek offset. A duration reported for a short transcoded fragment is not the movie length. The resulting progress percentage was not bounded.

The exact provider-specific cause of the live/radio stalls has not been established from provider traces. Instead of adding more playback experiments, the additional probing connections, codec-copy/native-remote selection, AAC radio MP4 output, and short-fragment/keyframe changes have been removed from the runtime playback path. Live/VOD FFmpeg flags, radio MP3 output, duration probing/retries, local direct-file distinction, and playback teardown match the pre-update implementation. The separate background-file endpoint remains.

Remote movie duration again comes from existing full-length metadata or the original FFmpeg duration probe. Browser duration is accepted only for explicitly direct local files. Provider movie information refreshes stale cached durations when it supplies a valid duration. These updates target the selected movie; no watch history or durations have been cleared in bulk. Progress is clamped to 0–100%, and invalid/zero-width progress-click calculations are ignored.

A temporary verification harness ran the actual Angular application and its player components in an isolated Electron window, against generated local media and the compiled HTTP proxy. It did not use the user's application profile, database, or IPTV provider:

- Live playback advanced from 0.446 to 9.834 seconds over a 10-second observation, with no end or media error. The generated live source was opened once.
- Radio playback advanced from 0.366 to 9.587 seconds over a 10-second observation, with no end or media error. The generated radio source was opened once.
- A generated 120-second movie retained its full duration when the actual video element received a simulated 0.5-second fragment-metadata event.
- The actual progress getter returned 100% for overshoot and 0% for negative or non-finite positions.
- Seeking to 30 seconds continued at logical time 31.103 with duration still 120 seconds.
- Square entered fullscreen, and Back retained browsing highlight index 7.

With the user's authorization, a second isolated Electron check read the saved IPTV database in read-only mode and used the real provider. Credentials were kept out of diagnostic output and temporary scripts; settings, watch history, and cached durations were not written. The account was active and allowed one simultaneous connection. Streams were checked sequentially, waiting for the account to become idle between media types.

- A real live channel advanced from 0.317 to 30.326 seconds during a 30-second observation, without pausing, ending, or reporting a media error.
- A real radio channel advanced from 0.257 to 27.894 seconds during a 30-second observation, without pausing, ending, or reporting a media error.
- A real movie advanced from 0.473 to 30.494 seconds during a 30-second observation, without pausing, ending, or reporting a media error.
- For that movie, the provider and saved cache both reported 5,340 seconds; a fresh FFmpeg container probe reported 5,346.94 seconds. This small metadata difference is distinct from accepting a short fragment as the full movie. The probe duration survived a simulated 0.5-second fragment-metadata event, and progress overshoot was limited to 100%.
- A focused follow-up used a freshly built development renderer. The actual VOD page metadata callback replaced a deliberately stale 0.5-second duration held in the isolated renderer with the provider's 5,340-second value. Only the dialog response was automated; database duration updates were stubbed to preserve the user's data.
- Seeking that provider movie to 60 seconds continued at logical time 61.102 seconds, with the full 5,340-second duration retained and progress at 1.144%.
- All diagnostic streams were closed, and the provider reported zero active connections at completion.

During the follow-up, the temporary development build initially used `/` as its base URL and could not load from a local file. That diagnostic setup failure occurred before a provider media request; changing the temporary build's base URL to `./` resolved it. The application's existing production build command already uses `./`.

The single-connection account makes additional stream probes a plausible contributor to the earlier live failures, but does not establish the exact cause of every prior stall. These are focused checks of actual Electron/Angular media behavior, not a replacement test suite or release sign-off. Longer sessions, the shipped build on the target device, and platform-specific behavior still require verification. The existing automated tests were not rewritten or used as evidence; some still describe the withdrawn optimizations and await redesign as requested.

Temporary harness: `/tmp/vapor-recovery-browser-check.cjs`. Results: `/tmp/vapor-recovery-browser-results.json`. Pre-recovery playback sources: `/tmp/vapor-playback-before-recovery/`. The temporary files may be cleaned by the operating system. No Git commits were made.

Provider diagnostic harness: `/tmp/vapor-provider-browser-check.cjs`. It contains no provider credentials; these are read into memory from the read-only database when run. Provider checks require network access and an available connection slot.
