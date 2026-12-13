# Bowling requirements — b1v76
Initial consolidated baseline from b1v75 source and available conversation; not a complete reconstruction of all historical requirements.
- Android-first PWA, GitHub Pages, version banner and cache version increment each release. SQLite WASM/OPFS local database; preserve data on upgrade. No cross-device sync.
- Main menu: Actions, Lanes, Bowlers, Leagues, Teams, Team Members, Matches, Stats (last). Custom Bowling dialog. Home graphic and settings gear.
- Maintain lanes, bowlers, leagues, teams, ordered team membership and match/practice sessions. Matches list starts at left; Type before Date. Confirm cascading match deletion.
- Scores: match requires eight distinct active bowlers; practice at least one. Ordered roster, game columns, blind flags, calculated average excluding blanks, numeric entry and draft recovery. Settings controls tab order. Restore last score focus on return where Android permits.
- Details: retain selected game, select active throw, horizontally reveal frame; no page scrolling except scorecard horizontally. Ten frames, tenth accommodates three rolls. Calculate cumulative scores with bonuses. Legal keypad keys only; dash means zero. Key flash; Next/Prev keypad navigate legal throws without deleting. Header Next/Prev navigate eligible bowlers in same game/frame.
- Playing mode rotates Paula Bedner, Don Bedner, Linda Lester, Rick Lester in roster order, excluding blind bowlers; pictures mode rotates after game completion. Automatic rotation waits three seconds with centered spinner and disabled scoring keys.
- Blind bowler: completing first frame on otherwise empty card copies its roll pattern into frames 2–10 once; existing later entries are protected. Tenth-frame bonus throws remain available for manual entry. All copied rolls editable under normal scoring rules.
- Throw marks: split red, wide split green, stacked wood yellow oval (8), seven/ten pin red dot left/right of 9. Toggle marks; restrict qualifiers by legal throw. Persist marks in SQLite and JSON backups.
- Stats: Orioles strike/spare/conversion totals, exact-length strike streaks, mark counts by game/all games, Rick vs Don scratch wins/ties excluding blind.
- Settings Return to previous restores originating screen and available focus. Keep screen awake while visible, subject to OS support.
- JSON export/import all nine tables, transactional replacement and legacy compatibility. No schema change in b1v76.
