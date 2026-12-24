# b1v78 build checks

Baseline: verified b1v77 ZIP. Numbered changes BOW-001, BOW-002, BOW-003.

## Passed
- Node syntax validation for application inline JS, SQLite worker, service worker, automated test script. Static HTML ID check: no duplicate IDs.
- 29 isolated service-worker/cache assertions (simulated event, CacheStorage and fetch layer): scope ownership, older own-cache removal, foreign and legacy cache retention, optional 404, no-store network, redirect rejection and private offline fallback.
- 46 assertions through the actual worker source with a real in-memory SQLite engine and a Node adapter, including additive migration from b1v77, preservation of existing practice orders and original nine tables, legacy eight/nine/ten-table imports, rollback and cascade.
- 48 additional SQLite/API assertions for BOW-001: eligible candidates and forbidden selections, actual-bowler identity, outgoing valid score persistence, active roster validation, uncheck-and-resave preservation of original/substitute scores and ScoreIds, frame details/marks, reselect, independent active slots, 11-table roundtrip and cascade.
- 10 extracted UI order/version assertions covering unchanged Practice Play Order, regular Match filtering and version registration.
- 30 additional assertions through extracted app functions and a small DOM adapter: actual slot/rotation identity, valid/invalid/zero/blank outgoing score handling, reverse scan for empty/open/spare/strike/ninth/tenth-frame/card-complete, read-only prior rows and alignment markup, 0 value, Game 1/2/3 selection, show/hide preference wiring.
- Total: 163 automated assertions passed. No production data used.
- ZIP integrity verified after packaging.

## Not executed
- Live Android browser/PWA test, live SQLite WASM/OPFS, visual layout at actual phone dimensions, keyboard touch, full interactive substitute-picker run, service-worker activation in an actual browser. Browser engine unavailable in this workspace; automated tests use SQLite adapter and simulated DOM/cache portions, not an end-to-end Android session.
- See TESTS.md for the step-by-step acceptance checklist. Prior rows grow with the number of games, so check keypad visibility on a small phone for sessions with many games.
