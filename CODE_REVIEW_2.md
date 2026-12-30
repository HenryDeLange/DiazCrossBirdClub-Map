# Code Review 2 - DiazCrossBirdClub-Map

- **Date:** 2026-12-30
- **Starting commit reviewed:** `fb001c3` (`robot code review fixes (local, muse glimmer)`)
- **Scope:** audit the original review's implementation, correct regressions and incomplete work, and perform a fresh review of the complete codebase.

## Summary

The original agent made substantial, generally sound fixes. Lint, tests, and the production build passed on `fb001c3`, but the second pass found three incomplete fixes and several additional issues across app loading, PWA, map/species, calculations, editor, and audio.

All actionable correctness, lifecycle, accessibility, and performance findings from this pass were corrected. A few larger refactors remain as recommendations because their current impact is low and they would create broad, non-surgical churn.

A final review of the implemented diff caught a React StrictMode effect-replay bug in the new recorder lifecycle guard; the mount ref is now restored during setup and the full validation was rerun.

## Final validation

| Check | Result |
| --- | --- |
| `npm run lint` | Pass |
| `npm test` | Pass: 110/110 |
| `npm run build` | Pass |
| `dist/404.html` matches `dist/index.html` | Yes, SHA-256 hashes match |
| Initial route preloads `edit` or `audio` chunks | No |
| `git diff --check` | Pass |

## Audit of `fb001c3` / `CODE_REVIEW.md`

### Incomplete fixes corrected

| Finding | Resolution |
| --- | --- |
| Editor operations could violate the title-first invariant | Added pure feature operations that promote/demote/delete title Points while preserving the first-feature invariant and selection. Added four regression tests. |
| Tide screen-reader summary still used the browser-local calendar day | The accessible summary now filters with the station timezone and the shared zoned-day interval helper. |
| Pending iNaturalist open survived close after `moveend` | The scheduled animation frame is now tracked and cancelled during close, re-click, and unmount. |

### Original review housekeeping

- `T1`-`T4` had been implemented but their checkboxes were stale in `CODE_REVIEW.md`.
- `M11` (out-of-base routing fallback) was fixed in `src/appRouting.ts`.
- `P3` (route chunks preloaded on every visit) was fixed by disabling recursive dependency capture for the `edit` and `audio` code-splitting groups. The production `index.html` no longer preloads either route.
- `P5` remains intentionally unchanged: the app's full offline requirement justifies the PWA precache.
- `P6` remains a recommended dedicated refactor: `BirdingMap.tsx` is large, but it is functioning and should not be split without a focused state/lifecycle test pass.
- `P7` remains a low-priority performance recommendation for large future editor documents.

## Fresh whole-codebase findings and disposition

### App shell, PWA, and build

| Severity | Finding | Disposition |
| --- | --- | --- |
| Medium | Lazy route failures could blank the app. | Fixed with a route error boundary and retry/reload UI. |
| Medium | `beforeinstallprompt` could fire before the lazily loaded map registered its listener. | Fixed by eagerly capturing and sharing the install event from `main.tsx`. |
| Medium | Opening the cache drawer inspected and cloned every cached response. | Fixed by counting cache entries without reading bodies and using `StorageManager.estimate()` for aggregate storage. |
| Low | Routing could classify paths outside a configured base path. | Fixed in `appRouting.ts`. |
| Low | The React chunk is large (about 173 KB gzip). | No action: it contains the initial React/React DOM runtime and is required on every route; splitting it would not reduce initial work. |
| Low | `edit` and `audio` route assets were initial preloads. | Fixed; verified from the generated `dist/index.html`. |

### Map and species

| Severity | Finding | Disposition |
| --- | --- | --- |
| Medium | Global species text searches could return non-avian taxa. | Fixed: iNaturalist requests are restricted to `Aves`, and GBIF searches use the Aves higher taxon/class constraint. |
| Medium | Species source preference accessed `localStorage` unsafely. | Fixed with the existing safe-storage helpers. |
| Medium | A unique child-location match selected the parent heading. | Fixed: unique-match names and focus now prefer the actual matching child. |
| Medium | A completed iNaturalist request could publish after its replacement began. | Fixed with an abort guard before committing data. |
| Low | The logo broke under a non-root deployment base path. | Fixed with `BASE_URL`. |
| Low | Drawer motion ignored reduced-motion preferences. | Fixed for panel, backdrop, and drag-state transitions. |

### Calculations and editor

| Severity | Finding | Disposition |
| --- | --- | --- |
| Medium | The Astra page did not say which timezone its labels used. | The app now explicitly displays the device timezone; deriving the coordinate's IANA timezone would require a new location-timezone data source and is not inferable reliably from coordinates alone. |
| Medium | The “current tide” panel could combine the selected date's extrema with today's time. | Fixed: the panel is suppressed unless the selected station-local calendar day contains `now`. |
| Medium | The tide accessible summary filtered by the browser day. | Fixed with the station-zoned day interval. |
| Medium | `javascript:` and relative GeoJSON links passed validation and were rendered as links. | Fixed with shared `http`/`https` URL validation at both editor and render boundaries. |
| Medium | Mount-time geolocation could overwrite coordinates being edited. | Fixed: the automatic result is ignored after user editing/focus begins; explicit locate still applies. |
| Medium | Promote/demote/delete/reorder could break title-first ordering. | Fixed and regression-tested. |
| Low | Full Leaflet serialization/rebuild on every editor geometry edit. | Deferred as `P7`: current bundled files are small; profile before a more invasive incremental-layer refactor. |

### Audio

| Severity | Finding | Disposition |
| --- | --- | --- |
| High | Pending microphone startup could outlive the page or run twice. | Fixed with synchronous permission/startup guards, generation invalidation, and late-stream cleanup. |
| Medium | Startup exceptions after `getUserMedia` could leave microphone tracks active. | Fixed: the acquired stream is stopped on every failed startup path. |
| Medium | Recorder errors could still publish a partial recording as ready. | Fixed: failed captures bypass decoding and the ready state. |
| Medium | A late Wake Lock request could survive recording stop. | Fixed with pending-request coalescing and state re-check before retaining a lock. |
| Medium | Playback could begin after leaving the editor while denoise work was pending. | Fixed with playback generation invalidation and cleanup cancellation. |
| Medium | Worker processing retained redundant full-clip channel copies. | Fixed by processing transferred buffers in place and transferring result buffers back. |
| Medium | Typed frequency bands outside the analyzed range disappeared from the graphic. | Fixed by clamping ranges to the analyzed bounds before storage. |
| Medium | Spectrogram `touch-action: none` blocked mobile page panning. | Fixed: normal graphics allow vertical panning; only active band tools and trim handles suppress it. |
| Medium | The seek slider contained nested trim sliders. | Fixed: the graphic is a group and seek is a separate slider alongside the trim controls. |
| Medium | The whole audio card was a live region, repeatedly announcing elapsed seconds. | Fixed: the broad live region was removed while discrete processing/save feedback remains announced. |

## Positive observations

- The species request queues, GBIF/iNaturalist filtering, pagination, aborts, caching, and virtualized grids remain well structured.
- PWA deep-link fallback generation, update activation, theme initialization, and runtime cache scoping are sound.
- Tide zoned-date conversion explicitly handles 23/25-hour days and DST gaps/overlaps.
- The audio worker has per-request generation checks, cancellation, persistent error handling, and main-thread yielding fallbacks.
- Most interactive drawers and media overlays now expose focus management and keyboard behavior.
- GeoJSON is validated both in the editor and with a complete bundled-data sweep.

## Remaining recommendations

1. **Dedicated `BirdingMap` decomposition:** split state machines/hooks only after introducing focused lifecycle tests; this is a maintainability refactor, not a current correctness defect.
2. **Profile editor updates at realistic large-file sizes:** replace full Leaflet serialization/rebuild only if measurements show a user-visible cost.
3. **Optional location-timezone lookup for Astra:** add only if location-local civil time becomes a stated requirement and a reliable timezone provider/data source is accepted. Until then, the UI explicitly labels output as device-local.
