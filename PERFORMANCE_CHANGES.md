Performance changes — 2026-10-30

Implemented from the findings in [PERFORMANCE_AUDIT.md](PERFORMANCE_AUDIT.md). No Git commits were made. Validation used temporary databases and local/generated media; the user's application database and IPTV provider were not used.

Playback correction: the experimental remote-native playback, automatic stream copying, short fragments, and playback-time ffprobe connections were withdrawn after live/radio continuity and movie-duration regressions were reported. Remote video and radio now use the original FFmpeg paths and flags from `4a4b2ef`. Radio output is MP3 again. The existing direct local-file path remains unchanged. Hardware encoding is not enabled.

Movie duration again comes from saved/provider metadata or the original full-duration FFmpeg probe before remote playback. Browser metadata is trusted only for explicitly direct local files. A short duration reported by a transcoded fragment cannot replace the full movie duration or reset its seek offset. Progress and click-to-seek percentages are bounded, and non-finite values are rejected. See [PLAYBACK_RECOVERY.md](PLAYBACK_RECOVERY.md) for the focused verification and its limits.

Catalogue operations and EPG parsing now run in a dedicated worker that owns the bulk SQLite connection. The database uses WAL. Worker errors reject pending requests rather than leaving IPC calls unresolved. Startup waits for schema migration before opening the window; creating the new search and ordering indexes can add one-time work on the first launch of a large existing database.

Playlist refreshes update changed records in a transaction and retain stable IDs, favourites, hidden/blocked state, duration, watch progress, and cached episodes. Provider identities survive credential and container-extension changes. Changed series metadata invalidates the fetched-episode flag while retaining existing episodes until a valid replacement arrives. Empty episode responses and partial catalogue failures cannot replace working cached content. Initial import records freshness, and concurrent refreshes for one playlist share a job.

Movie/live lists return 150 records per request, with a server-enforced maximum of 300. Series grids return one representative per show; full episodes and descriptive metadata are loaded when a show opens. Movie/live paging retains the original stored channel order by ID, including favourites and search results. The alphabetical ordering introduced with pagination has been removed, together with its index. Radio and the older full-list API explicitly retain stored order as well. Existing series-title sorting remains. Continued browsing retains fetched pages in memory, but the DOM remains bounded and leaving the page releases its subscriptions/data.

Movies, series, live channels and downloads use a shared CDK virtual viewport. Poster grids virtualize five-column rows and recalculate row height when resized. Controller scrolling uses logical item indices rather than querying an offscreen element. Offscreen images use lazy loading and asynchronous decoding. Series grouping uses maps; page-owned replay streams use reference counting.

Contains searches use an FTS5 trigram index for terms of at least three characters and retain LIKE fallback for shorter terms. Insert/delete/name-update triggers keep the index synchronized. Added indexes cover show/season/episode access, category flags and watched records. Unfiltered category summaries and provider movie details have bounded caches. EPG responses can be restricted to the loaded channel IDs and use a binary search over sorted programme times.

Cached home navigation stays available during playlist/EPG updates, and the deliberate two-/three-second menu reveal delays are removed. Pages reload catalogue data when background refresh finishes. Routes and info dialogs are loaded dynamically. Fonts use the system font stack, so production builds no longer fetch Google Fonts. The desktop configuration no longer provides unused hydration/event replay, and quitting no longer clears the HTTP asset cache.

Custom backgrounds are streamed through a range-capable endpoint restricted to the backgrounds directory, rather than transferred as an entire IPC buffer and renderer Blob. Default backgrounds are seeded asynchronously. Download counting avoids reading sidecars, and download listings read metadata asynchronously with bounded concurrency. The player's original progress/end watcher has been restored with the playback path; obsolete details/next-episode timers are still cleared.

Historical checks from the original performance batch are listed below. They did not establish playback reliability, and the existing automated tests are pending redesign. In particular, assertions about the withdrawn remote-playback optimizations are no longer applicable. They must not be used as release sign-off for the recovery:

- Electron TypeScript compilation.
- Angular production build, including templates and lazy chunks, without network font downloads.
- Twelve renderer tests covering cached navigation, page teardown, page loading/cancellation, series grouping, background URLs, player lifetime, native seeking, and virtualized rendering/controller indices.
- Five native tests covering worker responsiveness, legacy database migration, paging/search, refresh/episode/watch-state preservation, EPG windows, real bundled-FFmpeg output, shared probe cancellation, codec selection, accurate-seek fallback, and remote byte-range forwarding. The catalogue fixture server runs only on localhost.
- A 20,000-item virtual-grid test renders fewer than 100 card elements; a 20,000-channel import leaves the caller's event loop responsive.
- The production initial bundle is about 479 kB versus the audited 736 kB, approximately 35% smaller and below the 500 kB warning budget. This reduces initial loading work; total application code still includes lazy chunks.

Run the checks with `npm run test:native`, `npm run test:renderer`, and `npm run build:renderer`. The native runner uses Electron's Node runtime because better-sqlite3 is built for Electron's ABI. The native integration tests require permission to bind a localhost fixture server in restricted environments.

These checks do not replace interactive testing against real providers or packaged Windows/macOS builds. Validate codec/container variants, seeking/resume, rapid channel changes, controller navigation, concurrent recording/downloads, and refresh during playback on the target device. Runtime CPU, battery life and browser first-frame improvements have not been measured end to end. The audit's prototype timing ratios should not be treated as measured whole-application results.
