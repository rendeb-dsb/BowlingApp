// BowlingDB SQLite worker. Uses SQLite WASM and the OPFS SyncAccessHandle pool VFS.
import sqlite3InitModule from 'https://cdn.jsdelivr.net/npm/@sqlite.org/sqlite-wasm@3.53.4-build1/dist/index.mjs';
let db = null;
let poolUtil = null;
let initializationPromise = null;
let sqliteVersion = null;
function rows(sql, bind = []) {
  const out = [];
  db.exec({ sql, bind, rowMode: 'object', callback: row => out.push(row) });
  return out;
}
function matchRosterIds(matchId) {
  return rows(`SELECT DISTINCT TM.BowlerId FROM TeamMembers TM JOIN Bowlers B ON B.BowlerId=TM.BowlerId
    WHERE TM.TeamId IN (SELECT OurTeamId FROM Matches WHERE MatchId=? UNION SELECT OppoTeamId FROM Matches WHERE MatchId=?) AND B.Active=1`,[matchId,matchId]).map(r=>Number(r.BowlerId));
}
function activeMatchSubstitutes(matchId, roster=matchRosterIds(matchId)) {
  const base=new Set(roster);
  return rows(`SELECT S.OriginalBowlerId,S.SubstituteBowlerId,B.FirstName,B.LastName,trim(B.FirstName || ' ' || B.LastName) AS FullName
    FROM MatchSubstitutes S JOIN Bowlers B ON B.BowlerId=S.SubstituteBowlerId
    JOIN Matches M ON M.MatchId=S.MatchId WHERE S.MatchId=? AND S.Active=1 AND M.MatchType='M'`,[matchId])
    .filter(x=>base.has(Number(x.OriginalBowlerId))&&!base.has(Number(x.SubstituteBowlerId)));
}
function upsertMatchScore(matchId, s) {
  db.exec({sql:`INSERT INTO Scores(MatchId,GameNbr,BowlerId,Score,Blind) VALUES(?,?,?,?,?)
    ON CONFLICT(MatchId,GameNbr,BowlerId) DO UPDATE SET Score=excluded.Score,Blind=excluded.Blind`,
    bind:[matchId,Number(s.GameNbr),Number(s.BowlerId),Number(s.Score),s.Blind==='B'?'B':null]});
}
function writeFrameRows(scoreId,d) {
  const cleanRoll = value => /^[1-9X/\-]$/i.test(String(value || '')) ? String(value).toUpperCase() : null;
  const cleanScore = value => value === '' || value == null ? null : (/^\d{1,3}$/.test(String(value)) ? Number(value) : null);
  for(let frame=1;frame<=10;frame++){
    const rolls=d.rolls?.[frame]||[];
    const score=cleanScore(d.scores?.[frame]);
    db.exec({sql:`INSERT INTO ScoreFrameDetails(ScoreId,FrameNumber,Ball1,Ball2,Ball3,FrameScore)
      VALUES(?,?,?,?,?,?) ON CONFLICT(ScoreId,FrameNumber) DO UPDATE SET Ball1=excluded.Ball1,Ball2=excluded.Ball2,Ball3=excluded.Ball3,FrameScore=excluded.FrameScore`,
      bind:[scoreId,frame,cleanRoll(rolls[0]),cleanRoll(rolls[1]),frame===10?cleanRoll(rolls[2]):null,score]});
  }
}
function upsertMatchScoreWithDraft(matchId,s) {
  const existing=rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND GameNbr=? AND BowlerId=?',[matchId,s.GameNbr,s.BowlerId])[0];
  upsertMatchScore(matchId,s);
  // Local frame drafts for *new* records become exportable without replacing
  // existing authoritative frame details or changing the manual score.
  if (!existing && s.Details && typeof s.Details==='object' && s.Details.rolls) {
    const id=rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND GameNbr=? AND BowlerId=?',[matchId,s.GameNbr,s.BowlerId])[0].ScoreId;
    writeFrameRows(id,s.Details);
  }
}
// Pin records describe the NEW pins knocked down on a single delivery.
const FULL_PIN_RACK=1023;
function countPins(mask) {let n=0;for(let i=0;i<10;i++)if(mask&(1<<i))n++;return n;}
function pinIdent(p) {
  const ids=[p.MatchId,p.BowlerId,p.GameNbr,p.FrameNumber].map(Number);
  if(ids.some(n=>!Number.isSafeInteger(n)||n<1)||ids[3]>10)throw new Error('Invalid pin detail identity.');
  return ids;
}
function rollKeys(frame,ball,rolls) {
  const fresh=['X','-','1','2','3','4','5','6','7','8','9'];
  const remaining=a=>/^[1-9-]$/.test(a||'')?['-','/',...Array.from({length:9-(a==='-'?0:Number(a))},(_,i)=>String(i+1))]:[];
  if(ball===1)return fresh;
  if(ball===2)return frame===10&&rolls[0]==='X'?fresh:remaining(rolls[0]);
  if(ball!==3||frame!==10)return [];
  if(rolls[1]==='/'||(rolls[0]==='X'&&rolls[1]==='X'))return fresh;
  return rolls[0]==='X'?remaining(rolls[1]):[];
}
function pinRack(frame,ball,rolls,masks) {
  if(!rollKeys(frame,ball,rolls).length)throw new Error('This throw is not available under bowling scoring rules.');
  // A new rack for the first ball and earned tenth-frame bonus racks.
  if(ball===1||(frame===10&&(ball===2&&rolls[0]==='X'||ball===3&&(rolls[1]==='/'||rolls[0]==='X'&&rolls[1]==='X'))))return {available:FULL_PIN_RACK,fresh:true};
  const previous=rolls[ball-2];
  const prevMask=previous==='-'?0:masks.get(ball-1);
  if(prevMask===undefined||countPins(prevMask)!==(previous==='-'?0:Number(previous)))throw new Error('The previous throw has a pin count but no recorded pin positions. Select that throw and use Pin Details first.');
  return {available:FULL_PIN_RACK^prevMask,fresh:false};
}
function pinSymbol(mask,rack) {
  if(!Number.isInteger(mask)||mask<0||mask>FULL_PIN_RACK||(mask&~rack.available)!==0)throw new Error('Only standing pins may be knocked down on this throw.');
  if(mask===0)return '-';
  if(mask===rack.available)return rack.fresh?'X':'/';
  return String(countPins(mask));
}
function automaticPinMark(mask) {
  const standing=1023^mask;
  if(standing===64)return 'seven-pin';
  if(standing===512)return 'ten-pin';
  if([17,130,260].includes(standing))return 'stacked-wood';
  if([576,608,584,616].includes(standing))return 'wide-split';
  return null;
}
function pinExistingMark(ids,ball) {
  return rows('SELECT Mark FROM ThrowMarks WHERE MatchId=? AND BowlerId=? AND GameNbr=? AND FrameNumber=? AND BallNumber=?',[...ids,ball])[0]?.Mark||null;
}
function writePinMark(ids,ball,mark) {
  if(mark)db.exec({sql:'INSERT OR REPLACE INTO ThrowMarks VALUES (?,?,?,?,?,?)',bind:[...ids,ball,mark]});
  else db.exec({sql:'DELETE FROM ThrowMarks WHERE MatchId=? AND BowlerId=? AND GameNbr=? AND FrameNumber=? AND BallNumber=?',bind:[...ids,ball]});
}
function resolvePinMark(ids,ball,mask,manualSplit,changedPins) {
  const old=pinExistingMark(ids,ball);
  const auto=ball===1&&mask!=null?automaticPinMark(mask):null;
  if(auto)return auto;
  // A corrected first-ball mask supersedes obsolete automatic marks. Keep a
  // manually selected basic split unless explicitly switched off.
  if(manualSplit===true)return 'split';
  if(manualSplit===false&&old==='split')return null;
  if(changedPins&&ball===1&&old!=='split')return null;
  return old;
}
function frameMasks(ids) {
  return new Map(rows('SELECT BallNumber,PinsDownMask FROM PinDetails WHERE MatchId=? AND BowlerId=? AND GameNbr=? AND FrameNumber=?',ids).map(r=>[r.BallNumber,r.PinsDownMask]));
}
function pinEntryContext(p) {
  const ids=pinIdent(p),ball=Number(p.BallNumber),rolls=Array.isArray(p.Rolls)?p.Rolls:[],masks=frameMasks(ids);
  const rack=pinRack(ids[3],ball,rolls,masks);
  const existing=masks.get(ball);
  return {AvailableMask:rack.available,FreshRack:rack.fresh,ExistingMask:existing!==undefined&&(existing&~rack.available)===0?existing:null};
}
function invalidPinRecords(frame,rolls,masks) {
  const invalid=[];
  for(const ball of [...masks.keys()].sort((a,b)=>a-b)){
    try {
      if(pinSymbol(masks.get(ball),pinRack(frame,ball,rolls,masks))!==rolls[ball-1])throw new Error('changed roll');
    } catch(_) {invalid.push(ball);masks.delete(ball);}
  }
  return invalid;
}
function deletePinRecords(ids,balls) {
  for(const b of balls)db.exec({sql:'DELETE FROM PinDetails WHERE MatchId=? AND BowlerId=? AND GameNbr=? AND FrameNumber=? AND BallNumber=?',bind:[...ids,b]});
}
async function initializeOnce() {
  // Reuse the already-open database in this worker. OPFS SyncAccessHandles
  // cannot be opened twice for the same file by the same active context.
  if (db) return { version: sqliteVersion };
  const sqlite3 = await sqlite3InitModule();
  poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'bowling-opfs-sahpool' });
  db = new poolUtil.OpfsSAHPoolDb('/BowlingDB.sqlite3');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`CREATE TABLE IF NOT EXISTS Lanes (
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
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS ThrowMarks (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    GameNbr INTEGER NOT NULL CHECK(GameNbr>0),
    FrameNumber INTEGER NOT NULL CHECK(FrameNumber BETWEEN 1 AND 10),
    BallNumber INTEGER NOT NULL CHECK(BallNumber BETWEEN 1 AND 2 OR (FrameNumber=10 AND BallNumber=3)),
    Mark TEXT NOT NULL CHECK(Mark IN ('split','wide-split','seven-pin','ten-pin','stacked-wood')),
    PRIMARY KEY(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS PracticePlayOrder (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    PlayOrder INTEGER NOT NULL CHECK(typeof(PlayOrder)='integer' AND PlayOrder BETWEEN 1 AND 9),
    PRIMARY KEY(MatchId,BowlerId),
    UNIQUE(MatchId,PlayOrder)
  )`);
  // BOW-001: retain history of substitutions; Active selects the current line-up.
  db.exec(`CREATE TABLE IF NOT EXISTS MatchSubstitutes (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    OriginalBowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    SubstituteBowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    Active INTEGER NOT NULL DEFAULT 1 CHECK(Active IN (0,1)),
    CHECK(OriginalBowlerId<>SubstituteBowlerId),
    PRIMARY KEY(MatchId,OriginalBowlerId,SubstituteBowlerId)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS MatchSubstitutes_ActiveSlot ON MatchSubstitutes(MatchId,OriginalBowlerId) WHERE Active=1;
  CREATE UNIQUE INDEX IF NOT EXISTS MatchSubstitutes_ActiveBowler ON MatchSubstitutes(MatchId,SubstituteBowlerId) WHERE Active=1;`);
  // BOW-005: optional pin-position details, independent of overall ScoreId.
  db.exec(`CREATE TABLE IF NOT EXISTS PinDetails (
    MatchId INTEGER NOT NULL REFERENCES Matches(MatchId) ON DELETE CASCADE,
    BowlerId INTEGER NOT NULL REFERENCES Bowlers(BowlerId) ON DELETE CASCADE,
    GameNbr INTEGER NOT NULL CHECK(typeof(GameNbr)='integer' AND GameNbr>0),
    FrameNumber INTEGER NOT NULL CHECK(typeof(FrameNumber)='integer' AND FrameNumber BETWEEN 1 AND 10),
    BallNumber INTEGER NOT NULL CHECK(typeof(BallNumber)='integer' AND (BallNumber BETWEEN 1 AND 2 OR (FrameNumber=10 AND BallNumber=3))),
    PinsDownMask INTEGER NOT NULL CHECK(typeof(PinsDownMask)='integer' AND PinsDownMask BETWEEN 0 AND 1023),
    PRIMARY KEY(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber)
  )`);
  // Upgrade existing b1v20 databases without removing saved league records.
  const leagueColumns = rows('PRAGMA table_info(Leagues)').map(column => column.name);
  if (!leagueColumns.includes('EndDate')) {
    db.exec("ALTER TABLE Leagues ADD COLUMN EndDate TEXT CHECK(EndDate IS NULL OR (length(EndDate)=10 AND EndDate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'))");
  }
  const matchColumns = rows('PRAGMA table_info(Matches)').map(column => column.name);
  if (!matchColumns.includes('MatchType')) db.exec("ALTER TABLE Matches ADD COLUMN MatchType TEXT NOT NULL DEFAULT 'M' CHECK(MatchType IN ('P', 'M'))");
  if (!matchColumns.includes('LanesUsed')) db.exec("ALTER TABLE Matches ADD COLUMN LanesUsed TEXT CHECK(LanesUsed IS NULL OR length(LanesUsed) <= 5)");
  if (!matchColumns.includes('Temp')) db.exec("ALTER TABLE Matches ADD COLUMN Temp INTEGER CHECK(Temp IS NULL OR (typeof(Temp)='integer' AND Temp > 0))");
  if (!matchColumns.includes('Humidity')) db.exec("ALTER TABLE Matches ADD COLUMN Humidity INTEGER CHECK(Humidity IS NULL OR (typeof(Humidity)='integer' AND Humidity > 0))");
  const scoreColumns = rows('PRAGMA table_info(Scores)').map(column => column.name);
  if (!scoreColumns.includes('Blind')) db.exec("ALTER TABLE Scores ADD COLUMN Blind TEXT CHECK(Blind IS NULL OR Blind='B')");
  const teamColumns = rows('PRAGMA table_info(Teams)').map(column => column.name);
  if (!teamColumns.includes('Order')) db.exec(`ALTER TABLE Teams ADD COLUMN "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0))`);
  const teamMemberColumns = rows('PRAGMA table_info(TeamMembers)').map(column => column.name);
  if (!teamMemberColumns.includes('Order')) db.exec(`ALTER TABLE TeamMembers ADD COLUMN "Order" INTEGER CHECK("Order" IS NULL OR (typeof("Order")='integer' AND "Order">0))`);
  if (!teamColumns.includes('TeamType')) {
    db.exec("ALTER TABLE Teams ADD COLUMN TeamType TEXT NOT NULL DEFAULT 'M' CHECK(TeamType IN ('P', 'M'))");
    db.exec("UPDATE Teams SET TeamType='M'");
  }
  sqliteVersion = sqlite3.version.libVersion;
  return { version: sqliteVersion };
}
async function initialize() {
  if (db) return { version: sqliteVersion };
  if (initializationPromise) return initializationPromise;
  initializationPromise = (async () => {
    let lastError;
    // OPFS may briefly report an access-handle conflict while another page or
    // worker is finishing startup/shutdown. Clean up and retry transient cases.
    for (let attempt = 0; attempt < 7; attempt++) {
      try {
        return await initializeOnce();
      } catch (error) {
        lastError = error;
        try { if (db && typeof db.close === 'function') db.close(); } catch (_) {}
        db = null;
        try { if (poolUtil && typeof poolUtil.close === 'function') await poolUtil.close(); } catch (_) {}
        poolUtil = null;
        sqliteVersion = null;
        const transientHandleConflict = /Access Handles cannot be created|another open Access Handle|Writable stream associated with the same file|createSyncAccessHandle/i.test(String(error && error.message));
        if (!transientHandleConflict || attempt === 6) throw error;
        // OPFS can retain a temporary handle while a previous page/worker is
        // shutting down. Give the browser time to release it before reopening.
        await new Promise(resolve => setTimeout(resolve, Math.min(500 * (attempt + 1), 3000)));
      }
    }
    throw lastError;
  })().finally(() => { initializationPromise = null; });
  return initializationPromise;
}
self.onmessage = async event => {
  const { id, type, data: requestPayload } = event.data || {};
  try {
    if (type === 'init') {
      const info = await initialize();
      self.postMessage({ id, ok: true, data: info });
    } else if (!db) {
      throw new Error('The BowlingDB database is not initialized.');
    } else if (type === 'exportDatabase') {
      const tableNames = ['Lanes','Bowlers','Leagues','Teams','TeamMembers','Matches','Scores','ScoreFrameDetails','ThrowMarks','PracticePlayOrder','MatchSubstitutes','PinDetails'];
      const tables = tableNames.map(name => {
        const columns = rows(`PRAGMA table_info(\"${name}\")`).map(column => column.name);
        return { name, columns, rows: rows(`SELECT * FROM \"${name}\"`) };
      });
      self.postMessage({ id, ok: true, data: { format: 'BowlingDB-JSON', formatVersion: 1, appVersion: 'b1v86', exportedAt: new Date().toISOString(), tables } });
    } else if (type === 'importDatabase') {
      const backup = requestPayload;
      const expectedNames = ['Lanes','Bowlers','Leagues','Teams','TeamMembers','Matches','Scores','ScoreFrameDetails','ThrowMarks','PracticePlayOrder','MatchSubstitutes','PinDetails'];
      if (!backup || backup.format !== 'BowlingDB-JSON' || !Array.isArray(backup.tables)) throw new Error('The file is not a recognized BowlingDB export.');
      const supplied = new Map(backup.tables.map(table => [table && table.name, table]));
      if (supplied.size !== backup.tables.length) throw new Error('The backup contains duplicate table names.');
      // Older supported versions omitted one or more of these tables.
      for (const name of ['ThrowMarks','PracticePlayOrder','MatchSubstitutes','PinDetails']) {
        if (!supplied.has(name)) supplied.set(name,{name,columns:rows(`PRAGMA table_info(${name})`).map(c=>c.name),rows:[]});
      }
      if (supplied.size !== expectedNames.length || expectedNames.some(name => !supplied.has(name))) throw new Error('The backup must contain all required BowlingDB tables. No data was changed.');
      for (const name of expectedNames) {
        const table = supplied.get(name);
        if (!Array.isArray(table.columns) || !Array.isArray(table.rows)) throw new Error(`The ${name} table data is incomplete.`);
        const currentColumns = rows(`PRAGMA table_info(\"${name}\")`).map(column => column.name);
        if (currentColumns.length !== table.columns.length || currentColumns.some((column, index) => column !== table.columns[index])) throw new Error(`The ${name} table structure does not match this app build. No data was changed.`);
        for (const record of table.rows) {
          if (!record || typeof record !== 'object' || Array.isArray(record) || Object.keys(record).length !== currentColumns.length || currentColumns.some(column => !Object.prototype.hasOwnProperty.call(record, column))) throw new Error(`A record in ${name} has missing or unexpected fields.`);
        }
      }
      const deleteOrder = ['PinDetails','MatchSubstitutes','PracticePlayOrder','ThrowMarks','ScoreFrameDetails','Scores','Matches','TeamMembers','Teams','Leagues','Bowlers','Lanes'];
      const insertOrder = ['Lanes','Bowlers','Leagues','Teams','TeamMembers','Matches','Scores','ScoreFrameDetails','ThrowMarks','PracticePlayOrder','MatchSubstitutes','PinDetails'];
      let recordCount = 0;
      db.exec('PRAGMA foreign_keys = OFF');
      try {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const name of deleteOrder) db.exec(`DELETE FROM \"${name}\"`);
          try { db.exec('DELETE FROM sqlite_sequence'); } catch (_) {}
          for (const name of insertOrder) {
            const table = supplied.get(name);
            const columns = table.columns;
            if (table.rows.length) {
              const sql = `INSERT INTO \"${name}\" (${columns.map(column => `\"${column}\"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`;
              for (const record of table.rows) {
                db.exec({ sql, bind: columns.map(column => record[column] === undefined ? null : record[column]) });
                recordCount++;
              }
            }
          }
          if (rows("SELECT P.MatchId FROM PracticePlayOrder P JOIN Matches M ON M.MatchId=P.MatchId WHERE M.MatchType<>'P'").length) throw new Error('Practice play order may only reference Practice sessions.');
          if (rows("SELECT S.MatchId FROM MatchSubstitutes S JOIN Matches M ON M.MatchId=S.MatchId WHERE S.Active=1 AND M.MatchType<>'M'").length) throw new Error('Active substitutions may only reference regular Matches.');
          const violations = rows('PRAGMA foreign_key_check');
          if (violations.length) throw new Error(`The backup contains ${violations.length} invalid foreign-key relationship(s).`);
          db.exec('COMMIT');
        } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
      } finally {
        db.exec('PRAGMA foreign_keys = ON');
      }
      self.postMessage({ id, ok: true, data: { tables: expectedNames.length, records: recordCount } });
    } else if (type === 'list') {
      const laneRows = rows('SELECT LaneId, Name, Telephone, Address1, City, State, Zip, "Order" FROM Lanes ORDER BY "Order", LaneId');
      self.postMessage({ id, ok: true, data: laneRows });
    } else if (type === 'get') {
      const laneRecord = rows('SELECT LaneId, Name, Address1, Address2, City, State, Zip, Telephone, "Order" FROM Lanes WHERE LaneId = ?', [requestPayload.LaneId])[0] || null;
      self.postMessage({ id, ok: true, data: laneRecord });
    } else if (type === 'update') {
      db.exec({
        sql: 'UPDATE Lanes SET Name=?, Address1=?, Address2=?, City=?, State=?, Zip=?, Telephone=?, "Order"=? WHERE LaneId=?',
        bind: [requestPayload.Name, requestPayload.Address1 || null, requestPayload.Address2 || null, requestPayload.City || null, requestPayload.State, requestPayload.Zip || null, requestPayload.Telephone || null, requestPayload.Order, requestPayload.LaneId]
      });
      self.postMessage({ id, ok: true, data: { LaneId: requestPayload.LaneId, changes: db.changes() } });
    } else if (type === 'insert') {
      db.exec({
        sql: 'INSERT INTO Lanes (Name, Address1, Address2, City, State, Zip, Telephone, "Order") VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        bind: [requestPayload.Name, requestPayload.Address1 || null, requestPayload.Address2 || null, requestPayload.City || null, requestPayload.State, requestPayload.Zip || null, requestPayload.Telephone || null, requestPayload.Order]
      });
      const laneId = db.selectValue('SELECT last_insert_rowid()');
      self.postMessage({ id, ok: true, data: { LaneId: laneId } });
    } else if (type === 'delete') {
      db.exec({ sql: 'DELETE FROM Lanes WHERE LaneId = ?', bind: [requestPayload.LaneId] });
      self.postMessage({ id, ok: true, data: { LaneId: requestPayload.LaneId, changes: db.changes() } });
    } else if (type === 'listBowlers') {
      const bowlerRows = rows('SELECT BowlerId, FirstName, LastName, Active FROM Bowlers ORDER BY LastName COLLATE NOCASE, FirstName COLLATE NOCASE, BowlerId');
      self.postMessage({ id, ok: true, data: bowlerRows });
    } else if (type === 'getBowler') {
      const bowlerRecord = rows('SELECT BowlerId, FirstName, LastName, Active FROM Bowlers WHERE BowlerId = ?', [requestPayload.BowlerId])[0] || null;
      self.postMessage({ id, ok: true, data: bowlerRecord });
    } else if (type === 'insertBowler') {
      db.exec({ sql: 'INSERT INTO Bowlers (FirstName, LastName, Active) VALUES (?, ?, ?)', bind: [requestPayload.FirstName, requestPayload.LastName, requestPayload.Active] });
      const bowlerId = db.selectValue('SELECT last_insert_rowid()');
      self.postMessage({ id, ok: true, data: { BowlerId: bowlerId } });
    } else if (type === 'updateBowler') {
      db.exec({ sql: 'UPDATE Bowlers SET FirstName=?, LastName=?, Active=? WHERE BowlerId=?', bind: [requestPayload.FirstName, requestPayload.LastName, requestPayload.Active, requestPayload.BowlerId] });
      self.postMessage({ id, ok: true, data: { BowlerId: requestPayload.BowlerId, changes: db.changes() } });
    } else if (type === 'deleteBowler') {
      db.exec({ sql: 'DELETE FROM Bowlers WHERE BowlerId = ?', bind: [requestPayload.BowlerId] });
      self.postMessage({ id, ok: true, data: { BowlerId: requestPayload.BowlerId, changes: db.changes() } });
    } else if (type === 'listLocations') {
      const locationRows = rows('SELECT LaneId, Name FROM Lanes ORDER BY Name COLLATE NOCASE, LaneId');
      self.postMessage({ id, ok: true, data: locationRows });
    } else if (type === 'listLeagues') {
      const leagueRows = rows('SELECT Leagues.LeagueId, Leagues.LeagueName, Leagues.StartDate, Leagues.EndDate, Leagues.Active, Leagues.Location, Lanes.Name AS LocationName FROM Leagues JOIN Lanes ON Lanes.LaneId = Leagues.Location ORDER BY Leagues.LeagueName COLLATE NOCASE, Leagues.LeagueId');
      self.postMessage({ id, ok: true, data: leagueRows });
    } else if (type === 'getLeague') {
      const leagueRecord = rows('SELECT LeagueId, LeagueName, StartDate, EndDate, Active, Location FROM Leagues WHERE LeagueId = ?', [requestPayload.LeagueId])[0] || null;
      self.postMessage({ id, ok: true, data: leagueRecord });
    } else if (type === 'insertLeague') {
      db.exec({ sql: 'INSERT INTO Leagues (LeagueName, StartDate, EndDate, Active, Location) VALUES (?, ?, ?, ?, ?)', bind: [requestPayload.LeagueName, requestPayload.StartDate, requestPayload.EndDate, requestPayload.Active, requestPayload.Location] });
      const leagueId = db.selectValue('SELECT last_insert_rowid()');
      self.postMessage({ id, ok: true, data: { LeagueId: leagueId } });
    } else if (type === 'updateLeague') {
      db.exec({ sql: 'UPDATE Leagues SET LeagueName=?, StartDate=?, EndDate=?, Active=?, Location=? WHERE LeagueId=?', bind: [requestPayload.LeagueName, requestPayload.StartDate, requestPayload.EndDate, requestPayload.Active, requestPayload.Location, requestPayload.LeagueId] });
      self.postMessage({ id, ok: true, data: { LeagueId: requestPayload.LeagueId, changes: db.changes() } });
    } else if (type === 'deleteLeague') {
      db.exec({ sql: 'DELETE FROM Leagues WHERE LeagueId = ?', bind: [requestPayload.LeagueId] });
      self.postMessage({ id, ok: true, data: { LeagueId: requestPayload.LeagueId, changes: db.changes() } });
    } else if (type === 'listTeamLeagues') {
      self.postMessage({ id, ok: true, data: rows('SELECT LeagueId, LeagueName FROM Leagues ORDER BY LeagueName COLLATE NOCASE, LeagueId') });
    } else if (type === 'listTeams') {
      self.postMessage({ id, ok: true, data: rows("SELECT Teams.TeamId, Teams.Name, Teams.Active, Teams.LeagueId, Teams.TeamType, Teams.\"Order\", Leagues.LeagueName FROM Teams JOIN Leagues ON Leagues.LeagueId = Teams.LeagueId WHERE Teams.Name <> '__SYSTEM_NO_OPPONENT__' ORDER BY Teams.TeamType DESC, Teams.Name COLLATE NOCASE, Teams.TeamId") });
    } else if (type === 'getTeam') {
      self.postMessage({ id, ok: true, data: rows('SELECT TeamId, Name, Active, LeagueId, TeamType, "Order" FROM Teams WHERE TeamId = ?', [requestPayload.TeamId])[0] || null });
    } else if (type === 'insertTeam') {
      db.exec({ sql: 'INSERT INTO Teams (Name, Active, LeagueId, TeamType, "Order") VALUES (?, ?, ?, ?, ?)', bind: [requestPayload.Name, requestPayload.Active, requestPayload.LeagueId, requestPayload.TeamType, requestPayload.Order ?? null] });
      self.postMessage({ id, ok: true, data: { TeamId: db.selectValue('SELECT last_insert_rowid()') } });
    } else if (type === 'updateTeam') {
      db.exec({ sql: 'UPDATE Teams SET Name=?, Active=?, LeagueId=?, TeamType=?, "Order"=? WHERE TeamId=?', bind: [requestPayload.Name, requestPayload.Active, requestPayload.LeagueId, requestPayload.TeamType, requestPayload.Order ?? null, requestPayload.TeamId] });
      self.postMessage({ id, ok: true, data: { TeamId: requestPayload.TeamId, changes: db.changes() } });
    } else if (type === 'deleteTeam') {
      db.exec({ sql: 'DELETE FROM Teams WHERE TeamId = ?', bind: [requestPayload.TeamId] });
      self.postMessage({ id, ok: true, data: { TeamId: requestPayload.TeamId, changes: db.changes() } });
    } else if (type === 'listActiveTeams') {
      self.postMessage({ id, ok: true, data: rows("SELECT Teams.TeamId, Teams.Name, Teams.TeamType, Leagues.LeagueName FROM Teams JOIN Leagues ON Leagues.LeagueId=Teams.LeagueId WHERE Teams.Active=1 AND Teams.Name <> '__SYSTEM_NO_OPPONENT__' ORDER BY Teams.TeamType DESC, Teams.Name COLLATE NOCASE, Teams.TeamId") });
    } else if (type === 'listActiveBowlers') {
      self.postMessage({ id, ok: true, data: rows('SELECT BowlerId, FirstName, LastName FROM Bowlers WHERE Active=1 ORDER BY LastName COLLATE NOCASE, FirstName COLLATE NOCASE, BowlerId') });
    } else if (type === 'listAvailableBowlersForTeam') {
      // All active bowlers are selectable. Duplicate assignments across teams
      // are permitted; the UI warns so the user can confirm the intentional choice.
      const availableBowlers = rows(
        'SELECT BowlerId, FirstName, LastName FROM Bowlers WHERE Active=1 ORDER BY LastName COLLATE NOCASE, FirstName COLLATE NOCASE, BowlerId'
      );
      self.postMessage({ id, ok: true, data: availableBowlers });
    } else if (type === 'getOtherTeamAssignments') {
      const teamId = Number(requestPayload.TeamId);
      const bowlerId = Number(requestPayload.BowlerId);
      const teamType = requestPayload.TeamType === 'P' ? 'P' : 'M';
      const assignments = rows(
        `SELECT Teams.TeamId, Teams.Name, Teams.TeamType
         FROM TeamMembers JOIN Teams ON Teams.TeamId=TeamMembers.TeamId
         WHERE TeamMembers.BowlerId=? AND Teams.TeamType=? AND Teams.TeamId<>?
         ORDER BY Teams.Name COLLATE NOCASE, Teams.TeamId`,
        [bowlerId, teamType, teamId]
      );
      self.postMessage({ id, ok: true, data: assignments });
    } else if (type === 'listMatches') {
      self.postMessage({ id, ok: true, data: rows(`SELECT Matches.MatchId, Matches.Date, Matches.Location, Matches.LeagueId, Matches.MatchType,
        Matches.LanesUsed, Matches.Temp, Matches.Humidity, Matches.OurTeamId, Matches.OppoTeamId, Lanes.Name AS LocationName, Leagues.LeagueName,
        OurTeam.Name AS OurTeamName, CASE WHEN OppoTeam.Name='__SYSTEM_NO_OPPONENT__' THEN 'No opponent' ELSE OppoTeam.Name END AS OppoTeamName
        FROM Matches
        JOIN Lanes ON Lanes.LaneId=Matches.Location
        JOIN Leagues ON Leagues.LeagueId=Matches.LeagueId
        JOIN Teams AS OurTeam ON OurTeam.TeamId=Matches.OurTeamId
        JOIN Teams AS OppoTeam ON OppoTeam.TeamId=Matches.OppoTeamId
        ORDER BY Matches.Date DESC, Matches.MatchId DESC`) });
    } else if (type === 'getNoOpponentTeamId') {
      const leagueId = Number(requestPayload.LeagueId);
      if (!leagueId) throw new Error('A league is required for No opponent.');
      let systemTeam = rows("SELECT TeamId FROM Teams WHERE LeagueId=? AND Name='__SYSTEM_NO_OPPONENT__' AND TeamType='P' LIMIT 1", [leagueId])[0];
      if (!systemTeam) {
        db.exec({ sql: "INSERT INTO Teams (Name, Active, LeagueId, TeamType, \"Order\") VALUES ('__SYSTEM_NO_OPPONENT__', 1, ?, 'P', NULL)", bind: [leagueId] });
        systemTeam = { TeamId: db.selectValue('SELECT last_insert_rowid()') };
      }
      self.postMessage({ id, ok: true, data: { TeamId: Number(systemTeam.TeamId) } });
    } else if (type === 'insertMatch') {
      db.exec({ sql: 'INSERT INTO Matches (Location, LeagueId, Date, OurTeamId, OppoTeamId, MatchType, LanesUsed, Temp, Humidity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        bind: [requestPayload.Location, requestPayload.LeagueId, requestPayload.Date, requestPayload.OurTeamId, requestPayload.OppoTeamId, requestPayload.MatchType, requestPayload.LanesUsed || null, requestPayload.Temp ?? null, requestPayload.Humidity ?? null] });
      self.postMessage({ id, ok: true, data: { MatchId: db.selectValue('SELECT last_insert_rowid()') } });
    } else if (type === 'deleteMatch') {
      const matchId = Number(requestPayload.MatchId);
      if (!Number.isInteger(matchId) || matchId < 1) throw new Error('Invalid match ID.');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!rows('SELECT MatchId FROM Matches WHERE MatchId=?', [matchId]).length) throw new Error('Match not found.');
        db.exec({sql:'DELETE FROM ThrowMarks WHERE MatchId=?', bind:[matchId]});
        db.exec({sql:'DELETE FROM ScoreFrameDetails WHERE ScoreId IN (SELECT ScoreId FROM Scores WHERE MatchId=?)', bind:[matchId]});
        db.exec({sql:'DELETE FROM Scores WHERE MatchId=?', bind:[matchId]});
        db.exec({sql:'DELETE FROM Matches WHERE MatchId=?', bind:[matchId]});
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
      self.postMessage({id, ok:true, data:{MatchId:matchId}});
    } else if (type === 'getMatchForChange') {
      self.postMessage({ id, ok: true, data: rows('SELECT MatchId, Location, LeagueId, Date, OurTeamId, OppoTeamId, MatchType, LanesUsed, Temp, Humidity FROM Matches WHERE MatchId=?', [requestPayload.MatchId])[0] || null });
    } else if (type === 'updateMatch') {
      db.exec('BEGIN IMMEDIATE');
      let changes;
      try {
        db.exec({ sql: 'UPDATE Matches SET Location=?, LeagueId=?, Date=?, OurTeamId=?, OppoTeamId=?, MatchType=?, LanesUsed=?, Temp=?, Humidity=? WHERE MatchId=?',
          bind: [requestPayload.Location, requestPayload.LeagueId, requestPayload.Date, requestPayload.OurTeamId, requestPayload.OppoTeamId, requestPayload.MatchType, requestPayload.LanesUsed || null, requestPayload.Temp ?? null, requestPayload.Humidity ?? null, requestPayload.MatchId] });
        changes=db.changes();
        if (requestPayload.MatchType==='M') db.exec({sql:'DELETE FROM PracticePlayOrder WHERE MatchId=?',bind:[requestPayload.MatchId]});
        else db.exec({sql:'UPDATE MatchSubstitutes SET Active=0 WHERE MatchId=?',bind:[requestPayload.MatchId]});
        db.exec('COMMIT');
      } catch(error) {try {db.exec('ROLLBACK');} catch (_) {} throw error;}
      self.postMessage({ id, ok: true, data: { MatchId: requestPayload.MatchId, changes } });
    } else if (type === 'getMatchForScores') {
      self.postMessage({ id, ok: true, data: rows('SELECT MatchId, Date, OurTeamId, OppoTeamId, MatchType FROM Matches WHERE MatchId=?', [requestPayload.MatchId])[0] || null });
    } else if (type === 'listMatchBowlers') {
      self.postMessage({ id, ok: true, data: rows(`SELECT Bowlers.BowlerId, Bowlers.FirstName, Bowlers.LastName, trim(Bowlers.FirstName || ' ' || Bowlers.LastName) AS FullName, TeamMembers.TeamId
        FROM TeamMembers JOIN Bowlers ON Bowlers.BowlerId=TeamMembers.BowlerId
        WHERE TeamMembers.TeamId IN (?, ?) AND Bowlers.Active=1
        ORDER BY CASE WHEN TeamMembers.TeamId=? THEN 0 ELSE 1 END, TeamMembers."Order" IS NULL, TeamMembers."Order", Bowlers.LastName COLLATE NOCASE, Bowlers.FirstName COLLATE NOCASE, Bowlers.BowlerId`, [requestPayload.OurTeamId, requestPayload.OppoTeamId, requestPayload.OurTeamId]) });
    } else if (type === 'getMatchSubstitutes') {
      self.postMessage({id,ok:true,data:activeMatchSubstitutes(Number(requestPayload.MatchId))});
    } else if (type === 'listSubstituteCandidates') {
      const matchId=Number(requestPayload.MatchId);
      const match=rows('SELECT MatchType FROM Matches WHERE MatchId=?',[matchId])[0];
      if(!match || match.MatchType!=='M') throw new Error('Substitutions only apply to regular Matches.');
      const base=matchRosterIds(matchId);
      const excluded=new Set([...base,...activeMatchSubstitutes(matchId,base).map(x=>Number(x.SubstituteBowlerId))]);
      const candidates=rows(`SELECT BowlerId,FirstName,LastName,trim(FirstName || ' ' || LastName) AS FullName
        FROM Bowlers WHERE Active=1 ORDER BY LastName COLLATE NOCASE,FirstName COLLATE NOCASE,BowlerId`).filter(x=>!excluded.has(Number(x.BowlerId)));
      self.postMessage({id,ok:true,data:candidates});
    } else if (type === 'setMatchSubstitute') {
      const matchId=Number(requestPayload.MatchId), original=Number(requestPayload.OriginalBowlerId);
      const substitute=requestPayload.SubstituteBowlerId==null?null:Number(requestPayload.SubstituteBowlerId);
      const outgoing=Number(requestPayload.OutgoingBowlerId), entries=requestPayload.OutgoingScores;
      if(!Number.isInteger(matchId)||matchId<1||!Number.isInteger(original)||!Array.isArray(entries)||entries.length>3) throw new Error('Invalid substitution request.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const match=rows('SELECT MatchType FROM Matches WHERE MatchId=?',[matchId])[0];
        if(!match||match.MatchType!=='M') throw new Error('Substitutions only apply to regular Matches.');
        const base=matchRosterIds(matchId), active=activeMatchSubstitutes(matchId,base);
        if(!base.includes(original)) throw new Error('The original bowler is no longer on the match roster.');
        const current=active.find(x=>Number(x.OriginalBowlerId)===original);
        if(outgoing!==(current?Number(current.SubstituteBowlerId):original)) throw new Error('The lineup changed. Reopen Scores and try again.');
        if(substitute!==null && (!Number.isInteger(substitute)||base.includes(substitute)||active.some(x=>Number(x.SubstituteBowlerId)===substitute)||!rows('SELECT BowlerId FROM Bowlers WHERE BowlerId=? AND Active=1',[substitute]).length)) throw new Error('Choose an active bowler who is not already on this match roster.');
        if(new Set(entries.map(x=>x.GameNbr)).size!==entries.length||entries.some(x=>x.BowlerId!==outgoing||!Number.isInteger(x.GameNbr)||x.GameNbr<1||x.GameNbr>3||!Number.isInteger(x.Score)||x.Score<0||x.Score>300)) throw new Error('Invalid outgoing score. No changes were saved.');
        for(const entry of entries) upsertMatchScoreWithDraft(matchId,entry);
        // Clear obsolete or replaced active mappings without touching Scores.
        for(const old of rows('SELECT OriginalBowlerId,SubstituteBowlerId FROM MatchSubstitutes WHERE MatchId=? AND Active=1',[matchId])){
          if(Number(old.OriginalBowlerId)===original||!base.includes(Number(old.OriginalBowlerId))||base.includes(Number(old.SubstituteBowlerId))) db.exec({sql:'UPDATE MatchSubstitutes SET Active=0 WHERE MatchId=? AND OriginalBowlerId=? AND SubstituteBowlerId=?',bind:[matchId,old.OriginalBowlerId,old.SubstituteBowlerId]});
        }
        if(substitute!==null) db.exec({sql:`INSERT INTO MatchSubstitutes(MatchId,OriginalBowlerId,SubstituteBowlerId,Active) VALUES(?,?,?,1)
          ON CONFLICT(MatchId,OriginalBowlerId,SubstituteBowlerId) DO UPDATE SET Active=1`,bind:[matchId,original,substitute]});
        db.exec('COMMIT');
      } catch(error) {try{db.exec('ROLLBACK');}catch(_){}throw error;}
      self.postMessage({id,ok:true,data:{Substitutions:activeMatchSubstitutes(matchId),Scores:rows('SELECT GameNbr,BowlerId,Score,Blind FROM Scores WHERE MatchId=?',[matchId])}});
    } else if (type === 'getPracticePlayOrder') {
      self.postMessage({id,ok:true,data:rows(`SELECT P.BowlerId,P.PlayOrder FROM PracticePlayOrder P
        JOIN Matches M ON M.MatchId=P.MatchId WHERE P.MatchId=? AND M.MatchType='P' ORDER BY P.PlayOrder`,[requestPayload.MatchId])});
    } else if (type === 'savePracticePlayOrder') {
      const matchId=Number(requestPayload.MatchId), entries=requestPayload.Entries;
      if (!Number.isInteger(matchId) || matchId<1 || !Array.isArray(entries) || entries.length<1 || entries.length>9) throw new Error('Supply one to nine bowlers for a Practice session.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const match=rows('SELECT MatchType,OurTeamId,OppoTeamId FROM Matches WHERE MatchId=?',[matchId])[0];
        if (!match || match.MatchType!=='P') throw new Error('Play order only applies to Practice sessions.');
        const roster = new Set(rows(`SELECT DISTINCT TM.BowlerId FROM TeamMembers TM JOIN Bowlers B ON B.BowlerId=TM.BowlerId
          WHERE TM.TeamId IN (?,?) AND B.Active=1`,[match.OurTeamId,match.OppoTeamId]).map(r=>Number(r.BowlerId)));
        if (roster.size!==entries.length ||
          new Set(entries.map(e=>e.BowlerId)).size!==entries.length ||
          new Set(entries.map(e=>e.PlayOrder)).size!==entries.length ||
          entries.some(e=>!Number.isInteger(e.BowlerId) || !roster.has(e.BowlerId) || !Number.isInteger(e.PlayOrder) || e.PlayOrder<1 || e.PlayOrder>entries.length))
          throw new Error('Play order must include every current bowler exactly once, using consecutive positions.');
        db.exec({sql:'DELETE FROM PracticePlayOrder WHERE MatchId=?',bind:[matchId]});
        for (const e of entries) db.exec({sql:'INSERT INTO PracticePlayOrder (MatchId,BowlerId,PlayOrder) VALUES (?,?,?)',bind:[matchId,e.BowlerId,e.PlayOrder]});
        db.exec('COMMIT');
      } catch (error) { try {db.exec('ROLLBACK');} catch (_) {} throw error; }
      self.postMessage({id,ok:true,data:true});
    } else if (type === 'listScores') {
      self.postMessage({ id, ok: true, data: rows('SELECT ScoreId, MatchId, GameNbr, BowlerId, Score, Blind FROM Scores WHERE MatchId=? ORDER BY GameNbr, BowlerId', [requestPayload.MatchId]) });
    } else if (type === 'getThrowMarks') {
      self.postMessage({id,ok:true,data:rows('SELECT FrameNumber,BallNumber,Mark FROM ThrowMarks WHERE MatchId=? AND BowlerId=? AND GameNbr=?',[requestPayload.MatchId,requestPayload.BowlerId,requestPayload.GameNbr])});
    } else if (type === 'saveThrowMark') {
      const {MatchId,BowlerId,GameNbr,FrameNumber,BallNumber,Mark}=requestPayload;
      const bind=[MatchId,BowlerId,GameNbr,FrameNumber,BallNumber];
      if (Mark) db.exec({sql:'INSERT OR REPLACE INTO ThrowMarks VALUES (?,?,?,?,?,?)',bind:[...bind,Mark]});
      else db.exec({sql:'DELETE FROM ThrowMarks WHERE MatchId=? AND BowlerId=? AND GameNbr=? AND FrameNumber=? AND BallNumber=?',bind});
      self.postMessage({id,ok:true,data:true});
    } else if (type === 'migrateThrowMarks') {
      db.exec('BEGIN IMMEDIATE');
      try {
        for(const m of requestPayload) db.exec({sql:'INSERT INTO ThrowMarks VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING',bind:m});
        db.exec('COMMIT');
      } catch(e) {db.exec('ROLLBACK');throw e;}
      self.postMessage({id,ok:true,data:true});
    } else if (type === 'getPinEntryContext') {
      self.postMessage({id,ok:true,data:pinEntryContext(requestPayload)});
    } else if (type === 'listPinDetails') {
      const p=requestPayload;
      self.postMessage({id,ok:true,data:rows('SELECT FrameNumber,BallNumber,PinsDownMask FROM PinDetails WHERE MatchId=? AND BowlerId=? AND GameNbr=? ORDER BY FrameNumber,BallNumber',[p.MatchId,p.BowlerId,p.GameNbr])});
    } else if (type === 'deletePinDetails') {
      const p=requestPayload,ids=pinIdent(p),ball=Number(p.BallNumber);
      if(!Number.isSafeInteger(ball)||ball<1||ball>(ids[3]===10?3:2))throw new Error('Invalid pin detail ball number.');
      // Deliberately leave Scores, ScoreFrameDetails, ThrowMarks and every
      // other PinDetails record unchanged (even dependent later throws).
      deletePinRecords(ids,[ball]);
      self.postMessage({id,ok:true,data:{Deleted:db.changes()}});
    } else if (type === 'savePinSplitMark') {
      const p=requestPayload,ids=pinIdent(p),ball=Number(p.BallNumber);
      if(!Number.isSafeInteger(ball)||ball<1||ball>(ids[3]===10?3:1)||typeof p.ManualSplit!=='boolean')throw new Error('Invalid split selection.');
      const mark=resolvePinMark(ids,ball,frameMasks(ids).get(ball),p.ManualSplit,false);
      writePinMark(ids,ball,mark);
      self.postMessage({id,ok:true,data:{Mark:mark}});
    } else if (type === 'savePinDetails') {
      const p=requestPayload, ids=pinIdent(p), ball=Number(p.BallNumber), mask=p.PinsDownMask;
      const rolls=Array.isArray(p.Rolls)?p.Rolls.slice():[], masks=frameMasks(ids);
      const symbol=pinSymbol(mask,pinRack(ids[3],ball,rolls,masks));
      rolls[ball-1]=symbol;
      for(let i=1;i<rolls.length;i++)if(rolls[i]&&!rollKeys(ids[3],i+1,rolls).includes(rolls[i]))rolls[i]='';
      masks.set(ball,mask);
      const invalid=invalidPinRecords(ids[3],rolls,masks).filter(b=>b!==ball);
      if(invalid.length&&!p.AllowInvalidate) {
        self.postMessage({id,ok:true,data:{NeedsConfirmation:true,InvalidBalls:invalid}});return;
      }
      let scoreSaved=false,mark=null;
      db.exec('BEGIN IMMEDIATE');
      try {
        deletePinRecords(ids,invalid);
        db.exec({sql:'INSERT INTO PinDetails VALUES (?,?,?,?,?,?) ON CONFLICT(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber) DO UPDATE SET PinsDownMask=excluded.PinsDownMask',bind:[...ids,ball,mask]});
        // Store pin-derived and manually selected attributes atomically with the throw.
        mark=resolvePinMark(ids,ball,mask,p.ManualSplit,true);
        writePinMark(ids,ball,mark);
        // Optional station card shares the same transaction and exact actual-bowler key.
        if(p.Details){
          const card=p.Details;
          if(card.rolls?.[ids[3]]?.[ball-1]!==symbol)throw new Error('Pin symbol does not match the scorecard.');
          const row=rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND BowlerId=? AND GameNbr=?',ids.slice(0,3))[0];
          if(row){
            writeFrameRows(row.ScoreId,card);
            if(card.total!==''&&/^\d{1,3}$/.test(String(card.total))&&Number(card.total)<=300)db.exec({sql:'UPDATE Scores SET Score=? WHERE ScoreId=?',bind:[Number(card.total),row.ScoreId]});
            scoreSaved=true;
          }
        }
        db.exec('COMMIT');
      } catch(e){try{db.exec('ROLLBACK');}catch(_){}throw e;}
      self.postMessage({id,ok:true,data:{Symbol:symbol,Removed:invalid.length,ScoreSaved:scoreSaved,Mark:mark}});
    } else if (type === 'syncPinDetails') {
      const p=requestPayload;
      let removed=0;
      db.exec('BEGIN IMMEDIATE');
      try{
        for(const f of p.Frames||[]){
          const ids=pinIdent({...p,FrameNumber:f.FrameNumber});
          const bad=invalidPinRecords(ids[3],f.Rolls||[],frameMasks(ids));
          deletePinRecords(ids,bad);removed+=bad.length;
        }
        db.exec('COMMIT');
      }catch(e){try{db.exec('ROLLBACK');}catch(_){}throw e;}
      self.postMessage({id,ok:true,data:{Removed:removed}});
    } else if (type === 'getScoreFrameDetails') {
      const row = rows(`SELECT D.FrameNumber, D.Ball1, D.Ball2, D.Ball3, D.FrameScore
        FROM ScoreFrameDetails D JOIN Scores S ON S.ScoreId=D.ScoreId
        WHERE S.MatchId=? AND S.BowlerId=? AND S.GameNbr=? ORDER BY D.FrameNumber`,
        [requestPayload.MatchId, requestPayload.BowlerId, requestPayload.GameNbr]);
      self.postMessage({ id, ok: true, data: row });
    } else if (type === 'saveScoreFrameDetails') {
      const score = rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND BowlerId=? AND GameNbr=?',
        [requestPayload.MatchId, requestPayload.BowlerId, requestPayload.GameNbr])[0];
      if (!score) { self.postMessage({ id, ok: true, data: { saved: false } }); }
      else {
        const d = requestPayload.Details || {};
        db.exec('BEGIN IMMEDIATE');
        try {
          for (let frame=1; frame<=10; frame++) {
            const rolls = d.rolls?.[frame] || [];
            const cleanRoll = value => /^[1-9X/\-]$/i.test(String(value || '')) ? String(value).toUpperCase() : null;
            const cleanScore = value => value === '' || value == null ? null : (/^\d{1,3}$/.test(String(value)) ? Number(value) : null);
            const ball1 = cleanRoll(rolls[0]), ball2 = cleanRoll(rolls[1]);
            const ball3 = frame === 10 ? cleanRoll(rolls[2]) : null;
            const frameScore = cleanScore(d.scores?.[frame]);
            if (frameScore !== null && (frameScore < 0 || frameScore > 999)) throw new Error('Frame scores must be whole numbers from 0 through 999.');
            db.exec({sql:`INSERT INTO ScoreFrameDetails (ScoreId, FrameNumber, Ball1, Ball2, Ball3, FrameScore)
              VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(ScoreId, FrameNumber) DO UPDATE SET
              Ball1=excluded.Ball1, Ball2=excluded.Ball2, Ball3=excluded.Ball3, FrameScore=excluded.FrameScore`,
              bind:[score.ScoreId, frame, ball1, ball2, ball3, frameScore]});
          }
          db.exec('COMMIT');
        } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
        const totalText = d.total == null ? '' : String(d.total);
        if (totalText !== '' && /^\d{1,3}$/.test(totalText)) {
          const total = Number(totalText);
          if (total >= 0 && total <= 300) db.exec({sql:'UPDATE Scores SET Score=? WHERE ScoreId=?', bind:[total, score.ScoreId]});
        }
        self.postMessage({ id, ok: true, data: { saved: true, ScoreId: score.ScoreId } });
      }
    } else if (type === 'saveMatchScores') {
      const matchId = Number(requestPayload.MatchId);
      const scores = requestPayload.Scores;
      if (!Number.isInteger(matchId) || !Array.isArray(scores) || !scores.length) throw new Error('No score records were supplied.');
      const match = rows('SELECT MatchType FROM Matches WHERE MatchId=?', [matchId])[0];
      if (!match) throw new Error('The match no longer exists.');
      const gameNumbers = [...new Set(scores.map(s => Number(s.GameNbr)))].sort((a,b)=>a-b);
      if (gameNumbers.some((n,i)=>!Number.isInteger(n) || n !== i+1)) throw new Error('Game numbers must start at 1 and be consecutive.');
      if (match.MatchType === 'M' && (gameNumbers.length !== 3 || gameNumbers[2] !== 3)) throw new Error('A Match must have exactly three games.');
      const uniqueKeys = new Set();
      for (const s of scores) {
        if (!Number.isInteger(Number(s.GameNbr)) || Number(s.GameNbr)<1 || !Number.isInteger(Number(s.BowlerId)) || !Number.isInteger(Number(s.Score)) || Number(s.Score)<0 || Number(s.Score)>300) throw new Error('Scores must be whole numbers from 0 through 300, with valid game and bowler IDs.');
        const key = `${Number(s.GameNbr)}:${Number(s.BowlerId)}`;
        if (uniqueKeys.has(key)) throw new Error('A bowler has duplicate entries for the same game.');
        uniqueKeys.add(key);
      }
      const roster = matchRosterIds(matchId);
      const subs = match.MatchType==='M' ? new Map(activeMatchSubstitutes(matchId,roster).map(x=>[Number(x.OriginalBowlerId),Number(x.SubstituteBowlerId)])) : new Map();
      const expected = roster.map(id=>subs.get(id)||id);
      const requiredCount = match.MatchType === 'M' ? 8 : expected.length;
      if (match.MatchType === 'M' && (expected.length !== 8 || new Set(expected).size !== 8)) throw new Error(`A Match requires eight distinct active rostered bowlers; this roster has ${expected.length}.`);
      if (expected.length === 0) throw new Error('At least one active bowler must be assigned to the teams before saving scores.');
      if (scores.length !== expected.length * gameNumbers.length) throw new Error(`Enter one score for each of the ${expected.length} participating bowlers in every game.`);
      const expectedSet = new Set(expected);
      if (scores.some(s => !expectedSet.has(Number(s.BowlerId)))) throw new Error('A score references a bowler who is not in the current match lineup.');
      for (const gameNbr of gameNumbers) {
        const gameBowlers = scores.filter(s => Number(s.GameNbr) === gameNbr).map(s => Number(s.BowlerId));
        if (gameBowlers.length !== requiredCount || new Set(gameBowlers).size !== requiredCount || gameBowlers.some(id => !expectedSet.has(id))) throw new Error(`Game ${gameNbr} must contain exactly one score for each participating bowler.`);
      }
      if(match.MatchType==='M') {
        // Update the current lineup only. Other bowlers' scores, ScoreIds and frame
        // details are historical records, even if their substitution was unchecked.
        db.exec('BEGIN IMMEDIATE');
        try {
          for(const s of scores) upsertMatchScoreWithDraft(matchId,s);
          db.exec('COMMIT');
        } catch(error) {try{db.exec('ROLLBACK');}catch(_){}throw error;}
        self.postMessage({id,ok:true,data:{MatchId:matchId,count:scores.length}});
        return;
      }
      // A Practice game with zero for every bowler is an unused placeholder, not a played game.
      // Remove any previously persisted all-zero Practice games, then save only played games.
      const gamesToSave = match.MatchType === 'P'
        ? gameNumbers.filter(gameNbr => scores.some(s => Number(s.GameNbr) === gameNbr && Number(s.Score) !== 0))
        : gameNumbers;
      const gameMap=new Map(gamesToSave.map((g,i)=>[g,i+1]));
      const normalizedScores = [];
      gamesToSave.forEach((oldGameNbr, index) => {
        scores.filter(s => Number(s.GameNbr) === oldGameNbr).forEach(s => normalizedScores.push({ GameNbr: index + 1, BowlerId: Number(s.BowlerId), Score: Number(s.Score), Blind: s.Blind === 'B' ? 'B' : null, Details:s.Details }));
      });
      db.exec('BEGIN IMMEDIATE');
      try {
        const priorDetails = rows(`SELECT S.GameNbr, S.BowlerId, D.FrameNumber, D.Ball1, D.Ball2, D.Ball3, D.FrameScore
          FROM ScoreFrameDetails D JOIN Scores S ON S.ScoreId=D.ScoreId WHERE S.MatchId=?`, [matchId]);
        for(const table of ['PinDetails','ThrowMarks']) {
          const records=rows(`SELECT * FROM ${table} WHERE MatchId=?`,[matchId]);
          db.exec({sql:`DELETE FROM ${table} WHERE MatchId=?`,bind:[matchId]});
          for(const r of records)if(gameMap.has(r.GameNbr)) {
            r.GameNbr=gameMap.get(r.GameNbr);
            db.exec({sql:`INSERT INTO ${table} VALUES (?,?,?,?,?,?)`,bind:[r.MatchId,r.BowlerId,r.GameNbr,r.FrameNumber,r.BallNumber,table==='PinDetails'?r.PinsDownMask:r.Mark]});
          }
        }
        if (match.MatchType === 'P') {
          db.exec(`DELETE FROM Scores
            WHERE EXISTS (SELECT 1 FROM Matches M WHERE M.MatchId=Scores.MatchId AND M.MatchType='P')
              AND MatchId IN (
                SELECT S.MatchId FROM Scores S
                JOIN Matches M ON M.MatchId=S.MatchId
                WHERE M.MatchType='P'
                GROUP BY S.MatchId, S.GameNbr
                HAVING COUNT(*) > 0 AND SUM(CASE WHEN S.Score <> 0 THEN 1 ELSE 0 END)=0
              )
              AND GameNbr IN (
                SELECT S2.GameNbr FROM Scores S2
                JOIN Matches M2 ON M2.MatchId=S2.MatchId
                WHERE M2.MatchType='P' AND S2.MatchId=Scores.MatchId
                GROUP BY S2.MatchId, S2.GameNbr
                HAVING COUNT(*) > 0 AND SUM(CASE WHEN S2.Score <> 0 THEN 1 ELSE 0 END)=0
              )`);
        }
        db.exec({sql:'DELETE FROM Scores WHERE MatchId=?', bind:[matchId]});
        for (const s of normalizedScores) db.exec({sql:'INSERT INTO Scores (MatchId, GameNbr, BowlerId, Score, Blind) VALUES (?, ?, ?, ?, ?)', bind:[matchId, s.GameNbr, s.BowlerId, s.Score, s.Blind]});
        for (const d of priorDetails) {
          if(!gameMap.has(d.GameNbr))continue;
          const replacement = rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND GameNbr=? AND BowlerId=?', [matchId, gameMap.get(d.GameNbr), d.BowlerId])[0];
          if (replacement) db.exec({sql:'INSERT OR REPLACE INTO ScoreFrameDetails (ScoreId, FrameNumber, Ball1, Ball2, Ball3, FrameScore) VALUES (?, ?, ?, ?, ?, ?)', bind:[replacement.ScoreId, d.FrameNumber, d.Ball1, d.Ball2, d.Ball3, d.FrameScore]});
        }
        for(const s of normalizedScores)if(s.Details?.rolls&&!priorDetails.some(d=>gameMap.get(d.GameNbr)===s.GameNbr&&d.BowlerId===s.BowlerId)){
          const id=rows('SELECT ScoreId FROM Scores WHERE MatchId=? AND GameNbr=? AND BowlerId=?',[matchId,s.GameNbr,s.BowlerId])[0].ScoreId;
          writeFrameRows(id,s.Details);
        }
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
      self.postMessage({ id, ok: true, data: { MatchId: matchId, count: normalizedScores.length } });
    } else if (type === 'listTeamsForMemberFilter') {
      self.postMessage({ id, ok: true, data: rows("SELECT TeamId, Name FROM Teams WHERE Name <> '__SYSTEM_NO_OPPONENT__' ORDER BY Name COLLATE NOCASE, TeamId") });
    } else if (type === 'listTeamMembers') {
      const teamId = Number(requestPayload?.TeamId ?? -1);
      const sql = 'SELECT TeamMembers.TeamId, TeamMembers.BowlerId, TeamMembers."Order", Teams.Name AS TeamName, Bowlers.FirstName, Bowlers.LastName FROM TeamMembers JOIN Teams ON Teams.TeamId=TeamMembers.TeamId JOIN Bowlers ON Bowlers.BowlerId=TeamMembers.BowlerId ' +
        (teamId === -1 ? '' : 'WHERE TeamMembers.TeamId=? ') +
        'ORDER BY Teams.Name COLLATE NOCASE, TeamMembers."Order" IS NULL, TeamMembers."Order", Bowlers.LastName COLLATE NOCASE, Bowlers.FirstName COLLATE NOCASE';
      self.postMessage({ id, ok: true, data: rows(sql, teamId === -1 ? [] : [teamId]) });
    } else if (type === 'getTeamMember') {
      self.postMessage({ id, ok: true, data: rows('SELECT TeamId, BowlerId, "Order" FROM TeamMembers WHERE TeamId=? AND BowlerId=?', [requestPayload.TeamId, requestPayload.BowlerId])[0] || null });
    } else if (type === 'listMissingOrders') {
      const missingTeams = rows("SELECT TeamId, Name FROM Teams WHERE Name <> '__SYSTEM_NO_OPPONENT__' AND \"Order\" IS NULL ORDER BY Name COLLATE NOCASE, TeamId");
      const missingMembers = rows('SELECT Teams.Name AS TeamName, Bowlers.FirstName, Bowlers.LastName FROM TeamMembers JOIN Teams ON Teams.TeamId=TeamMembers.TeamId JOIN Bowlers ON Bowlers.BowlerId=TeamMembers.BowlerId WHERE TeamMembers."Order" IS NULL ORDER BY Teams.Name COLLATE NOCASE, Bowlers.LastName COLLATE NOCASE, Bowlers.FirstName COLLATE NOCASE');
      const list = (items, format) => items.length ? '<ul>' + items.map(format).join('') + '</ul>' : '<p>None</p>';
      const message = '<strong>Team Members missing Order:</strong>' + list(missingMembers, x => '<li>' + String(x.TeamName).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])) + ' — ' + String(x.LastName).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])) + ', ' + String(x.FirstName).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])) + '</li>');
      self.postMessage({ id, ok: true, data: { message, missingTeams: missingTeams.length, missingMembers: missingMembers.length } });
    } else if (type === 'insertTeamMember') {
      if (!rows('SELECT TeamId FROM Teams WHERE TeamId=? AND Active=1', [requestPayload.TeamId]).length) throw new Error('Only active teams can have new memberships.');
      if (!rows('SELECT BowlerId FROM Bowlers WHERE BowlerId=? AND Active=1', [requestPayload.BowlerId]).length) throw new Error('Only active bowlers can be assigned to teams.');
      const order = requestPayload.Order == null ? null : Number(requestPayload.Order);
      if (order !== null && (!Number.isInteger(order) || order < 1)) throw new Error('Order must be a positive whole number or blank.');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (order !== null) db.exec({ sql: 'UPDATE TeamMembers SET "Order"="Order"+1 WHERE TeamId=? AND "Order">=?', bind: [requestPayload.TeamId, order] });
        db.exec({ sql: 'INSERT INTO TeamMembers (TeamId, BowlerId, "Order") VALUES (?, ?, ?)', bind: [requestPayload.TeamId, requestPayload.BowlerId, order] });
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
      self.postMessage({ id, ok: true, data: { TeamId: requestPayload.TeamId, BowlerId: requestPayload.BowlerId, Order: order } });
    } else if (type === 'updateTeamMember') {
      if (!rows('SELECT TeamId FROM Teams WHERE TeamId=? AND Active=1', [requestPayload.TeamId]).length) throw new Error('Only active teams can have memberships.');
      if (!rows('SELECT BowlerId FROM Bowlers WHERE BowlerId=? AND Active=1', [requestPayload.BowlerId]).length) throw new Error('Only active bowlers can be assigned to teams.');
      const order = requestPayload.Order == null ? null : Number(requestPayload.Order);
      if (order !== null && (!Number.isInteger(order) || order < 1)) throw new Error('Order must be a positive whole number or blank.');
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec({ sql: 'UPDATE TeamMembers SET "Order"=NULL WHERE TeamId=? AND BowlerId=?', bind: [requestPayload.oldTeamId, requestPayload.oldBowlerId] });
        if (order !== null) db.exec({ sql: 'UPDATE TeamMembers SET "Order"="Order"+1 WHERE TeamId=? AND "Order">=? AND NOT (TeamId=? AND BowlerId=?)', bind: [requestPayload.TeamId, order, requestPayload.oldTeamId, requestPayload.oldBowlerId] });
        db.exec({ sql: 'UPDATE TeamMembers SET TeamId=?, BowlerId=?, "Order"=? WHERE TeamId=? AND BowlerId=?', bind: [requestPayload.TeamId, requestPayload.BowlerId, order, requestPayload.oldTeamId, requestPayload.oldBowlerId] });
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch (_) {} throw error; }
      self.postMessage({ id, ok: true, data: { TeamId: requestPayload.TeamId, BowlerId: requestPayload.BowlerId, Order: order } });
    } else if (type === 'deleteTeamMember') {
      db.exec({ sql: 'DELETE FROM TeamMembers WHERE TeamId=? AND BowlerId=?', bind: [requestPayload.TeamId, requestPayload.BowlerId] });
      self.postMessage({ id, ok: true, data: { TeamId: requestPayload.TeamId, BowlerId: requestPayload.BowlerId, changes: db.changes() } });
    } else {
      throw new Error('Unknown database request.');
    }
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
