Vapor performance audit — 2026-10-30

Reviewed revision: `4a4b2ef`. This document records the pre-implementation audit; its source references describe that revision. Application source was unchanged during the audit. Subsequent implementation and validation are documented in [PERFORMANCE_CHANGES.md](PERFORMANCE_CHANGES.md). No Git commits were made. Audit prototypes, builds, benchmark databases, and generated media were written under `/tmp`. The user's application database was not opened or modified, and no IPTV provider was contacted.

The largest opportunities are in live-video startup, unnecessary transcoding, catalogue rendering, subscription lifetimes, and work performed on Electron's main thread. These have substantially more potential than changing frameworks or broadly upgrading dependencies.

**What was examined and verified**

The review covered Electron startup, IPC handlers, SQLite schema and queries, playlist import/refresh, EPG parsing, the HTTP/FFmpeg proxy, both player components, catalogue pages and templates, controller polling, downloads/recording, background media, routing, production build configuration, dependency inclusion, and existing tests.

The installed environment was Electron 39.7.0 / Node 22.22.0 inside Electron, better-sqlite3 12.6.2 / SQLite 3.51.2, Angular 21.0.5, and RxJS 7.8.2, on an AMD Custom APU 0405. Benchmarks used the installed Electron runtime and native SQLite module, plus the bundled Linux FFmpeg. The system Node runtime used for Angular builds was 24.15.0.

These are local component benchmarks and source-level findings. They are not measurements of complete browser first-frame latency, real provider response times, steady-state playback CPU, battery life, or full-app memory retention. Those require an interactive application profile and representative streams. Scratch database storage and anonymized generated stream URLs also differ from an actual user's database. Do not interpret the ratios below as guaranteed whole-app speedups.

| Experiment | Current behavior | Prototype / comparison | Conditions |
| --- | --- | --- | --- |
| First live MP4 media fragment | 8,132 ms | 797 ms with a one-second GOP | One run per configuration; bundled FFmpeg; local 12-second 720p30 H.264/AAC fixture paced with `-re`; measures first `moof`, not browser first frame |
| FFmpeg CPU used for 12 seconds of media | 4,025 ms software video/audio transcode | 328 ms copying video and encoding audio; 17 ms copying both | Median of three runs; same synthetic fixture; no provider/network or browser work |
| Group 20,000 distinct series | 1,006 ms | 10.5 ms using maps | Five-run median; actual grouping method extracted from source; synthetic placeholders; outputs compared equal |
| Fetch largest supplied movie category | 12.47 ms; 5,352 rows; 2.31 MB JSON | 0.11 ms; first 100 display records; 20.2 kB JSON | Seven-run warm median; installed SQLite and repository schema/indexes; reduced result intentionally contains a page, not the full category |
| Clone / alphabetically sort that full category | 19.66 ms clone; 11.96 ms sort | Avoid transferring and sorting the full category | `structuredClone` is a serialization-cost proxy, not a measurement of Electron IPC |
| Movie category-count search for `%star%` | 95.76 ms | 2.77 ms with FTS5 trigram candidates | Seven-run warm median; 146,384 supplied movies; equivalent category counts; prototype explicitly drives the join from FTS candidates |
| Read one show's 50 episodes | 15.17 ms | 0.09 ms with a matching show/season/episode index | Seven-run warm median; 100,000 synthetic episodes |
| Initial production JS + CSS | 736.25 kB | 472.92 kB with lazy routes, about 36% less | Isolated builds; both comparison builds disable font inlining; home remains eager; total application code is split, not removed |
| Destroyed-page subscription reproduction | 50 source subscriptions remained after 50 visits; 50 duplicate query callbacks on playlist change | Zero remained with reference counting | Minimal reproduction of the live-category RxJS pipeline; not an app heap measurement |
| Parse XMLTV guide | 435 ms for 100,000 entries; 1,140 ms for 300,000 | Move parsing off the main thread | Three-run median; actual parser; synthetic guides of 13.1 MB and 39.5 MB |

The supplied JSON files contain 26,865 live streams and 146,384 movies. The movie file is 75.1 MB, spans 494 categories, and its largest category has 5,352 movies. In the native runtime, parsing the already-read movie JSON took a 350 ms median, mapping it took 51 ms, and inserting its channels in a single transaction took 1,058 ms. Those timings exclude provider download time. They demonstrate that the existing sample catalogue is already large enough for these issues to matter.

**Prioritized findings**

1. **Shorten live-video fragments to improve channel startup. Priority: high. Effort: small.**

   Evidence: [proxy-server.ts](electron/util/proxy-server.ts:464) uses `frag_keyframe+empty_moov` with software x264 encoding and no explicit GOP or fragment duration. Sending an MP4 initialization header quickly does not mean playable media has arrived. In the controlled experiment, initialization bytes arrived in about 41 ms, but the first media fragment arrived after 8.1 seconds.

   A prototype adding `-g 30 -keyint_min 30 -sc_threshold 0` at 30 fps delivered its first media fragment in 0.8 seconds. Implement a deliberate fragment/keyframe policy based on actual frame rate, and evaluate a bounded `frag_duration` where appropriate. A fixed frame count means a different duration at 25, 50, or 60 fps. Shorter GOPs can increase bitrate; stream-copy mode also needs a fragmentation policy that accommodates the provider's existing keyframes. Measure first decoded frame and sustained buffering with representative sources before selecting defaults.

2. **Choose direct playback, remuxing, or selective transcoding based on codecs. Priority: high. Effort: medium to large.**

   Evidence: [proxy-server.ts](electron/util/proxy-server.ts:460) sends every remote video through libx264 and AAC. [player.ts](angular/src/app/components/player/player.ts:182) selects direct playback only for files already marked `directPlay`, which currently routes to `/local-file`. Radio also always re-encodes to MP3 at [proxy-server.ts](electron/util/proxy-server.ts:125).

   Extend the existing local-file strategy to remote media. Use native playback for supported containers/codecs, a range-capable byte proxy when provider headers require one, stream copying when only the container needs changing, and audio-only conversion when video is compatible. Use full video encoding only when required. Determine support from codec/container metadata and the target Electron platform, not file extension alone. Preserve HTTP redirects, user-agent requirements, range seeking, and fallback behavior. AC3/E-AC3/DTS inputs need explicit audio handling.

   The fixture benchmark used about 237 times less FFmpeg CPU for remuxing than for the current full transcode. That ratio illustrates avoided encoding work; it does not predict total application CPU or battery savings. Evaluate VAAPI, VideoToolbox, and Windows hardware encoders only for the remaining necessary transcodes, with a software fallback and device-specific validation. Changing the preset alone cannot provide the benefit of avoiding encoding.

3. **Make the home menu usable before background updates finish. Priority: high. Effort: small.**

   Evidence: [system.service.ts](angular/src/app/services/system.service.ts:66) sets startup loading until both playlist refresh and EPG download finish. [home.ts](angular/src/app/pages/home/home.ts:103) discards controller/keyboard actions while this flag is true. Separately, [system.service.ts](angular/src/app/services/system.service.ts:125) deliberately delays the logo by two seconds and menu buttons by three seconds.

   Show the cached catalogue and enable navigation immediately; present refresh as background status. Shorten or make optional the reveal delay. Keep an input block only for operations that actually require it, such as an unfinished first import with no usable catalogue. Update counts and route data when a background refresh completes, rather than making cached content wait for the network. Mouse and controller behavior should follow the same readiness policy.

4. **Stop making playback wait for duration metadata. Priority: high. Effort: small to medium.**

   Evidence: [player.ts](angular/src/app/components/player/player.ts:198) awaits `/duration` before assigning the stream URL when duration is unknown. [proxy-server.ts](electron/util/proxy-server.ts:559) permits five 10-second probes separated by 500 ms: approximately 52 seconds on the repeated-timeout path, before the player starts requesting video. Probing also creates another provider connection.

   Start playback immediately and populate duration asynchronously. Prefer cached provider metadata or duration discovered by the playback process. The movie-info path already saves provider duration when available; retain that optimization. Where a separate probe is needed, use the bundled ffprobe with a bounded deadline, deduplicate concurrent probes by media identity, and cancel obsolete work when playback changes. A `playId` check prevents a stale UI continuation but does not stop its FFmpeg/network work. Capture the channel ID before asynchronous metadata work so a later result cannot update a different selection. Briefly cache failures to prevent repeated expensive probes.

5. **Bound catalogue data and render only the visible window. Priority: high. Effort: medium.**

   Evidence: [main.ts](electron/main.ts:291) returns `SELECT * ... .all()` without a limit. [vod.html](angular/src/app/pages/vod/vod.html:100), [series.html](angular/src/app/pages/series/series.html:100), and [channels.html](angular/src/app/pages/channels/channels.html:176) render the complete result. Movie and series posters lack `loading="lazy"`; live channel logos already have it. Stable tracking keys and OnPush are already used on major catalogue pages, but neither limits the number of DOM nodes.

   Add bounded IPC APIs returning display fields and a cursor, with a defined stable ordering. Fetch full playback/details records only when selected. Pair this with virtual scrolling; for the five-column poster layout, virtualize fixed-height rows, with five items per row, rather than treating variable grids as a simple single-column list. Keep selected indices independent of rendered DOM indices, and replace the current `ViewChildren.get(index).scrollIntoView()` navigation with viewport index scrolling. Preserve controller focus when offscreen rows are recycled.

   Lazy-load and asynchronously decode offscreen posters, retain image dimensions, and consider a bounded resized thumbnail cache. Keep the visible first row responsive. A local-image endpoint should support a sensible validation/cache policy. Retain the normal HTTP cache across launches: [main.ts](electron/main.ts:774) currently clears it on every quit, which adds shutdown work and removes reusable cached assets for later launches.

6. **Replace repeated series array scans with maps. Priority: high. Effort: small.**

   Evidence: [series.ts](angular/src/app/pages/series/series.ts:830) calls `seriesList.find()` for each channel and then searches the show's seasons. With many unique show placeholders, the first search grows quadratically. The extracted method measured 73 ms at 5,000 unique shows, 314 ms at 10,000, and 1,006 ms at 20,000. A map-based prototype measured 2.2, 3.4, and 10.5 ms respectively and produced equal JSON output for these fixtures.

   Accumulate shows in a `Map<string, ...>` and seasons in a per-show map, then sort the final show list once. Preserve insertion behavior, logo fallback, hidden-item rules, and final ordering. Precompute resume labels when episode/progress data changes; [series.html](angular/src/app/pages/series/series.html:128) currently calls a method that scans a show's episodes during view checks. Ultimately a series grid should request show summaries, with episodes fetched for the selected show.

7. **Release page-level replay subscriptions when pages are destroyed. Priority: high. Effort: small.**

   Evidence: [channels.ts](angular/src/app/pages/channels/channels.ts:89), [vod.ts](angular/src/app/pages/vod/vod.ts:76), and [series.ts](angular/src/app/pages/series/series.ts:107) use `shareReplay(1)` on long-lived source pipelines. A subscriber's downstream `takeUntil` does not force these replay operators to unsubscribe their own sources. The installed RxJS implementation defaults `refCount` to false.

   Use `shareReplay({ bufferSize: 1, refCount: true })` for page-owned streams, or place destruction-based termination upstream of the shared observable. Audit each stream's intended lifetime instead of replacing every root-service cache blindly. A reproduction of the live-category pipeline retained 50 subscriptions after 50 page exits and ran 50 obsolete callbacks on a playlist change; enabling reference counting left zero. Verify real retention with heap snapshots after repeated navigation and a forced collection.

8. **Move bulk database and EPG processing off Electron's main event loop. Priority: high. Effort: medium to large.**

   Evidence: [main.ts](electron/main.ts:617) synchronously imports channels through better-sqlite3; [main.ts](electron/main.ts:892) synchronously reads and parses an entire guide. The HTTP media proxy runs in this same process. Marking an IPC handler `async`, or putting synchronous work inside `setImmediate`, does not move its computation to another thread.

   Give catalogue storage/import work a dedicated worker that owns its database connection. Stream or batch large imports, and return bounded results. Move XMLTV parsing to a worker or streaming parser, with a bounded cache, then send the renderer only the channel/time window it needs. The existing parsed-guide mtime cache is useful and should be preserved. For sorted programme arrays, use a binary search for the current programme and a bounded forward scan rather than filtering every entry for every channel.

   The actual parser blocked for 435 ms on 100,000 synthetic entries and 1.14 seconds on 300,000. A movie insert transaction blocked for about 1.06 seconds. During such work, main-process IPC and media-proxy callbacks cannot run. WAL can help concurrency once separate database connections are introduced, but does not make synchronous JavaScript or a synchronous SQLite call nonblocking. Choose durability settings deliberately.

9. **Optimize the query shapes that existing indexes do not cover. Priority: medium to high. Effort: small to medium.**

   Evidence: [main.ts](electron/main.ts:854) already creates playlist/type, category, and favourite indexes. Their existence does not make all queries fast. [main.ts](electron/main.ts:324) filters by show and orders episodes without a matching index. Filtered category queries apply `LOWER(name) LIKE '%term%'`, so an ordinary name index cannot turn the contains search into a narrow range lookup.

   A prototype `(playlistId, type, show, season, episode)` index changed the episode query plan from scanning series rows plus a temporary sort to a selective ordered lookup: 15.17 ms to 0.09 ms for 100,000 synthetic episodes. Verify index value against import/write overhead and other representative queries before adding it.

   For contains search, evaluate FTS5's trigram tokenizer, preserving existing case/substring semantics. Drive the plan from FTS candidates and inspect `EXPLAIN QUERY PLAN`; a naive join order can perform badly. The category-count search prototype fell from 95.76 to 2.77 ms for `%star%`. Account for index storage, rebuild/update cost (about 1.12 seconds to build on the scratch catalogue), search terms shorter than three characters, Unicode, and wildcard characters. Search currently submits a dialog result, so adding a keystroke debounce is not the primary fix.

   Unfiltered category totals repeatedly scan and aggregate the entire media type: 84 ms in the first scratch run. Cache or maintain these summaries and invalidate them on import/hide/block changes. A covering `(playlistId,type,category,isBlocked,isHidden)` index also improved a separate comparison from 108 to 43 ms; this is a separate run, not directly comparable to the earlier 84 ms number. Prefer a targeted solution over accumulating overlapping indexes. Consider a partial resume-history index after measuring actual watch-history queries.

10. **Refresh incrementally and avoid immediately importing a new playlist twice. Priority: medium to high. Effort: small for the duplicate import, large for incremental refresh.**

    Evidence: [main.ts](electron/main.ts:539) fetches a full catalogue, caches every existing row's user state, deletes all channels, then reinserts them. The delete is outside the insert transaction. [main.ts](electron/main.ts:334) resets every series' `episodesFetched` to zero on upsert. This discards fetched episode rows during refresh and creates more future episode requests.

    Store provider stream/series IDs and use them as stable identities. Diff or upsert changed records, preserve cached episodes when provider metadata is unchanged, and remove missing rows atomically. Avoid using names alone as metadata keys. For full replacements, stage data and switch it in a short transaction so the current catalogue remains usable.

    Initial `save-playlist` imports do not set `last_refreshed`, whereas the system service refreshes a newly selected default playlist. Set freshness after a successful initial import to avoid a second immediate full fetch/import. Also deduplicate concurrent refreshes for the same playlist. The existing 24-hour refresh checks are valuable and should remain.

11. **Lazy-load routes and expensive dialogs; make fonts local. Priority: medium. Effort: small to medium.**

    Evidence: [app.routes.ts](angular/src/app/app.routes.ts:1) statically imports all nine pages. The measured production build generated one 701.90 kB JavaScript file plus 34.36 kB CSS, exceeding its 500 kB initial warning budget by 236.25 kB. Keeping home eager and converting other routes to `loadComponent` reduced an isolated build's initial total to 472.92 kB. This is code splitting, not a 36% reduction in the application's total code.

    Some savings are constrained by [dialog.service.ts](angular/src/app/services/dialog.service.ts:5), which eagerly imports every dialog into a service used widely. Dynamically import heavier info dialogs when opened. Measure first navigation latency and preload only likely routes after home becomes usable. Confirm lazy chunks work in the packaged `file://` application.

    [index.html](angular/src/index.html:10) uses Google Fonts. The first production build failed because its font-inlining network request was blocked; retrying with network approval succeeded. Package font files locally, or use suitable system fonts, to make offline builds/startup more predictable. The desktop build has no server entry configured but still provides hydration/event replay: evaluate removing those desktop-only-unneeded providers after checking any separate web/SSR requirements.

12. **Read details and filesystem metadata only when needed. Priority: medium. Effort: small to medium.**

    Evidence: [main.ts](electron/main.ts:363) returns all columns for every series, and [series.ts](angular/src/app/pages/series/series.ts:325) requests the map on entry. The grid does not need all plots, cast, backdrops, and directors. [downloads.ts](electron/util/downloads.ts:712) counts downloads by constructing the entire full-detail download listing, including per-file stats and sidecar reads; home requests this count.

    Fetch lightweight series summaries and selected-show details separately; cache provider movie info with an expiry instead of refetching on every dialog open. Implement a count-only directory traversal, and read each folder's download metadata when selected. Use asynchronous I/O or a worker for larger libraries, with bounded concurrency. Preserve the existing local header/sidecar cache, which already avoids unnecessary repeated probes.

13. **Avoid copying whole background videos through IPC and trim redundant periodic work. Priority: lower, except very large custom backgrounds. Effort: small to medium.**

    Evidence: [main.ts](electron/main.ts:169) reads an entire background into memory and returns its buffer through IPC; [app.ts](angular/src/app/app.ts:65) turns it into a renderer Blob. A range-capable local protocol/endpoint can serve this media without eagerly moving its entire contents through IPC. Keep directory restrictions and a separate allowance for the backgrounds directory. Seed default backgrounds asynchronously or on demand: wrapping `copyFileSync` in `setImmediate` still blocks when copying begins.

    [player.ts](angular/src/app/components/player/player.ts:44) starts a perpetual animation-frame watcher even for live playback. Its `progressPercent` has no corresponding binding in the player template, while the wrapper already has a 500 ms tick. Use the video's native `ended` event and a single appropriately throttled progress mechanism. The gamepad polling loop does useful frame-based input work and is already stopped on disconnect; it is not an obvious first optimization. Do not assume these loops trigger global Angular checks every frame: this app does not include zone.js.

    Clear an existing details timer before starting a replacement, and clear the next-episode prompt timer on wrapper destruction. Bound duration/EPG caches and expire entries as playlists or files change. On macOS, investigate input seeking for local transcoded files: the HTTP-range workaround need not automatically apply to disk files. These are secondary to the larger paths above.

**Implementation order**

Start with the live-fragment policy, immediate cached-home navigation, duplicate-refresh prevention, map-based series grouping, replay-subscription lifetimes, and nonblocking duration lookup. These offer concrete gains with relatively limited changes. Add regression coverage for each behavior as it changes.

Next implement the paged catalogue API and virtualized UI together, then matching query indexes/search and lightweight detail APIs. Move import/EPG work to workers and make catalogue refresh atomic. Introduce codec-aware remote playback with a deliberate compatibility/fallback matrix. Route splitting and local fonts can proceed independently. Measure each change before combining unrelated optimizations.

Keep the existing useful optimizations: prepared inserts inside transactions, current category/favourite indexes, stable template tracking keys, OnPush catalogue pages, cached local codec/duration metadata, direct local byte-range playback, parsed EPG caching, 24-hour network freshness checks, throttled download progress, stream-copy recordings/download remuxes, and seek-input debouncing. Unused packages such as hls.js and gamepad.js did not appear in the generated JavaScript inputs; removing them may reduce installation/package overhead but should not be claimed as a renderer-speed improvement. SSR dependencies likewise do not prove that SSR work is running in this desktop build.

**Validation and follow-up measurements**

Electron TypeScript checking passed using `node node_modules/typescript/bin/tsc --noEmit`. The Angular production build passed after the permitted font download, with the initial-size warning described above. The existing Angular test command failed during compilation: stale imports reference `Player`, `Channels`, `Home`, `Login`, and `Vod` instead of current exports; the series spec references a missing `./vod`; and the test compilation lacks the `NodeJS` type used in player.ts. These failures predate this report, and no tests were changed.

For a baseline and each implementation, record cold/warm launch to usable menu, channel selection to first decoded frame, VOD start with unknown duration, seek completion, category selection to usable first row, filter completion, controller-input-to-highlight latency, renderer DOM count/heap, main-process event-loop delay, and FFmpeg CPU. Compare p50/p95 across repeated runs. Include the supplied large movie catalogue and a series catalogue with thousands of distinct shows, not only tiny fixtures.

Use Chrome/Electron performance traces and heap snapshots for repeated page entry/exit. Add main-process event-loop-delay instrumentation and timestamps around import, parse, database queries, IPC, and first frame. Exercise offline startup, stalled metadata/EPG responses, rapid channel changes, large guides, playback during refresh, direct/remux/transcode formats, seeking/resume, and packaged Linux/Windows/macOS behavior. Reasonable starting targets are no main-thread operation longer than 50 ms during playback, bounded rendered rows regardless of catalogue size, no accumulating destroyed-page subscriptions, and cached navigation independent of network refresh. These are proposed acceptance criteria, not claims about current results.

Raw benchmark artifacts in this session: `/tmp/vapor-performance-bench.cjs`, `/tmp/vapor-performance-results.json`, `/tmp/vapor-ffmpeg-bench.cjs`, `/tmp/vapor-ffmpeg-results.json`, `/tmp/vapor-live-fragment-bench.cjs`, `/tmp/vapor-live-fragment-results.json`, `/tmp/vapor-epg-results.json`, `/tmp/vapor-covering-index-results.json`, `/tmp/vapor-lazy-prototype.cjs`, `/tmp/vapor-lazy-results.json`, and `/tmp/vapor-performance-build/stats.json`. Temporary files may be removed by the operating system later.

Primary technical references: [Electron performance guidance](https://www.electronjs.org/docs/latest/tutorial/performance), [Angular route loading](https://angular.dev/guide/routing/loading-strategies), [Angular CDK scrolling](https://material.angular.dev/cdk/scrolling/overview), [SQLite FTS5 trigram tokenizer](https://sqlite.org/fts5.html#the_trigram_tokenizer), [FFmpeg stream copying](https://www.ffmpeg.org/ffmpeg.html#Streamcopy), and [FFmpeg fragmentation](https://www.ffmpeg.org/ffmpeg-formats.html#Fragmentation). Replay lifetime behavior was additionally verified against the installed RxJS source and the local reproduction.
