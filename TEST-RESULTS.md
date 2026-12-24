# b1v79 build checks

Baseline: verified b1v78 archive. BOW-004, BOW-005, BOW-006.

## Passed
- Native Node syntax validation for inline JavaScript, SQLite worker as module, service worker and test script. HTML markup IDs checked separately from dynamic dialog templates.
- 29 isolated service-worker/cache assertions covering app and scope ownership, optional 404, reload and no-store fetch, safe activation and fallback.
- 77 direct new pin database assertions through the actual worker using real SQLite (Node adapter): pin mask storage and reopening, exact zero, legal rack/spare/strike/tenth rules, invalid input, unknown numeric predecessor, correction confirmation, manual reconciliation, per-bowler/game isolation, preserving substitute records, Practice normalization and legacy import.
- Remaining worker regression assertions cover b1v78 migration, SQLite backups, invalid import rollback, substitute/score history, cascade and Practice order. Total worker/cache assertions: 201.
- Prior UI logic and focus regression: 40 assertions; Pin Details interaction DOM adapter: 36 assertions covering rack layout, toggling, shared selection across views, view persistence, Done/Cancel, selected throw, disabled prior pins, return symbol, actual six image assets and replacement of backspace. Total combined: 277.
- All six original 3D pin sprites visually checked as a contact sheet; correct standing and red states in three perspectives.
- ZIP integrity checked after packaging.

## Not executed
- Full live Android browser/PWA, live WASM OPFS, actual phone layout, real browser touch and installed service-worker update. Chromium wrapper exists in workspace but its executable is absent; test suite uses actual SQLite and simulated DOM/cache. Follow TESTS.md to verify on the target phone. A production database was not used.
