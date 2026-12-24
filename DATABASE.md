# BowlingDB — b1v77

SQLite WASM, BowlingDB.sqlite3 in OPFS. Canonical creation SQL from worker below; existing databases are upgraded in place. JSON backups include ten tables. Local drafts are recovery copies, not database exports. b1v77 adds only PracticePlayOrder using CREATE TABLE IF NOT EXISTS; existing database file, OPFS VFS name, and other tables are unchanged.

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
- Import inserts the new table last, deletes it first, and validates foreign keys. Legacy backups missing PracticePlayOrder and/or ThrowMarks receive empty versions of those tables; no existing database records are cleared by upgrading, as opposed to an explicitly authorized replacement import.
