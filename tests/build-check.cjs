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
 const current=prefix+'b1v77', old=prefix+'b1v76';
 const foreign=['bowling-b1v76','usage-pwa:'+encodeURIComponent(base+'/usage/')+':b1v24','uno-pwa:'+encodeURIComponent(base+'/uno/')+':b1v32','bowling-pwa:'+encodeURIComponent(base+'/other-bowling/')+':b1v76',prefix+'notes'];
 const store=new Map([old,...foreign].map(k=>[k,new Map([[scope+'index.html','foreign:'+k]])]));
 const logs={opened:[],deleted:[],requests:[],claimed:0,skip:0};
 let offline=false, revision='77', shouldRedirect=false;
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
 revision='fresh';const nav=await dispatch(scope+'?test=77');check(nav.body.startsWith('fresh:'));check(store.get(current).get(scope).body.startsWith('fresh:'));
 const worker=await dispatch(scope+'sqlite-worker.js?v=b1v77');check(worker.body.startsWith('fresh:'));check(logs.requests.at(-1)[1]==='no-store');
 shouldRedirect=true;const redirect=await dispatch(scope+'index.html?redirect');check(redirect.redirected);check(store.get(current).get(scope+'index.html').body.startsWith('77:'));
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
 const baseline=fs.readFileSync(path.resolve(process.argv[2] || '../old/sqlite-worker.js'),'utf8');
 const prior=await worker(raw,baseline);await prior('init');
 raw.exec(`INSERT INTO Lanes(LaneId,Name,"Order") VALUES(1,'Test Lanes',1);
 INSERT INTO Leagues(LeagueId,LeagueName,Location) VALUES(1,'Test League',1);
 INSERT INTO Bowlers(BowlerId,FirstName,LastName) VALUES(1,'Don','Bedner'),(2,'Paula','Bedner'),(3,'Rick','Lester'),(4,'Linda','Lester');
 INSERT INTO Teams(TeamId,Name,LeagueId,TeamType) VALUES(1,'Practice team',1,'P'),(2,'__SYSTEM_NO_OPPONENT__',1,'P'),(3,'Match team',1,'M'),(4,'Opponent',1,'M');
 INSERT INTO TeamMembers(TeamId,BowlerId,"Order") VALUES(1,1,1),(1,2,2),(1,3,3),(1,4,4);
 INSERT INTO Matches(MatchId,Location,LeagueId,Date,OurTeamId,OppoTeamId,MatchType) VALUES(1,1,1,'2026-12-24',1,2,'P'),(2,1,1,'2026-12-25',1,2,'P'),(3,1,1,'2026-12-26',3,4,'M');
 INSERT INTO Scores(ScoreId,MatchId,GameNbr,BowlerId,Score,Blind) VALUES(1,1,1,1,150,NULL),(2,1,1,2,120,'B');
 INSERT INTO ScoreFrameDetails(ScoreId,FrameNumber,Ball1,Ball2,FrameScore) VALUES(1,1,'9','/',15);
 INSERT INTO ThrowMarks(MatchId,BowlerId,GameNbr,FrameNumber,BallNumber,Mark) VALUES(1,1,1,1,1,'seven-pin');`);
 const before=await prior('exportDatabase');
 const call=await worker(raw,current);await call('init');
 let exported=await call('exportDatabase');
 same(exported.tables.slice(0,9),before.tables,'migration preserves all original rows');
 same(exported.tables[9].rows,[]);
 const entries=[{BowlerId:1,PlayOrder:3},{BowlerId:2,PlayOrder:4},{BowlerId:3,PlayOrder:1},{BowlerId:4,PlayOrder:2}];
 await call('savePracticePlayOrder',{MatchId:1,Entries:entries});
 const sorted=entries.slice().sort((a,b)=>a.PlayOrder-b.PlayOrder);
 same(await call('getPracticePlayOrder',{MatchId:1}),sorted);
 same(await call('getPracticePlayOrder',{MatchId:2}),[]);
 for(const invalid of [entries.map(e=>({...e,PlayOrder:1})),entries.slice(0,3),entries.map((e,i)=>i===0?{...e,BowlerId:99}:e),entries.map((e,i)=>i===0?{...e,PlayOrder:9}:e)])await call('savePracticePlayOrder',{MatchId:1,Entries:invalid},false);
 await call('savePracticePlayOrder',{MatchId:3,Entries:entries},false);
 same(await call('getPracticePlayOrder',{MatchId:1}),sorted);
 const reopen=await worker(raw,current);await reopen('init');same(await reopen('getPracticePlayOrder',{MatchId:1}),sorted);
 exported=await reopen('exportDatabase');same(exported.tables.slice(0,9),before.tables);
 await reopen('importDatabase',before);same(await reopen('getPracticePlayOrder',{MatchId:1}),[]);
 const eight={...before,tables:before.tables.filter(t=>t.name!=='ThrowMarks')};
 await reopen('importDatabase',eight);same((await reopen('exportDatabase')).tables[8].rows,[]);
 await reopen('importDatabase',exported);same(await reopen('getPracticePlayOrder',{MatchId:1}),sorted);
 same((await reopen('exportDatabase')).tables,exported.tables);
 const corrupted=JSON.parse(JSON.stringify(exported));corrupted.tables[9].rows[0].BowlerId=999;await reopen('importDatabase',corrupted,false);
 same((await reopen('exportDatabase')).tables,exported.tables);
 await reopen('deleteMatch',{MatchId:1});same(await reopen('getPracticePlayOrder',{MatchId:1}),[]);
 check(raw.prepare('SELECT COUNT(*) AS n FROM PracticePlayOrder').get().n===0);check(raw.prepare('SELECT COUNT(*) AS n FROM Matches').get().n===2);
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
 check(html.includes('sqlite-worker.js?v=b1v77'));
 check(html.includes('class="version">b1v77'));
 console.log('Combined assertions (cache + real SQLite + extracted UI order functions):',n);
}
(async()=>{await cacheTests();await dbTests();uiOrderTests();})().catch(e=>{console.error(e);process.exitCode=1});
