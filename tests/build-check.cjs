const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const root=path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(root,'service-worker.js'),'utf8');
let n=0;function check(value,msg){assert.ok(value,msg);n++;}
function same(a,b,msg){assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)),msg);n++;}
async function cacheTests(){
 const base='https://example.github.io', scope=base+'/bowling/', prefix='bowling-pwa:'+encodeURIComponent(scope)+':';
 const current=prefix+'b1v79', old=prefix+'b1v78';
 const foreign=['bowling-b1v76','usage-pwa:'+encodeURIComponent(base+'/usage/')+':b1v24','uno-pwa:'+encodeURIComponent(base+'/uno/')+':b1v32','bowling-pwa:'+encodeURIComponent(base+'/other-bowling/')+':b1v76',prefix+'notes'];
 const store=new Map([old,...foreign].map(k=>[k,new Map([[scope+'index.html','foreign:'+k]])]));
 const logs={opened:[],deleted:[],requests:[],claimed:0,skip:0};
 let offline=false, revision='79', shouldRedirect=false;
 const events={};
 class Req{constructor(url,options={}){this.url=url;this.method=options.method||'GET';this.options=options;}}
 const res=(url,body,ok=true,redirected=false)=>({url,body,ok,redirected,clone(){return res(url,body,ok,redirected);}});
 const missing=scope+'images/bowling-home.png';
 const network=async (req,opt={})=>{
   logs.requests.push([req.url,opt.cache || req.options?.cache]);
   if(offline)throw Error('offline');
   if(req.url===missing)return res(req.url,'missing',false);
   if(shouldRedirect && req.url.includes('?redirect'))return res(base+'/usage/index.html','sibling',true,true);
   return res(req.url,revision+':'+req.url);
 };
 const caches={
   keys:async()=>[...store.keys()],
   delete:async k=>{logs.deleted.push(k);return store.delete(k);},
   match:()=>{throw Error('global cache matching is prohibited');},
   open:async k=>{
     logs.opened.push(k);if(!store.has(k))store.set(k,new Map());const m=store.get(k);
     const get=async req=>{const r=await network(req);if(!r.ok)throw Error('404');return [req.url,r];};
     return {addAll:async requests=>{const pairs=await Promise.all(requests.map(get));pairs.forEach(([k,v])=>m.set(k,v));},add:async req=>{const [k,v]=await get(req);m.set(k,v);},match:async k=>m.get(k),put:async(k,v)=>m.set(k,v)};
   }
 };
 const self={registration:{scope},skipWaiting:async()=>logs.skip++,clients:{claim:async()=>logs.claimed++},addEventListener:(e,fn)=>events[e]=fn};
 vm.runInNewContext(src,{self,caches,URL,Request:Req,fetch:network,Promise,Set});
 const lifecycle=async e=>{let p;events[e]({waitUntil:x=>p=x});await p;};
 const dispatch=(url,method='GET')=>{let p;events.fetch({request:new Req(url,{method}),respondWith:x=>p=x});return p;};
 await lifecycle('install');await lifecycle('activate');
 same(logs.opened,[current],'only own cache opened');same(logs.deleted,[old]);check(logs.skip===1&&logs.claimed===1);
 for(const k of foreign)check(store.get(k).get(scope+'index.html')==='foreign:'+k);
 check(!store.get(current).has(missing));check(store.get(current).has(scope+'icons/bowling.svg'));
 check(store.get(current).has(scope+'sqlite-worker.js'));check(logs.requests.every(([,mode])=>mode==='reload'));
 for(const url of [base+'/usage/index.html',scope+'nested/index.html',scope+'service-worker.js',scope+'unknown.js','https://cdn.jsdelivr.net/index.mjs',base+'/bowling-other/index.html'])check(dispatch(url)===undefined,'excluded '+url);
 check(dispatch(scope+'index.html','POST')===undefined);
 revision='fresh';const nav=await dispatch(scope+'?test=79');check(nav.body.startsWith('fresh:'));check(store.get(current).get(scope).body.startsWith('fresh:'));
 const worker=await dispatch(scope+'sqlite-worker.js?v=b1v79');check(worker.body.startsWith('fresh:'));check(logs.requests.at(-1)[1]==='no-store');
 shouldRedirect=true;const redirect=await dispatch(scope+'index.html?redirect');check(redirect.redirected);check(store.get(current).get(scope+'index.html').body.startsWith('79:'));
 offline=true;check((await dispatch(scope+'?test=offline')).body===nav.body);check((await dispatch(scope+'sqlite-worker.js?v=offline')).body===worker.body);
 await assert.rejects(dispatch(missing));n++;check(logs.opened.every(k=>k===current));
 console.log('Cache lifecycle/fetch assertions:',n);
}
function shim(raw){
 return {exec(arg){if(typeof arg==='string')return raw.exec(arg);
   const st=raw.prepare(arg.sql);if(arg.callback)st.all(...(arg.bind||[])).forEach(arg.callback);else st.run(...(arg.bind||[]));
 },selectValue(sql){return Object.values(raw.prepare(sql).get())[0]},changes(){return Number(raw.prepare('SELECT changes() AS c').get().c)}};
}
async function worker(raw,source){
 let message;
 const self={postMessage:m=>message=m};
 const db=shim(raw);
 const fakeInit=async()=>({installOpfsSAHPoolVfs:async()=>({OpfsSAHPoolDb:function(){return db;}}),version:{libVersion:'node-sqlite-test'}});
 vm.runInNewContext(source.replace(/^import .*;$/m,''),{self,sqlite3InitModule:fakeInit,setTimeout,console});
 let id=0;
 return async(type,data,ok=true)=>{await self.onmessage({data:{id:++id,type,data}});assert.equal(message.ok,ok,JSON.stringify(message));n++;return message.data;};
}
async function dbTests(){
 const raw=new DatabaseSync(':memory:');
 const current=fs.readFileSync(path.join(root,'sqlite-worker.js'),'utf8');
 // Use unmodified prior build schema and API to create a real SQLite fixture.
 const baseline=fs.readFileSync(path.resolve(process.argv[2] || '../base78/sqlite-worker.js'),'utf8');
 const prior=await worker(raw,baseline);await prior('init');
 raw.exec(`INSERT INTO Lanes(LaneId,Name,"Order") VALUES(1,'Test Lanes',1);
 INSERT INTO Leagues(LeagueId,LeagueName,Location) VALUES(1,'Test League',1);
 INSERT INTO Bowlers(BowlerId,FirstName,LastName) VALUES(1,'Don','Bedner'),(2,'Paula','Bedner'),(3,'Rick','Lester'),(4,'Linda','Lester'),(5,'Oppo','One'),(6,'Oppo','Two'),(7,'Oppo','Three'),(8,'Oppo','Four'),(9,'Sub','One'),(10,'Sub','Two'),(11,'Inactive','Sub');
 UPDATE Bowlers SET Active=0 WHERE BowlerId=11;
 INSERT INTO Teams(TeamId,Name,LeagueId,TeamType) VALUES(1,'Practice team',1,'P'),(2,'__SYSTEM_NO_OPPONENT__',1,'P'),(3,'Match team',1,'M'),(4,'Opponent',1,'M');
 INSERT INTO TeamMembers(TeamId,BowlerId,"Order") VALUES(1,1,1),(1,2,2),(1,3,3),(1,4,4),(3,1,1),(3,2,2),(3,3,3),(3,4,4),(4,5,1),(4,6,2),(4,7,3),(4,8,4);
 INSERT INTO Matches(MatchId,Location,LeagueId,Date,OurTeamId,OppoTeamId,MatchType) VALUES(1,1,1,'2026-12-24',1,2,'P'),(2,1,1,'2026-12-25',1,2,'P'),(3,1,1,'2026-12-26',3,4,'M');
 INSERT INTO Scores(ScoreId,MatchId,GameNbr,BowlerId,Score,Blind) VALUES(1,1,1,1,150,NULL),(2,1,1,2,120,'B');
 INSERT INTO ScoreFrameDetails(ScoreId,FrameNumber,Ball1,Ball2,FrameScore) VALUES(1,1,'9','/',15);
 INSERT INTO ThrowMarks(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber,Mark) VALUES(1,1,1,1,1,'seven-pin');`);
 await prior('savePracticePlayOrder',{MatchId:2,Entries:[{BowlerId:1,PlayOrder:4},{BowlerId:2,PlayOrder:3},{BowlerId:3,PlayOrder:2},{BowlerId:4,PlayOrder:1}]});
 // Retain a historical substitute assignment through migration.
 raw.exec("INSERT INTO MatchSubstitutes VALUES(3,1,9,0)");
 const before=await prior('exportDatabase');
 const call=await worker(raw,current);await call('init');
 let exported=await call('exportDatabase');
 same(exported.tables.slice(0,11),before.tables,'migration preserves all original rows including prior play order');
 same(exported.tables[11].rows,[]);
 const entries=[{BowlerId:1,PlayOrder:3},{BowlerId:2,PlayOrder:4},{BowlerId:3,PlayOrder:1},{BowlerId:4,PlayOrder:2}];
 await call('savePracticePlayOrder',{MatchId:1,Entries:entries});
 const sorted=entries.slice().sort((a,b)=>a.PlayOrder-b.PlayOrder);
 same(await call('getPracticePlayOrder',{MatchId:1}),sorted);
 same((await call('getPracticePlayOrder',{MatchId:2})).map(x=>x.BowlerId),[4,3,2,1]);
 for(const invalid of [entries.map(e=>({...e,PlayOrder:1})),entries.slice(0,3),entries.map((e,i)=>i===0?{...e,BowlerId:99}:e),entries.map((e,i)=>i===0?{...e,PlayOrder:9}:e)])await call('savePracticePlayOrder',{MatchId:1,Entries:invalid},false);
 await call('savePracticePlayOrder',{MatchId:3,Entries:entries},false);
 same(await call('getPracticePlayOrder',{MatchId:1}),sorted);
 const reopen=await worker(raw,current);await reopen('init');same(await reopen('getPracticePlayOrder',{MatchId:1}),sorted);
 exported=await reopen('exportDatabase');same(exported.tables.slice(0,9),before.tables.slice(0,9));
 await reopen('importDatabase',before);same(await reopen('getPracticePlayOrder',{MatchId:1}),[]);
 const nine={...before,tables:before.tables.filter(t=>!['PracticePlayOrder','MatchSubstitutes'].includes(t.name))};
 await reopen('importDatabase',nine);same((await reopen('exportDatabase')).tables[9].rows,[]);
 const eight={...before,tables:before.tables.filter(t=>!['ThrowMarks','PracticePlayOrder','MatchSubstitutes'].includes(t.name))};
 await reopen('importDatabase',eight);same((await reopen('exportDatabase')).tables[8].rows,[]);
 await reopen('importDatabase',exported);same(await reopen('getPracticePlayOrder',{MatchId:1}),sorted);
 same((await reopen('exportDatabase')).tables,exported.tables);
 const corrupted=JSON.parse(JSON.stringify(exported));corrupted.tables[9].rows[0].BowlerId=999;await reopen('importDatabase',corrupted,false);
 same((await reopen('exportDatabase')).tables,exported.tables);
 await reopen('deleteMatch',{MatchId:1});same(await reopen('getPracticePlayOrder',{MatchId:1}),[]);
 check(raw.prepare('SELECT COUNT(*) AS n FROM PracticePlayOrder WHERE MatchId=1').get().n===0);check(raw.prepare('SELECT COUNT(*) AS n FROM Matches').get().n===2);
 const migrationCount=n;
 const candidates=async()=> (await reopen('listSubstituteCandidates',{MatchId:3})).map(x=>x.BowlerId);
 same(await candidates(),[9,10]);
 const setSub=(original,substitute,outgoing,entries=[],ok=true,match=3)=>reopen('setMatchSubstitute',{MatchId:match,OriginalBowlerId:original,SubstituteBowlerId:substitute,OutgoingBowlerId:outgoing,OutgoingScores:entries},ok);
 await setSub(1,5,1,[],false);await setSub(1,11,1,[],false);await setSub(1,9,1,[],false,2);
 const rolls={1:['9','/']};
 const original={GameNbr:1,BowlerId:1,Score:150,Blind:null,Details:{rolls,scores:{1:18},total:'150'}};
 const result=await setSub(1,9,1,[original]);
 same(result.Substitutions.map(x=>[x.OriginalBowlerId,x.SubstituteBowlerId]),[[1,9]]);
 same(result.Scores.map(x=>[x.BowlerId,x.Score]),[[1,150]]);
 const originalScoreId=raw.prepare('SELECT ScoreId FROM Scores WHERE MatchId=3 AND BowlerId=1 AND GameNbr=1').get().ScoreId;
 same((await reopen('getScoreFrameDetails',{MatchId:3,BowlerId:1,GameNbr:1}))[0].Ball1,'9');
 same(await candidates(),[10]);
 await setSub(2,9,2,[],false);await setSub(1,null,1,[],false);
 await setSub(1,null,9,[{GameNbr:1,BowlerId:1,Score:200}],false);
 const lineup=[9,2,3,4,5,6,7,8];
 const scoresFor=(ids,value=120)=>[1,2,3].flatMap(GameNbr=>ids.map(BowlerId=>({GameNbr,BowlerId,Score:BowlerId===9?190:value,Blind:null})));
 await reopen('saveMatchScores',{MatchId:3,Scores:scoresFor([1,2,3,4,5,6,7,8])},false);
 await reopen('saveMatchScores',{MatchId:3,Scores:scoresFor(lineup)});
 const id9=raw.prepare('SELECT ScoreId FROM Scores WHERE MatchId=3 AND BowlerId=9 AND GameNbr=1').get().ScoreId;
 await reopen('saveScoreFrameDetails',{MatchId:3,BowlerId:9,GameNbr:1,Details:{rolls:{1:['8','1']},scores:{1:9}}});
 await reopen('saveThrowMark',{MatchId:3,BowlerId:9,GameNbr:1,FrameNumber:1,BallNumber:1,Mark:'stacked-wood'});
 const remove=await setSub(1,null,9,[{GameNbr:1,BowlerId:9,Score:201,Blind:'B'}]);
 same(remove.Substitutions,[]);
 same(remove.Scores.find(x=>x.BowlerId===9&&x.GameNbr===1).Score,201);
 same(remove.Scores.find(x=>x.BowlerId===1&&x.GameNbr===1).Score,150);
 same(await candidates(),[9,10]);
 await reopen('saveMatchScores',{MatchId:3,Scores:scoresFor([1,2,3,4,5,6,7,8],160)});
 const historical=raw.prepare('SELECT ScoreId,Score,Blind FROM Scores WHERE MatchId=3 AND BowlerId=9 AND GameNbr=1').get();
 same(historical,{ScoreId:id9,Score:201,Blind:'B'});
 check(raw.prepare('SELECT ScoreId FROM Scores WHERE MatchId=3 AND BowlerId=1 AND GameNbr=1').get().ScoreId===originalScoreId);
 same((await reopen('getScoreFrameDetails',{MatchId:3,BowlerId:9,GameNbr:1}))[0].Ball1,'8');
 same((await reopen('getThrowMarks',{MatchId:3,BowlerId:9,GameNbr:1}))[0].Mark,'stacked-wood');
 const again=await setSub(1,9,1);same(again.Scores.find(x=>x.BowlerId===9&&x.GameNbr===1).Score,201);
 await setSub(2,10,2);same(await candidates(),[]);
 const pinStart=n;
 const entry=(FrameNumber,BallNumber,Rolls=[],BowlerId=9,GameNbr=1,MatchId=3)=>({MatchId,BowlerId,GameNbr,FrameNumber,BallNumber,Rolls});
 const context=p=>reopen('getPinEntryContext',p);
 const pinSave=(p,PinsDownMask,ok=true,AllowInvalidate=false)=>reopen('savePinDetails',{...p,PinsDownMask,AllowInvalidate},ok);
 const listPins=(p={MatchId:3,BowlerId:9,GameNbr:1})=>reopen('listPinDetails',p);
 same(await context(entry(2,1)),{AvailableMask:1023,FreshRack:true,ExistingMask:null});
 same((await pinSave(entry(2,1),511)).Symbol,'9');
 same(await context(entry(2,1,['9'])),{AvailableMask:1023,FreshRack:true,ExistingMask:511});
 same(await context(entry(2,2,['9'])),{AvailableMask:512,FreshRack:false,ExistingMask:null});
 await pinSave(entry(2,2,['9']),1,false);
 same((await pinSave(entry(2,2,['9']),512)).Symbol,'/');
 same((await pinSave(entry(3,1),0)).Symbol,'-');
 same((await pinSave(entry(3,2,['-']),1023)).Symbol,'/');
 same((await pinSave(entry(4,1),1023)).Symbol,'X');
 await reopen('getPinEntryContext',entry(4,2,['X']),false);
 await reopen('getPinEntryContext',entry(5,2,['6']),false);
 await pinSave(entry(5,1),1024,false);await pinSave(entry(5,1),-1,false);await pinSave(entry(5,1),1.5,false);
 await pinSave(entry(9,3,['X','X']),1023,false);
 await pinSave(entry(10,3,['8','1']),1,false);
 same((await pinSave(entry(10,1),1023)).Symbol,'X');
 same((await pinSave(entry(10,2,['X']),255)).Symbol,'8');
 same((await context(entry(10,3,['X','8']))).AvailableMask,768);
 same((await pinSave(entry(10,3,['X','8']),768)).Symbol,'/');
 same((await context(entry(10,3,['8','/']))).AvailableMask,1023);
 same((await context(entry(10,3,['X','X']))).AvailableMask,1023);
 // Later exact pin positions are protected until explicit confirmation.
 const priorPins=await listPins();
 const correction=await pinSave(entry(2,1,['9','/']),1022);
 check(correction.NeedsConfirmation);same(correction.InvalidBalls,[2]);same(await listPins(),priorPins);
 same((await pinSave(entry(2,1,['9','/']),1022,true,true)).Removed,1);
 check(!(await listPins()).some(r=>r.FrameNumber===2&&r.BallNumber===2));
 await reopen('syncPinDetails',{MatchId:3,BowlerId:9,GameNbr:1,Frames:[{FrameNumber:3,Rolls:['','']}]});
 check(!(await listPins()).some(r=>r.FrameNumber===3));
 same((await listPins()).find(r=>r.FrameNumber===4).PinsDownMask,1023);
 same(await listPins({MatchId:3,BowlerId:1,GameNbr:1}),[]);
 same(await listPins({MatchId:3,BowlerId:9,GameNbr:2}),[]);
 // Normal score Save and unchecking a substitute do not transfer or erase pin details.
 const savedPinRows=await listPins();await setSub(1,null,9);await reopen('saveMatchScores',{MatchId:3,Scores:scoresFor([1,10,3,4,5,6,7,8])});same(await listPins(),savedPinRows);
 await setSub(1,9,1);
 // Practice renumbering moves pin details and frame scores together.
 const practicePin=entry(1,1,[],1,2,2);
 await pinSave(practicePin,1023);
 await reopen('saveMatchScores',{MatchId:2,Scores:[1,2].flatMap(GameNbr=>[1,2,3,4].map(BowlerId=>({GameNbr,BowlerId,Score:GameNbr===1?0:150,Blind:null,Details:GameNbr===2&&BowlerId===1?{rolls:{1:['X']},scores:{1:20}}:undefined})))});
 same(await listPins({MatchId:2,BowlerId:1,GameNbr:1}),[{FrameNumber:1,BallNumber:1,PinsDownMask:1023}]);
 same(await listPins({MatchId:2,BowlerId:1,GameNbr:2}),[]);
 same((await reopen('getScoreFrameDetails',{MatchId:2,BowlerId:1,GameNbr:1}))[0].Ball1,'X');
 const backup=await reopen('exportDatabase');
 same(backup.tables.length,12);
 const withoutPins={...backup,tables:backup.tables.filter(t=>t.name!=='PinDetails')};
 await reopen('importDatabase',withoutPins);same(await listPins(),[]);
 const bad=JSON.parse(JSON.stringify(backup));bad.tables.find(t=>t.name==='PinDetails').rows[0].PinsDownMask=1024;
 await reopen('importDatabase',bad,false);same(await listPins(),[]);
 console.log('Pin database, rack rules, correction, remap and legacy import assertions:',n-pinStart);
 await reopen('importDatabase',backup);
 same((await reopen('exportDatabase')).tables,backup.tables);
 const restarted=await worker(raw,current);await restarted('init');
 check((await restarted('getMatchSubstitutes',{MatchId:3})).length===2);same(await restarted('listPinDetails',{MatchId:3,BowlerId:9,GameNbr:1}),savedPinRows);
 await restarted('deleteMatch',{MatchId:3});
 check(raw.prepare('SELECT COUNT(*) AS n FROM MatchSubstitutes WHERE MatchId=3').get().n===0);check(raw.prepare('SELECT COUNT(*) AS n FROM PinDetails WHERE MatchId=3').get().n===0);
 check(raw.prepare('SELECT COUNT(*) AS n FROM Scores WHERE MatchId=3').get().n===0);
 console.log('Substitution and preserved-score assertions:',n-migrationCount);
 raw.close();
 console.log('Combined assertions (cache + real SQLite):',n);
}
function uiOrderTests(){
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const order=html.slice(html.indexOf('    function applyPracticePlayOrder('),html.indexOf('    let practiceOrderSaving'));
 const rotate=html.slice(html.indexOf('    function rotationRoster()'),html.indexOf('    function rotateBowler('));
 const context=vm.createContext({scoreBowlers:[],activeScoreMatchType:'P',savedBlindMap:{}});
 vm.runInContext(order+rotate,context);
 const bowlers=[{BowlerId:1,FullName:'Don Bedner'},{BowlerId:2,FullName:'Paula Bedner'},{BowlerId:3,FullName:'Other Bowler'},{BowlerId:4,FullName:'Linda Lester'}];
 const entries=[{BowlerId:1,PlayOrder:3},{BowlerId:2,PlayOrder:4},{BowlerId:3,PlayOrder:1},{BowlerId:4,PlayOrder:2}];
 const ids=arr=>Array.from(arr,b=>b.BowlerId);
 same(ids(context.applyPracticePlayOrder(bowlers,[])),[1,2,3,4]);
 same(ids(context.applyPracticePlayOrder(bowlers,entries)),[3,4,1,2]);
 same(ids(context.applyPracticePlayOrder([...bowlers,{BowlerId:5,FullName:'New member'}],entries)),[3,4,1,2,5]);
 same(ids(context.applyPracticePlayOrder([...bowlers,bowlers[0]],entries)),[3,4,1,2]);
 context.scoreBowlers=context.applyPracticePlayOrder(bowlers,entries);
 context.savedBlindMap={'4':'B'};
 same(ids(context.rotationRoster()),[3,1,2]);
 context.activeScoreMatchType='M';same(ids(context.rotationRoster()),[1,2]);
 check(html.indexOf('id="practiceOrderPanel"')>html.indexOf('name="scoreFillMode"') && html.indexOf('id="practiceOrderPanel"')<html.indexOf('id="scoreOrderPanel"'));
 check(html.includes("scope:'./', updateViaCache:'none'"));
 check(html.includes('sqlite-worker.js?v=b1v79'));
 check(html.includes('class="version">b1v79'));
 console.log('Combined assertions (cache + real SQLite + extracted UI order functions):',n);
}
async function uiNewTests(){
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const slice=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)+1));
 const apply=slice('    function applyMatchSubstitutes(', '    function captureScoreGrid(');
 const outgoing=slice('    function collectOutgoingScores(', '    async function changeMatchSubstitute(');
 const rotate=slice('    function rotationRoster()', '    function rotateBowler(');
 const legal=slice('    function legalRollKeys(', '    function refreshDetailsControls(');
 const next=slice('    function nextActiveDetailsInput()', '    function revealActiveDetailsFrame(');
 const prior=slice('    function priorGameRowHtml(', '    function restoreDetailsThrowFocus(');
 let cells=[];
 const context=vm.createContext({scoreBowlers:[],activeScoreMatchType:'M',savedBlindMap:{},detailsInputsInEntryOrder:()=>cells,
  escapeHtml:v=>String(v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')});
 vm.runInContext(apply+rotate+legal+next+prior+outgoing,context);
 const lineup=[{BowlerId:1,FullName:'Don Bedner',TeamId:3},{BowlerId:2,FullName:'Paula Bedner',TeamId:3}];
 context.scoreBowlers=context.applyMatchSubstitutes(lineup,[{OriginalBowlerId:1,SubstituteBowlerId:9,FullName:'Sub One'}]);
 same(context.scoreBowlers.map(x=>[x.BowlerId,x.OriginalBowlerId,x.TeamId,x.FullName,x.IsSubstitute]),[[9,1,3,'Sub One',true],[2,2,3,'Paula Bedner',false]]);
 same(context.rotationRoster().map(x=>x.BowlerId),[9,2]);
 same(context.applyMatchSubstitutes(lineup,[]).map(x=>x.BowlerId),[1,2]);
 Object.assign(context,{scoreGameCount:3,savedBlindMap:{'9':'B'},persistedBlindMap:{'9':'B'},savedScoreMap:{'1:9':'','2:9':'0','3:9':'125'},persistedScoreMap:{'1:9':'199','3:9':'125'},readFrameDetails:(id,game)=>game===1?{total:'180'}:{}});
 let retained=context.collectOutgoingScores({BowlerId:9,FullName:'Sub One'});
 same(retained.map(x=>[x.BowlerId,x.GameNbr,x.Score,x.Blind]),[[9,2,0,'B']]);
 context.savedScoreMap['2:9']='999';assert.throws(()=>context.collectOutgoingScores({BowlerId:9,FullName:'Sub One'}),/invalid score/);n++;
 context.savedScoreMap={'1:9':'','2:9':'','3:9':''};context.persistedScoreMap={};context.readFrameDetails=(id,game)=>game===1?{total:'180',rolls:{1:['X']}}:{};
 retained=context.collectOutgoingScores({BowlerId:9,FullName:'Sub One'});
 same(retained.map(x=>[x.BowlerId,x.GameNbr,x.Score]),[[9,1,180]]);
 check(retained[0].Details.rolls[1][0]==='X');

 function focus(rolls){
  cells=Array.from({length:10},(_,i)=>Array.from({length:i===9?3:2},(_,j)=>({dataset:{frameRoll:String(i+1),rollIndex:String(j)},value:rolls[i+1]?.[j]||''}))).flat();
  const v=context.nextActiveDetailsInput();return [Number(v.dataset.frameRoll),Number(v.dataset.rollIndex)+1];
 }
 same(focus({}),[1,1]);same(focus({1:['X']}),[2,1]);same(focus({3:['8']}),[3,2]);same(focus({4:['5','/']}),[5,1]);
 same(focus({9:['X']}),[10,1]);same(focus({10:['X']}),[10,2]);same(focus({10:['X','X']}),[10,3]);
 same(focus({10:['8','/']}),[10,3]);same(focus({10:['8','1']}),[10,2]);same(focus({10:['X','X','X']}),[10,3]);
 const row=context.priorGameRowHtml(1,{scores:{1:0,2:21,10:180},total:180});
 check((row.match(/<input readonly tabindex="-1"/g)||[]).length===11);
 check(row.includes('Game 1 frame 1 score" value="0"'));check(row.includes('Game 1 total" value="180"'));check(!row.includes('data-frame-roll'));check(!row.includes('data-frame-score'));
 // Exercise prior game selection and race handling with an isolated DOM adapter.
 const insertions=[];const tbody={isConnected:true,querySelectorAll:()=>[],insertAdjacentHTML:(where,html)=>insertions.push(html)};
 Object.assign(context,{document:{querySelector:()=>tbody},priorRowsToken:0,detailsRenderToken:1,priorScoreToggle:{checked:true},scoreDetailsGame:1,detailsLoading:false,scoreDetailsBowler:{BowlerId:9},activeScoreMatch:3,currentEntity:'ScoreDetails',savedScoreMap:{'1:9':'180','2:9':'150'},readFrameDetailsFromDatabase:async(id,game)=>({scores:{1:game*10,10:game===1?180:150}})});
 await context.renderPriorGameScores();same(insertions,[]);
 context.scoreDetailsGame=2;await context.renderPriorGameScores();check(insertions.at(-1).includes('data-prior-game="1"'));check(!insertions.at(-1).includes('data-prior-game="2"'));
 context.scoreDetailsGame=3;await context.renderPriorGameScores();check(insertions.at(-1).includes('data-prior-game="1"')&&insertions.at(-1).includes('data-prior-game="2"'));
 context.priorScoreToggle.checked=false;const count=insertions.length;await context.renderPriorGameScores();check(insertions.length===count);
 check(html.includes('bowling-show-prior-game-scores'));check(html.includes('Show prior game scores'));check(html.includes('data-substitute-slot'));
 console.log('Total assertions including focus, prior game rendering, lineup:',n);
}
async function pinUITests(){
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const part=html.slice(html.indexOf('    var pinEntry=null;'),html.indexOf('    function capturePinRolls()'));
 const nodes=new Map(), views=[0,1,2].map(i=>makeNode('view'+i));
 views.forEach((v,i)=>v.dataset.pinView=String(i));
 function makeNode(id=''){
  const obj={id,children:[],dataset:{},style:{},className:'',disabled:false,isConnected:true,handlers:{},attrs:{},
   focus(){},classList:{toggle(){},add(){},remove(){}},
   setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.handlers[k]=fn;},
   append(...items){this.children.push(...items);},closest(sel){return sel==='[data-pin]'&&this.dataset.pin?this:null;}};
  Object.defineProperty(obj,'innerHTML',{set(v){this.children=[];},get(){return '';}});
  return obj;
 }
 const el=id=>{if(!nodes.has(id))nodes.set(id,makeNode(id));return nodes.get(id);};
 const board=el('pinBoard'), nav=el('nav'), selected=[], calls=[], local=new Map();
 const document={body:el('body'),getElementById:el,querySelector:s=>s==='.menu-bar'?nav:null,querySelectorAll:s=>s==='[data-pin-view]'?views:[],createElement:()=>makeNode()};
 const input={value:'',isConnected:true},cells=[input,{value:''}];
 const ctx=vm.createContext({document,localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v)},detailsLoading:false,bowlerAdvanceTimer:null,currentEntity:'ScoreDetails',detailsRenderToken:1,
  scoreDetailsBowler:{FullName:'Test Bowler'},scoreDetailsGame:2,settingsButton:el('gear'),scoreDetailsScreen:el('scoreDetailsScreen'),
  rollContext:()=>({frame:6,index:0,cells,keys:['X','-','1','2','3','4','5','6','7','8','9']}),
  markIdentity:()=>({MatchId:3,BowlerId:9,GameNbr:2}),closeMenu(){},selectDetailsInput:i=>selected.push(i),renderFrameDetails(){throw Error('Unexpected render');},
  enterDetailsKey:symbol=>selected.push(symbol),showAppConfirm(){throw Error('Unexpected confirmation');},
  dbCall:async(type,payload)=>{calls.push([type,payload]);if(type==='getPinEntryContext')return {AvailableMask:1023,FreshRack:true,ExistingMask:null};if(type==='savePinDetails')return {Symbol:'2'};throw Error(type);}
 });
 vm.runInContext(part,ctx);
 const button=pin=>board.children.flatMap(r=>r.children).find(b=>b.dataset.pin===String(pin));
 const click=pin=>board.handlers.click({target:button(pin)});
 await ctx.openPinDetails(input);check(ctx.currentEntity==='PinDetails');check(nav.inert);check(el('gear').disabled);
 same(board.children.map(r=>r.children.map(b=>Number(b.dataset.pin))),[[7,8,9,10],[4,5,6],[2,3],[1]]);
 check(el('pinDetailsTitle').textContent==='Pin Details - Test Bowler');check(el('pinThrowContext').textContent==='Game 2 · Frame 6 · Ball 1');
 click(1);click(10);check(el('pinDownCount').textContent==='Knocked down: 2');check(button(10).attrs['aria-pressed']==='true');
 ctx.changePinView(0);check(board.dataset.view==='top');check(button(1).attrs['aria-pressed']==='true');ctx.changePinView(2);check(board.dataset.view==='lane');check(local.get('bowling-pin-view')==='2');
 click(10);check(el('pinDownCount').textContent==='Knocked down: 1');
 el('cancelPinDetails').handlers.click();check(ctx.currentEntity==='ScoreDetails');check(!nav.inert);check(!el('gear').disabled);
 check(calls.filter(c=>c[0]==='savePinDetails').length===0);check(input.value==='');
 check(selected.at(-1)===input);
 await ctx.openPinDetails(input);click(2);click(4);await ctx.saveSelectedPins();
 check(calls.at(-1)[0]==='savePinDetails');check(calls.at(-1)[1].PinsDownMask===10);
 same(selected.slice(-2),[input,'2']);check(ctx.currentEntity==='ScoreDetails');
 ctx.dbCall=async()=>({AvailableMask:512,FreshRack:false,ExistingMask:512});
 await ctx.openPinDetails(input);check(button(1).disabled);check(!button(10).disabled);check(el('pinReturnSymbol').textContent==='Throw: /');click(1);check(el('pinDownCount').textContent==='Knocked down: 1');
 click(10);check(el('pinReturnSymbol').textContent==='Throw: -');el('cancelPinDetails').handlers.click();
 check(html.includes('data-pad-key="PIN" class="key-action">Pin<br>Details'));check(!html.includes('data-pad-key="BACK"'));
 for(const v of ['top','high','lane'])for(const state of ['up','down'])check(fs.statSync(path.join(root,'images','pin-'+v+'-'+state+'.png')).size>0);
 console.log('Total assertions including interactive Pin Details DOM adapter:',n);
}
(async()=>{await cacheTests();await dbTests();uiOrderTests();await uiNewTests();await pinUITests();})().catch(e=>{console.error(e);process.exitCode=1});
