# Regression checklist
- Install/update PWA; confirm banner, cache, data persistence after restart.
- CRUD all management tables; verify validation, order, filters and match deletion cascades.
- Export/import eleven tables; reject malformed backups without losing records; import older backup.
- Score entry: averages, blind flags, draft recovery, focus, both tab orders.
- Details: perfect game, all spares, open frames, tenth bonus, legal keypad, mark persistence, game selection, scroll and key feedback.
- Rotation: four eligible bowlers, wrap, exclude blind/opposition, both modes; verify 3-second spinner and cancellation.
- Keypad Prev: previous legal throw, cross frame boundary, skip unused strike second throw, no deletion.
- Blind: first frame 7/2, 9/spare, strike; verify replication, tenth bonus editable, no overwrite of existing later frames, edit copied throws and reopen.
- Settings return: home, lists, forms, Scores, Details and Stats; preserve entered values and selection.
- Stats totals and exact streaks, marks, Rick/Don comparisons.
- Android device: numeric keyboard, wake lock, installed PWA layout and spinner placement.


## b1v77 focused regression
- Upload to the same Bowling GitHub Pages directory without clearing site data. Close/reopen or refresh; verify b1v78 in banner and Settings, all pre-existing records and preferences.
- Open Bowling, Usage and Uno in sequence (and from their standalone installed launchers). Update one and verify others still show their own content and version. Cache inspection: only obsolete caches with the precise Bowling scope/version prefix may be removed. Legacy caches remain.
- With optional artwork/icon temporarily unavailable in a staging copy, verify install/activation still succeeds. Restore optional assets and verify fresh requests load them. Never use staging data instead of production data.
- Online cache-busting URL and standalone URL should return the latest version. Offline exact app shell/worker requests may use this app's own cache; other apps and third-party resources are not intercepted. SQLite CDN may still require internet.
- Open practice Scores, enter unsaved scores and Blind flags, open Settings and save a different order. Verify rows/Details buttons follow the new order and values remain with the correct names. Return to Details and test automatic frame advancement and wrapping, pictures mode, manual Next/Prev, and blind exclusion.
- Try blank, duplicate, skipped and out-of-range positions; verify prior stored order remains valid. Open another Practice session; verify independent order. Reopen the first and verify order persists. Regular Match should hide panel and retain prior roster order.
- Export and reimport a ten-table test backup; verify order, scores and throw marks. Test eight- and nine-table legacy fixture imports and rejected malformed backup. Verify deleting a Practice session removes its order rows.
- Automated focused test (Node 22.13+ with node:sqlite): extract b1v77 separately, then from the new ZIP's root run `node tests/build-check.cjs /absolute/path/to/b1v77/sqlite-worker.js`. Test data are synthetic/in-memory. This tests service-worker event logic using simulated CacheStorage/fetch, the actual worker SQL/API via a Node SQLite adapter, and extracted play-order functions. It is not a substitute for the Android acceptance tests.


## b1v78 numbered acceptance tests
- BOW-001: open regular Scores and verify S before B, all unchecked on a new match. Select and cancel picker, then select an eligible substitute. Confirm name changes while row position is unchanged. All original rostered and currently allocated substitute bowlers are excluded from picker. No duplicate or inactive substitutes. Practice has no S column.
- BOW-001: enter valid scores (including 0) for original and substitute, and frame details/marks for each. Uncheck S; original name and original values return; substitute scores remain under substitute ID. Save current regular lineup, close/reopen, reselect previous substitute; prior scores and details reappear. Confirm original and substitute ScoreIds/records not transferred or deleted. Verify invalid nonblank outgoing score prevents switch, and blank cells don't delete saved scores. Verify multiple independent substitutions, correct eligible-slot rotation, cancel picker, session independence, and cascading Match deletion. Export/import eleven tables and legacy ten/nine/eight; reject invalid FKs or duplicate active slots.
- BOW-002: on Game 1 toggled on shows no prior lines; Game 2 shows prior one, Game 3 prior two. Verify each cumulative total from actual same bowler and session, including when switching to a substitute. Confirm read-only boxes ignore keypad and scroll horizontally in sync. Toggle off immediately removes rows. Reopen app and switch bowler; preference retained. Check incomplete prior details, zero score, and total fallback. Confirm compact scorecard and visibility of scoring pad on Samsung phone.
- BOW-003: create partially entered cards at different frames for two bowlers. Header Next and Prev must scan destination card (same game), not reuse previous frame. Verify first throw, blank/open/spare, regular strike, ninth strike into tenth, tenth strike bonus 2/3, tenth spare bonus, completed open tenth and completed tenth strike. Return from Settings/reopen/focus and verify active frame visible. Keypad Prev backs up a legal throw without deleting; existing three-second auto rotation remains.
- All b1v77 checks still apply: scoped caches, saved Practice Play Order, database/setting preservation, previous layout and scoring behavior.
