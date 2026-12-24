# b1v81 build checks

Baseline: verified b1v80 archive. BOW-008 saved-pin highlight. No database schema or scoring logic changes; SQLite worker differs only in export version metadata.

## Passed
- Node syntax validation of inline JavaScript, SQLite worker as ES module, service worker and test script.
- All 300 existing b1v80 regression assertions passed (31 cache, 172 actual SQLite worker, 97 UI/extraction/embedded graphics).
- 16 additional saved-pin highlight assertions (actual indicator function executed using DOM/worker adapters): recorded zero, exact frame/ball identity, independent tenth bonus ball, deleted/missing rows, stale selection and card responses, clearing on load/no selection/hidden page, and integration hooks/CSS bright-yellow declaration.
- Total: 316 automated assertions passed. Original six graphics remain byte-identical and embedded; no subfolder deployment changes.
- ZIP integrity verified after packaging.

## Not executed
- Actual phone rendering and live Android PWA update; SQLite WASM/OPFS in a live browser. Automated tests use real SQLite via a Node adapter and simulated DOM/cache. No production database was used.
