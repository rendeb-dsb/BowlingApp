# Regression checklist
- Install/update PWA; confirm banner, cache, data persistence after restart.
- CRUD all management tables; verify validation, order, filters and match deletion cascades.
- Export/import ten tables; reject malformed backups without losing records; import older backup.
- Score entry: averages, blind flags, draft recovery, focus, both tab orders.
- Details: perfect game, all spares, open frames, tenth bonus, legal keypad, mark persistence, game selection, scroll and key feedback.
- Rotation: four eligible bowlers, wrap, exclude blind/opposition, both modes; verify 3-second spinner and cancellation.
- Keypad Prev: previous legal throw, cross frame boundary, skip unused strike second throw, no deletion.
- Blind: first frame 7/2, 9/spare, strike; verify replication, tenth bonus editable, no overwrite of existing later frames, edit copied throws and reopen.
- Settings return: home, lists, forms, Scores, Details and Stats; preserve entered values and selection.
- Stats totals and exact streaks, marks, Rick/Don comparisons.
- Android device: numeric keyboard, wake lock, installed PWA layout and spinner placement.


## b1v77 focused regression
- Upload to the same Bowling GitHub Pages directory without clearing site data. Close/reopen or refresh; verify b1v77 in banner and Settings, all pre-existing records and preferences.
- Open Bowling, Usage and Uno in sequence (and from their standalone installed launchers). Update one and verify others still show their own content and version. Cache inspection: only obsolete caches with the precise Bowling scope/version prefix may be removed. Legacy caches remain.
- With optional artwork/icon temporarily unavailable in a staging copy, verify install/activation still succeeds. Restore optional assets and verify fresh requests load them. Never use staging data instead of production data.
- Online cache-busting URL and standalone URL should return the latest version. Offline exact app shell/worker requests may use this app's own cache; other apps and third-party resources are not intercepted. SQLite CDN may still require internet.
- Open practice Scores, enter unsaved scores and Blind flags, open Settings and save a different order. Verify rows/Details buttons follow the new order and values remain with the correct names. Return to Details and test automatic frame advancement and wrapping, pictures mode, manual Next/Prev, and blind exclusion.
- Try blank, duplicate, skipped and out-of-range positions; verify prior stored order remains valid. Open another Practice session; verify independent order. Reopen the first and verify order persists. Regular Match should hide panel and retain prior roster order.
- Export and reimport a ten-table test backup; verify order, scores and throw marks. Test eight- and nine-table legacy fixture imports and rejected malformed backup. Verify deleting a Practice session removes its order rows.
- Automated focused test (Node 22.13+ with node:sqlite): extract b1v76 separately, then from the new ZIP's root run `node tests/build-check.cjs /absolute/path/to/b1v76/sqlite-worker.js`. Test data are synthetic/in-memory. This tests service-worker event logic using simulated CacheStorage/fetch, the actual worker SQL/API via a Node SQLite adapter, and extracted play-order functions. It is not a substitute for the Android acceptance tests.
