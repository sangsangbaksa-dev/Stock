import test from 'node:test';import assert from 'node:assert/strict';
import {readSiteFile,recordAge} from '../public/site-data.js';import {desktopState} from '../public/desktop.js';
import {krxCircuit} from '../public/krx-circuit.js';import {portfolioXray} from '../public/krx-xray.js';import {engineGates} from '../public/upgrade.js';import {missingCompletedKrxClose,isKrxValuationMark,lastCompletedKrxSession,nextKrxSessionClose,adjacentKrxSessions} from '../public/krx-sessions.js';
import {riskBoard,dayChange,periodReturn} from '../public/site-risk.js';import {dayGrid} from '../public/krx-day-grid.js';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';
const A='900001',at=(d,t)=>d+'T'+t+':00+09:00',regular={open:'09:00',close:'15:30'},later={open:'10:00',close:'15:30'};
function fixture(extra=null,now=at('2027-01-04','09:45')){
 const calendar={'2026-12-29':regular,'2026-12-30':regular},quote=close=>({open:10000,close,openVolume:100000,halted:false,corporateAction:false});
 const frames=['2026-12-29','2026-12-30'].map(d=>({at:at(d,'15:00'),quotes:{[A]:quote(10000)}}));
 if(extra){calendar[extra.day]=extra.session;frames.push({at:at(extra.day,extra.open),quotes:{[A]:quote(extra.price??20000)}});}
 return {version:1,market:'KRX',state:'complete',checkedAt:now,rows:[{symbol:A,route:'skip',sector:'가상',currentBps:1000,quoteAt:now}],comparison:{symbols:[A],initialWeights:{[A]:1000},initialKrw:1000000,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0},participationBps:100,calendar,frames}};
}
function results(raw,now){const v=readSiteFile(raw,{now}),st=desktopState(raw),account=st.comparison.strategies.ai,calendar=st.comparison.valuationCalendar,c=krxCircuit(account.history,undefined,{initialCapital:v.capital,calendar}),x=portfolioXray(account,{capital:v.capital,now,circuit:c,routing:st.snapshot.publication.routing,calendar});return {v,x,c,account,calendar,age:recordAge(v,now),engine:engineGates({history:v.history,initialCapital:v.capital,now,calendar}).list[0]};}
test('explicit holiday, weekend and known preopening frames cannot turn into current equity',()=>{
 for(const [day,open,stamp,now] of [['2026-12-31','15:00','15:30','16:00'],['2027-01-02','09:00','09:30','12:00'],['2027-01-04','09:00','09:30','09:45']]){
  const raw=fixture({day,open,session:regular},at(day,now));
  assert.throws(()=>readSiteFile(raw,{now:Date.parse(at(day,now))}),/거래일|개장/);
  assert.equal(missingCompletedKrxClose(at(day,stamp),Date.parse(at(day,now))),true);assert.equal(isKrxValuationMark(at(day,stamp)),false);
  const c=raw.comparison,cli={...c,source:'synthetic known session test',snapshots:[{observedAt:at('2026-12-29','14:59'),universeAsOf:at('2026-12-29','14:50'),holdings:[{symbol:A,sector:'가상 업종',paperBps:800}]}],frames:c.frames.map(f=>({...f,closeAt:new Date(Date.parse(f.at)+1800000).toISOString()}))};
  assert.throws(()=>replayKrxBasket(cli),/거래일|개장/);
 }
 const now=Date.parse(at('2027-01-04','09:45')),good=results(fixture(),now);
 assert.equal(good.v.equity,1000000);assert.equal(good.age.stale,false);assert.equal(good.x.worst,'ok');assert.equal(good.engine.state,'ok');
 const intraday=results(fixture({day:'2027-01-04',open:'10:00',session:later,price:10100},at('2027-01-04','10:45')),Date.parse(at('2027-01-04','10:45')));
 assert.equal(intraday.age.stale,false);assert.equal(intraday.engine.state,'ok');assert.equal(intraday.x.worst,'ok');
 assert.equal(missingCompletedKrxClose(at('2027-01-04','10:30'),Date.parse(at('2027-01-04','15:31'))),true);
});
test('checkedAt alone is not valuation age; invalid latest raw mark cannot fall back to a normal circuit',()=>{
 const now=Date.parse(at('2027-01-04','09:45')),raw=fixture();delete raw.comparison;
 const view=readSiteFile(raw,{now});assert.equal(view.valued,false);assert.equal(recordAge(view,now),null);
 const history=[{t:at('2026-12-29','15:30'),value:100},{t:at('2026-12-30','15:30'),value:100},{t:at('2027-01-04','09:30'),value:110}];
 const c=krxCircuit(history,undefined,{initialCapital:100});assert.equal(c.state,'unknown');assert.equal(c.release,null);
 assert.equal(engineGates({history:history.map(x=>({t:x.t,v:x.value})),initialCapital:100,now}).list[0].state,'unknown');
});
function exceptionFixture({close,latestOpen,now,day='2025-12-02',open='10:00',closedDay=false}){
 const raw=fixture(null,at(day,now)),quote=price=>({open:10000,close:price,openVolume:100000,halted:false,corporateAction:false});
 const first='2025-12-01';raw.comparison.initialWeights={[A]:800};raw.rows[0].currentBps=800;raw.comparison.calendar={[first]:regular,...(closedDay?{'2025-12-02':null}:{}),[day]:{open,close}};
 raw.comparison.frames=[{at:at(first,'15:00'),quotes:{[A]:quote(10000)}},{at:at(day,latestOpen),quotes:{[A]:quote(11000)}}];return raw;
}
test('valid declared exceptional closes remain aligned across browser reports, replay and risk checks',()=>{
 for(const args of [{close:'13:00',latestOpen:'12:30',now:'16:00'},{close:'16:30',latestOpen:'16:00',now:'16:45'},{close:'15:30',open:'09:00',latestOpen:'15:00',now:'16:00'},{close:'13:00',latestOpen:'12:30',now:'16:00',day:'2025-12-03',closedDay:true}]){
  const raw=exceptionFixture(args),now=Date.parse(raw.checkedAt),r=results(raw,now),day=args.day||'2025-12-02',expectedMark=new Date(at(day,args.close)).toISOString();
  assert.equal(r.v.valuationAt,expectedMark);assert.equal(r.v.equity,1008000);assert.equal(r.v.valuationGap,false);assert.deepEqual(r.calendar,raw.comparison.calendar);
  assert.equal(r.age.stale,false);assert.equal(r.age.invalidMark,undefined);assert.equal(r.c.state,'normal');assert.equal(r.engine.state,'ok');assert.equal(r.x.worst,'ok');
  assert.equal(lastCompletedKrxSession(now,r.calendar),day);assert.equal(riskBoard(r.v).pendingClose,false);assert.equal(riskBoard(r.v).missingDays,0);assert.equal(dayChange(r.v).pnl,8000);assert.equal(periodReturn(r.v).gapped,false);
  const grid=dayGrid(r.account.history,0,r.calendar);assert.equal(grid.missingCloses,0);assert.equal(grid.missingPrevious,0);
  const c=raw.comparison,cli={...c,source:'synthetic explicit session',snapshots:[{observedAt:at('2025-12-01','14:59'),universeAsOf:at('2025-12-01','14:50'),holdings:[{symbol:A,sector:'가상',paperBps:800}]}],frames:c.frames.map(f=>({...f,closeAt:new Date(Date.parse(f.at)+1800000).toISOString()}))};assert.equal(replayKrxBasket(cli).latestAligned.strategyKrw,r.v.equity);
  assert.equal(nextKrxSessionClose(Date.parse(at(day,'11:00')),r.calendar),Date.parse(at(day,args.close)));
 }
 const intraday=exceptionFixture({close:'16:30',latestOpen:'10:00',now:'10:45'}),r=results(intraday,Date.parse(intraday.checkedAt));assert.equal(r.age.stale,false);assert.equal(riskBoard(r.v).pendingClose,true);
 assert.equal(adjacentKrxSessions('2025-12-01','2025-12-03',{'2025-12-02':null}),true);
 assert.equal(isKrxValuationMark(at('2027-01-04','09:30'),{'2027-01-04':regular}),false);
 assert.equal(isKrxValuationMark(at('2026-12-31','15:30'),{'2026-12-31':regular}),false);
 const malformed=exceptionFixture({close:'13:00',latestOpen:'12:30',now:'16:00'});malformed.comparison.calendar['2025-12-03']={open:'xx',close:'13:00'};assert.throws(()=>readSiteFile(malformed,{now:Date.parse(malformed.checkedAt)}),/시간표/);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('home and X-ray reject closed or pre-open synthetic marks without replacing verified prior valuation',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),{readFile}=await import('node:fs/promises');
 const b=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>b.close());
 const c=await b.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'}),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await c.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
  let f=u.pathname;if(f==='/')f=u.searchParams.has('view')?'/index.html':'/home.html';if(f==='/api/market')return r.fulfill({status:200,json:{state:'off',reason:'keys'}});
  if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();
  const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'},body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:types[f.split('.').at(-1)]}):r.fulfill({status:404,body:'missing'});
 });
 const file=raw=>({name:'synthetic-close.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 const now=at('2027-01-04','09:45');await p.clock.install({time:new Date(now)});await p.goto('https://desk.test/');
 await p.locator('#site-file').setInputFiles(file(fixture()));await p.waitForFunction(()=>document.querySelector('#site-chip')?.dataset.source==='file');
 assert.match(await p.locator('#k-equity').innerText(),/1,000,000/);assert.equal(await p.locator('#h-risk-alert').isHidden(),true);
 for(const [day,open] of [['2026-12-31','15:00'],['2027-01-02','09:00'],['2027-01-04','09:00']]){
   await p.locator('#site-file').setInputFiles(file(fixture({day,open,session:regular},now)));
   await p.waitForFunction(day=>document.querySelector('#site-note')?.textContent.includes(day),day);
   assert.match(await p.locator('#site-note').innerText(),/개장|휴장/);assert.match(await p.locator('#k-equity').innerText(),/1,000,000/);
 }
 await p.goto('https://desk.test/?view=portfolio');await p.locator('#desktop-file').setInputFiles(file(fixture()));await p.waitForFunction(()=>document.querySelector('#xray-flags').textContent.includes('모든 보유 시세 확인'));
 await p.locator('#desktop-file').setInputFiles(file(fixture({day:'2027-01-04',open:'09:00',session:regular},now)));
 await p.waitForFunction(()=>document.querySelector('#import-feedback')?.textContent.includes('개장'));
 assert.match(await p.locator('#equity').textContent(),/1,000,000/);assert.equal(await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).getAttribute('data-state'),'ok');
 for(const [close,latestOpen,now] of [['13:00','12:30','16:00'],['16:30','16:00','16:45']]){
   const raw=exceptionFixture({close,latestOpen,now});await p.clock.setSystemTime(new Date(raw.checkedAt));await p.goto('https://desk.test/');
   await p.locator('#site-file').setInputFiles(file(raw));await p.waitForFunction(()=>document.querySelector('#site-note')?.textContent.includes('파일에 입력된 거래일'));
   assert.match(await p.locator('#k-equity').innerText(),/1,008,000/);assert.equal(await p.locator('#h-risk-alert').isHidden(),true);
   assert.doesNotMatch(await p.locator('#site-note').innerText(),/마감 평가 미확인|정규장 범위/);
   await p.goto('https://desk.test/?view=portfolio');await p.locator('#desktop-file').setInputFiles(file(raw));await p.waitForFunction(()=>document.querySelector('#equity')?.textContent.includes('1,008,000'));
   assert.equal(await p.locator('#xray-flags li').filter({hasText:'평가 시세'}).getAttribute('data-state'),'ok');
   assert.equal(await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).getAttribute('data-state'),'ok');
 }
 assert.deepEqual(errors,[]);await c.close();
});
