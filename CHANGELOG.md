# Changelog
Historical summary from available conversation; versions before b1v67 are not exhaustively reconstructed.
- b1v67: frame details baseline.
- b1v68–69: retained game selection, active frame, throw marks and thicker ovals.
- b1v70: rotation, stats, wake lock, fixed Details layout.
- b1v71: SQLite throw marks, Stats last, Matches left alignment.
- b1v72: match cascading deletion, keypad feedback, tenth-frame width.
- b1v73: named bowler rotation, Type before Date.
- b1v74: entry modes, legal scoring keys, pin marks enter 9.
- b1v75: two-second spinner, bowler navigation, stacked wood enters 8, average column, zero key removed.
- b1v76: centered larger spinner and three-second delay, keypad Prev, blind roll replication, Settings return to previous page; initial documentation and test checklist.
- b1v77: scope-isolated Bowling service worker and cache, explicit relative registration, optional artwork/icon precache, network-first no-store update, exact same-app fallback. Adds saved Practice Play Order panel and ten-table export/import; maintains b1v76 records and settings.
- b1v78: BOW-001, Match S checkbox, persistent substitute assignments/history and non-destructive score saving; BOW-002, persistent prior-game score checkbox and compact aligned read-only rows; BOW-003, correct reverse-scan Details focus on all card entry/return routes. Preserves b1v77 cache isolation and Practice Play Order. Eleven-table database export/import with older backup compatibility.

- b1v79: BOW-004/BOW-005/BOW-006. Manual two-line Pin Details keypad button replaces backspace; three numbered pin layouts, persistent view selection, reversible taps, blocked prior-down pins, Done/Cancel, legal bowling symbol calculation and SQLite PinDetails migration. Twelve-table backup support and game-number remapping for Practice. Cache scope and ownership unchanged; six optional pin assets added.

- b1v80: BOW-007. Embed the exact six original pin sprites in index.html; remove separate PNG deployment and service-worker pin image requests. Preserve all database and scoring behavior.

- b1v81: BOW-008. Bright-yellow Pin Details keypad button for the active throw only when saved pin positions exist; explicit zero records count. Refresh after corrections, ignore stale database lookups, preserve embedded artwork and all database/scoring behavior.
