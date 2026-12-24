# BowlingDB — b1v81

SQLite WASM, BowlingDB.sqlite3 in OPFS. Canonical creation SQL from worker below; existing databases are upgraded in place. JSON backups include twelve tables. Local drafts are recovery copies, not database exports. b1v78 adds MatchSubstitutes (BOW-001) and two partial unique indexes using IF NOT EXISTS; b1v79 adds PinDetails using an additive CREATE TABLE IF NOT EXISTS. Existing database file, OPFS VFS name, and prior tables are unchanged.

```sql
CREATE TABLE IF NOT EXISTS Lanes (
    LaneId INTEGER PRIMARY KEY AUTOINCREMENT,
    Name TEXT NOT NULL CHECK(length(trim(Name)) > 0),
    Address1 TEXT,
    Address2 TEXT,
    City TEXT,
    State TEXT NOT NULL DEFAULT 'FL' CHECK(length(State)=2 AND State=upper(State) AND State NOT GLOB '*[^A-Z]*'),
    Zip TEXT CHECK(Zip IS NULL OR (length(Zip)=5 AND Zip NOT GLOB '*[^0-9]*')),
    Telephone TEXT CHECK(Telephone IS NULL OR (length(Telephone)=10 AND Telephone NOT GLOB '*[^0-9]*')),
    "Order" INTEGER NOT NULL UNIQUE CHECK(typeof("Order")='integer' AND "Order">0)
  );
  CREATE TABLE IF NOT EXISTS Bowlers (
    BowlerId INTEGER PRIMARY KEY AUTOINCREMENT,
    FirstName TEXT NOT NULL CHECK(length(trim(FirstName)) > 0),
    LastName TEXT NOT NULL CHECK(length(trim(LastName)) > 0),
    Active INTEGER NOT NULL DEFAULT 1 CHECK(Active IN (0, 1))
  );
  CREATE TABLE IF NOT EXISTS Leagues (
    LeagueId INTEGER PRIMARY KEY AUTOINCREMENT,
    LeagueName TEXT NOT NULL CHECK(length(trim(LeagueName)) > 0),
    StartDate TEXT CHECK(StartDate IS NULL OR (length(StartDate)=10 AND StartDate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
    EndDate TEXT CHECK(EndDate IS NULL OR (length(EndDate)=10 AND EndDate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
    Active INTEGER NOT NULL DEFAULT 1 CHECK(Active IN (0, 1)),
    Location INTEGER NOT NULL,
    FOREIGN KEY (Location) REFERENCES Lanes(LaneId) ON DELETE RESTRICT
  );
  CREATE TABLE IF NOT EXISTS Teams (
    TeamId INTEGER PRIMARY KEY AUTOINCREMENT,
    Name TEXT NOT NULL CHECK(length(trim(Name)) > 0),
    Active INTEGER NOT NULL DEFAULT 1 CHECK(Active IN (0, 1)),
    LeagueId INTEGER NOT NULL,
    TeamType TEXT NOT NULL DEFAULT 'M' CHECK(TeamType IN ('P', 'M')),
    "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0)),
    FOREIGN KEY (LeagueId) REFERENCES Leagues(LeagueId) ON DELETE RESTRICT
  );
  CREATE TABLE IF NOT EXISTS TeamMembers (
    TeamId INTEGER NOT NULL,
    BowlerId INTEGER NOT NULL,
    "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0)),
    PRIMARY KEY (TeamId, BowlerId),
    FOREIGN KEY (TeamId) REFERENCES Teams(TeamId) ON DELETE CASCADE,
    FOREIGN KEY (BowlerId) REFERENCES Bowlers(BowlerId) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS Matches (
    MatchId INTEGER PRIMARY KEY AUTOINCREMENT,
    Location INTEGER NOT NULL,
    LeagueId INTEGER NOT NULL,
    Date TEXT NOT NULL CHECK (
      length(Date)=10 AND Date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    ),
    OurTeamId INTEGER NOT NULL,
    OppoTeamId INTEGER NOT NULL,
    MatchType TEXT NOT NULL DEFAULT 'M' CHECK(MatchType IN ('P', 'M')),
    LanesUsed TEXT CHECK(LanesUsed IS NULL OR length(LanesUsed) <= 5),
    Temp INTEGER CHECK(Temp IS NULL OR (typeof(Temp)='integer' AND Temp > 0)),
    Humidity INTEGER CHECK(Humidity IS NULL OR (typeof(Humidity)='integer' AND Humidity > 0)),
    CONSTRAINT CK_Matches_DifferentTeams CHECK (OurTeamId <> OppoTeamId),
    FOREIGN KEY (Location) REFERENCES Lanes(LaneId) ON DELETE RESTRICT,
    FOREIGN KEY (LeagueId) REFERENCES Leagues(LeagueId) ON DELETE RESTRICT,
    FOREIGN KEY (OurTeamId) REFERENCES Teams(TeamId) ON DELETE RESTRICT,
    FOREIGN KEY (OppoTeamId) REFERENCES Teams(TeamId) ON DELETE RESTRICT
  );
  CREATE TABLE IF NOT EXISTS Scores (
    ScoreId INTEGER PRIMARY KEY AUTOINCREMENT,
    MatchId INTEGER NOT NULL,
    GameNbr INTEGER NOT NULL CHECK(GameNbr > 0),
    BowlerId INTEGER NOT NULL,
    Score INTEGER NOT NULL CHECK(Score >= 0 AND Score <= 300),
    Blind TEXT CHECK(Blind IS NULL OR Blind='B'),
    UNIQUE(MatchId, GameNbr, BowlerId),
    FOREIGN KEY (MatchId) REFERENCES Matches(MatchId) ON DELETE CASCADE,
    FOREIGN KEY (BowlerId) REFERENCES Bowlers(BowlerId) ON DELETE RESTRICT
  );
  CREATE TABLE IF NOT EXISTS ScoreFrameDetails (
    ScoreId INTEGER NOT NULL,
    FrameNumber INTEGER NOT NULL CHECK(FrameNumber BETWEEN 1 AND 10),
    Ball1 TEXT CHECK(Ball1 IS NULL OR (length(Ball1)=1 AND Ball1 GLOB '[1-9X/ -]')),
    Ball2 TEXT CHECK(Ball2 IS NULL OR (length(Ball2)=1 AND Ball2 GLOB '[1-9X/ -]')),
    Ball3 TEXT CHECK(Ball3 IS NULL OR (FrameNumber=10 AND length(Ball3)=1 AND Ball3 GLOB '[1-9X/ -]')),
    FrameScore INTEGER CHECK(FrameScore IS NULL OR (typeof(FrameScore)='integer' AND FrameScore BETWEEN 0 AND 999)),
    PRIMARY KEY (ScoreId, FrameNumber),
    FOREIGN KEY (ScoreId) REFERENCES Scores(ScoreId) ON DELETE CASCADE
  );
CREATE TABLE IF NOT EXISTS ThrowMarks (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    GameNbr INTEGER NOT NULL CHECK(GameNbr>0),
    FrameNumber INTEGER NOT NULL CHECK(FrameNumber BETWEEN 1 AND 10),
    BallNumber INTEGER NOT NULL CHECK(BallNumber BETWEEN 1 AND 2 OR (FrameNumber=10 AND BallNumber=3)),
    Mark TEXT NOT NULL CHECK(Mark IN ('split','wide-split','seven-pin','ten-pin','stacked-wood')),
    PRIMARY KEY(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber)
  );
CREATE TABLE IF NOT EXISTS PracticePlayOrder (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    PlayOrder INTEGER NOT NULL CHECK(typeof(PlayOrder)='integer' AND PlayOrder BETWEEN 1 AND 9),
    PRIMARY KEY(MatchId,BowlerId),
    UNIQUE(MatchId,PlayOrder)
  );
CREATE TABLE IF NOT EXISTS MatchSubstitutes (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    OriginalBowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    SubstituteBowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    Active INTEGER NOT NULL DEFAULT 1 CHECK(Active IN (0,1)),
    CHECK(OriginalBowlerId<>SubstituteBowlerId),
    PRIMARY KEY(MatchId,OriginalBowlerId,SubstituteBowlerId)
);
CREATE UNIQUE INDEX IF NOT EXISTS MatchSubstitutes_ActiveSlot
    ON MatchSubstitutes(MatchId,OriginalBowlerId) WHERE Active=1;
CREATE UNIQUE INDEX IF NOT EXISTS MatchSubstitutes_ActiveBowler
    ON MatchSubstitutes(MatchId,SubstituteBowlerId) WHERE Active=1;

CREATE TABLE IF NOT EXISTS PinDetails (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    GameNbr INTEGER NOT NULL CHECK(typeof(GameNbr)='integer' AND GameNbr>0),
    FrameNumber INTEGER NOT NULL CHECK(typeof(FrameNumber)='integer' AND FrameNumber BETWEEN 1 AND 10),
    BallNumber INTEGER NOT NULL CHECK(typeof(BallNumber)='integer' AND (BallNumber BETWEEN 1 AND 2 OR (FrameNumber=10 AND BallNumber=3))),
    PinsDownMask INTEGER NOT NULL CHECK(typeof(PinsDownMask)='integer' AND PinsDownMask BETWEEN 0 AND 1023),
    PRIMARY KEY(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber)
);

```

## Legacy migrations
- db.exec("ALTER TABLE Leagues ADD COLUMN EndDate TEXT CHECK(EndDate IS NULL OR (length(EndDate)=10 AND EndDate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'))");
- if (!matchColumns.includes('MatchType')) db.exec("ALTER TABLE Matches ADD COLUMN MatchType TEXT NOT NULL DEFAULT 'M' CHECK(MatchType IN ('P', 'M'))");
- if (!matchColumns.includes('LanesUsed')) db.exec("ALTER TABLE Matches ADD COLUMN LanesUsed TEXT CHECK(LanesUsed IS NULL OR length(LanesUsed) <= 5)");
- if (!matchColumns.includes('Temp')) db.exec("ALTER TABLE Matches ADD COLUMN Temp INTEGER CHECK(Temp IS NULL OR (typeof(Temp)='integer' AND Temp > 0))");
- if (!matchColumns.includes('Humidity')) db.exec("ALTER TABLE Matches ADD COLUMN Humidity INTEGER CHECK(Humidity IS NULL OR (typeof(Humidity)='integer' AND Humidity > 0))");
- if (!scoreColumns.includes('Blind')) db.exec("ALTER TABLE Scores ADD COLUMN Blind TEXT CHECK(Blind IS NULL OR Blind='B')");
- if (!teamColumns.includes('Order')) db.exec(`ALTER TABLE Teams ADD COLUMN "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0))`);
- if (!teamMemberColumns.includes('Order')) db.exec(`ALTER TABLE TeamMembers ADD COLUMN "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0))`);
- db.exec("ALTER TABLE Teams ADD COLUMN TeamType TEXT NOT NULL DEFAULT 'M' CHECK(TeamType IN ('P', 'M'))");


## PracticePlayOrder
- Stores one order per bowler and Practice session. A separate session has its own ordering; all games within that session share it.
- Worker validates that the session is Practice and the submitted rows exactly cover its distinct active roster, using consecutive positions from 1 through the number of bowlers (at most 9). Replaces only that session's order rows inside a transaction.
- Session deletion cascades to order records. Conversion to Match clears only that session's practice order. Existing sessions without an order use their current roster order.
- Import inserts PracticePlayOrder after its parent tables, deletes it before its parents, and validates foreign keys. Legacy backups missing PracticePlayOrder and/or ThrowMarks receive empty versions of those tables; no existing database records are cleared by upgrading, as opposed to an explicitly authorized replacement import.


## BOW-001 — MatchSubstitutes
- An active record maps a normal bowler slot to another active bowler who wasn't in the current regular Match roster when selected. Partial unique indexes prevent multiple active substitutes per slot or the same substitute in two slots. Inactive mappings are retained as history. No TeamMembers changes.
- Substitution change is transactional: validate current outgoing identity and candidate; upsert valid changed/outgoing scores under the actual outgoing BowlerId; deactivate former mapping; activate chosen new mapping if any. Blank score does not delete stored data. When a new score record is created, an available local throw draft is imported into ScoreFrameDetails; existing authoritative frame details aren't overwritten by score saves.
- Match score saving uses upsert by (MatchId, GameNbr, BowlerId) for the eight current participants, preserving ScoreId and details. Inactive/original/substitute historical scores and marks are not deleted. Practice saves retain existing all-zero cleanup/renumbering behavior.
- Active substitute assignments become inactive if Match is changed to Practice; explicit cascading match deletion removes all records belonging to that match, including substitutions. Normal database updates do not clear data.
- Exports now contain twelve tables. Import accepts previous eight-, nine-, ten-, eleven-table structures, creating empty tables for missing legacy additions. Import validation rejects active substitutions in Practice and checks FKs and unique constraints. Existing localStorage and OPFS keys remain unchanged.

## BOW-002 — Prior score display preference
LocalStorage key `bowling-show-prior-game-scores` (1/0). Prior frame values originate in existing ScoreFrameDetails by MatchId, GameNbr and actual BowlerId; local detail recovery copy used if no DB frame rows. Overall total falls back to existing Scores value when needed. Display-only, no new score columns or modification to prior game records.

## BOW-005 — PinDetails
- Composite identity: MatchId + actual BowlerId + GameNbr + FrameNumber + BallNumber. Date is obtained by joining Matches; it is not duplicated. Foreign keys cascade on match or bowler deletion (subject to existing restrictions on deleting bowlers with Scores).
- PinsDownMask is a required integer 0–1023. Pin n occupies bit (n-1); e.g. pins 7 and 10 = 64+512 = 576. 0 is an explicitly recorded gutter/zero throw; absent row = no pin positions recorded. 1023 = all ten pins. Second/third throws store only newly downed pins; previously knocked pins are excluded. Use the rack reset rules for tenth-frame bonus balls.
- PinDetails references match and bowler independently of ScoreId so individual throws can be saved during play before a total score is saved. PinDetails are included in every database export; legacy exports lack this table and import with it empty. Import still replaces existing records in a transaction and checks foreign keys, unique keys, and column/range constraints.
- Save validates the mask against the legal rack derived from the existing roll card and recorded prior throw, upserts on the composite key, and returns the standard score symbol. Cancel does not invoke save. A manually changed/cleared roll invalidates incompatible pin records in that frame; earlier pin-position corrections that invalidate later pin records require confirmation.
- Existing aggregate scores with no recorded exact pin positions are not retroactively inferred, except when all or none of the pins are known. On reopening an unsaved card after backup restore, known pin masks can restore blank roll symbols when the preceding rack can be determined; unresolved manually entered predecessor rolls still require entry. Existing local draft behavior remains in place until an overall score is saved.
- Practice saves preserve and normalize ScoreFrameDetails, PinDetails and ThrowMarks using the same old-to-new game numbering. Explicit all-zero placeholder deletion for the current session discards that game's associated data. No changes to other sessions' pin history; regular Match saves don't move or delete pin records. Pin view preference: localStorage key bowling-pin-view, values 0/1/2.

## b1v80 update
No database schema, storage path or behavior changes from b1v79. Only the exported app-version metadata is incremented.

## b1v81 update
No schema or database behavior changes. The Pin Details indicator queries existing listPinDetails by match, game, bowler and matches frame/ball row presence (including PinsDownMask=0). Only app-version export metadata changes.
