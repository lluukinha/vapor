# Dependency upgrade — 2026-11-01

Direct dependencies were checked against npm's stable `latest` tags. Both lockfiles include the updates. No prerelease versions or forced peer-dependency resolutions were used.

| Dependency | Previous installed version | Updated version |
| --- | --- | --- |
| Electron | 39.7.0 | 45.2.1 |
| Angular framework | 21.0.5 | 22.2.4 |
| Angular CLI/build/SSR | 21.0.3 | 22.2.5 |
| Angular Material/CDK | 21.2.0 | 22.2.5 |
| Tailwind CSS | 3.4.19 | 4.3.3 |
| better-sqlite3 | 12.6.2 | 13.0.3 |
| electron-builder | 26.8.1 | 26.18.0 |
| TypeScript, Electron build | 5.9.3 | 7.0.2 |
| TypeScript, Angular build | 5.9.3 | 6.0.3 |
| Vitest | 4.0.15 | 5.0.5 |
| jsdom | 27.3.0 | 30.1.3 |

Other direct packages, including Transloco, Express, hls.js, gamepad.js, PostCSS and type definitions, were updated to their latest stable releases. Already-current packages were retained. Angular's TypeScript is the one deliberate exception to `latest`: its compiler requires `>=6.0 <6.1`, so TypeScript 7 cannot be used there. The separate Electron compiler uses 7.0.2.

## Compatibility changes

- Ran Angular's official core/CLI and Material/CDK v22 migrations. They explicitly preserve existing component change detection and XHR behavior rather than adopting changed defaults incidentally.
- Mark the import dialog's completed loading state for change detection before its closing animation detaches the view. The upgraded end-to-end check exposed an `NG0100` error without this update.
- Ran Tailwind's official v4 migration for templates and utility renames. Tailwind now has its own CSS entry and the `@tailwindcss/postcss` plugin in Angular's supported `.postcssrc.json` configuration. Material theming stays in Sass. Replaced the old Sass `@apply ... !important` rule with equivalent declarations. Removed obsolete Tailwind v3 config and Autoprefixer.
- Set an explicit Electron TypeScript `rootDir` to preserve the existing `dist-electron` layout under TypeScript 7. Removed obsolete `@types/electron` (Electron includes its own types) and unused `ts-node`.
- better-sqlite3 13 supplies Node-API prebuilt binaries. Verified the supplied Linux x64 binary loads under Electron 45; it no longer needs an Electron ABI rebuild. Packaging disables automatic rebuilds and explicitly unpacks SQLite/Koffi binaries. `npm run rebuild` now delegates to `npm rebuild better-sqlite3`. Supported target prebuilds must remain included; untested platforms still require platform verification.
- Updated the Electron end-to-end console listener to the current event-details API so renderer errors remain test failures.

Use a Node version supported by Angular 22 (this machine uses 24.15.0), then install with `npm ci` and `npm --prefix angular ci`. [Angular compatibility](https://angular.dev/reference/versions), [Angular updates](https://angular.dev/update), [Tailwind migration](https://tailwindcss.com/docs/upgrade-guide), [Electron breaking changes](https://www.electronjs.org/docs/latest/breaking-changes).

## Security audit

| npm audit scope | Before | After |
| --- | --- | --- |
| Root, all dependencies | 33: 1 critical, 17 high, 15 moderate | 15 moderate |
| Root, production dependencies | — | 0 |
| Angular, all dependencies | 58: 5 critical, 32 high, 20 moderate, 1 low | 0 |

The remaining root reports come from packaging tools' transitive Minimatch dependency and its dependents ([advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)). npm's proposed forced resolution downgrades electron-builder to 20.23.1; it was not applied. A global override to Minimatch 11 would change APIs expected by older dependencies. Keep tracking upstream packaging-tool fixes; do not describe this as a clean audit of every dependency. Audit counts reflect npm's advisory database on the date above, not a guarantee of application security.

## Validation and release limits

Validated the Electron build, 180 renderer tests, 58 native regression tests, production renderer build, an unpacked Linux x64 package, packaged SQLite/GTK/native text checks, and packaged controller utility-process checks with Steam Controller and Steam Deck hardware. The renderer suite includes paired native/keyboard event regressions for desktop PIN entry and context menus, browser fallback, held keys and native editable fields. All app-level tests use isolated temporary data and local fixture media.

The full Electron end-to-end run passes with no renderer errors. It includes four-digit PIN entry using simulated native controller packets alongside actual Electron Enter/Escape events, channel menus through the real CDK overlay, both packet arrival orders, and the existing import, search, playback, recording, download and persistence checks. These paired-event regressions do not replace the user's physical-controller Desktop Mode retest. The refreshed verification package contains the current production renderer.

The production build retains its 500 kB warning: the initial bundle is approximately 525 kB; the 1 MB error budget passes. A current Linux verification build is at `/tmp/vapor-release-check/linux-unpacked/my-tv`; it has not been published.

The separate controller-operated Steam keyboard check in Gaming Mode remains required; see `CONTROLLER_INPUT.md`. A dependency upgrade alone is not evidence that the duplicate text issue is resolved. Windows/macOS hardware and packaging behavior have not been validated here.
