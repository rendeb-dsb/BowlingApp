# b1v77 build checks

Baseline: Bowling b1v76; compared service-worker logic with Usage b1v24.

## Passed
- Node syntax checks: application inline JS, SQLite worker, service worker, automated test script.
- 29 cache lifecycle/fetch assertions using simulated service-worker events and CacheStorage: same-scope cleanup, foreign and legacy cache preservation, optional asset missing, scope/allowlist, method restriction, new network responses, no-store requests, versioned worker fallback, redirect rejection, offline fallback and no global cache access.
- 42 further assertions using real Node SQLite with the prior and current worker source via a SQLite adapter: original nine tables unchanged on migration, order validation, session independence, reopen, legacy eight/nine-table import, ten-table roundtrip, rollback on corrupt foreign key and cascade deletion.
- 10 additional assertions for extracted UI ordering and registration/version: default order, custom order, appended members, deduplication, blind exclusion, unchanged Match rotation eligibility, pink panel position and registration/version.
- Total: 81 automated assertions passed. No production data used.
- ZIP integrity verified after packaging.

## Not executed
- Live browser service-worker integration: Chromium executable is unavailable in the build environment, so the automated cache assertions use mocks, not a real browser.
- Device/system acceptance: Android Chrome/PWA cache updates across all apps, real SQLite WASM/OPFS, visual Settings layout, live keypad, spinner, Details navigation and wake lock.
- See TESTS.md. Do not clear site data during device upgrade.
