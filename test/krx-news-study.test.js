import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {studyKrxDisclosures} from '../lib/krx-news-study.js';
import {disclosureStudySummary} from '../public/research-evidence.js';

const day='2026-11-06', asOf=Date.parse('2026-12-09T14:00:00Z');
const makeAlert=(serial,changes={})=>{
  const filingId='20261106'+String(serial).padStart(6,'0');
  return {filingId,corpCode:'00123456',symbol:'005930',publishedDate:day,
    firstSeenAt:'2026-11-06T06:05:00Z',priceStatus:'unconfirmed',modelEligible:false,
    title:'회생절차개시신청',category:'continuity',
    url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId,...changes};
};
const diary=alerts=>({version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',
  day,complete:true,checkedAt:'2026-11-06T10:00:00Z',hasPublicationTime:false,alerts,currentMaterial:[makeAlert(99)]});
const quote=(open=100,close=105,extras={})=>({open,close,halted:false,corporateAction:false,...extras});
const priceFile=()=>{
  const file={calendar:{},sessions:[],source:'합성 가격 자료',inputKind:'synthetic'};
  for(let i=6;i<=45;i++){
    const d=new Date(Date.UTC(2026,10,i)),date=d.toISOString().slice(0,10);
    if([0,6].includes(d.getUTCDay())||i===9)file.calendar[date]=null;
    else{
      file.calendar[date]={open:'09:00',close:'15:30'};
      file.sessions.push({date,quotes:{'005930':quote(i===6?50:100,i===6?1000:105)}});
    }
  }
  return file;
};
const study=(alerts,prices=priceFile())=>studyKrxDisclosures(diary(alerts),prices,{asOf});

test('completed historical disclosure horizons with a missing calendar tail are unavailable, not pending',async()=>{
 const {knownKrxObservationHorizonClose}=await import('../public/krx-sessions.js');
 const regular={open:'09:00',close:'15:30'},short={inputKind:'historical-unverified',source:'synthetic known calendar',calendar:{[day]:regular,'2026-11-07':null,'2026-11-08':null,'2026-11-09':regular},sessions:[{date:day,quotes:{'005930':quote()}},{date:'2026-11-09',quotes:{'005930':quote()}}]};
 const early=studyKrxDisclosures(diary([makeAlert(1)]),short,{asOf:Date.parse('2026-11-09T07:00:00Z')});
 assert.equal(early.events[0].outcomes[1].status,'scored');assert.equal(early.events[0].outcomes[5].status,'pending');assert.equal(early.events[0].outcomes[20].status,'pending');assert.ok(disclosureStudySummary(early,{now:asOf}));
 const late=studyKrxDisclosures(diary([makeAlert(1)]),short,{asOf});
 for(const h of [5,20]){assert.deepEqual(late.events[0].outcomes[h],{status:'unavailable',entryDay:'2026-11-09',exitDay:null,grossBps:null,reason:'calendar-ends'});assert.equal(late.coverage[h].pending,0);assert.equal(late.coverage[h].unavailable,1);}
 assert.ok(disclosureStudySummary(late,{now:asOf}));const forged={...early,evaluatedAt:late.evaluatedAt};assert.equal(disclosureStudySummary(forged,{now:asOf}),null);
 assert.equal(new Date(knownKrxObservationHorizonClose('2026-11-07',5)).toISOString(),'2026-11-13T06:30:00.000Z');
 assert.equal(knownKrxObservationHorizonClose('2027-12-31',20),null);
});
test('only persisted alerts count, never the baseline nor release-day returns',()=>{
  const report=study([makeAlert(1)]);
  const [e]=report.events;
  assert.equal(e.firstSeenAt,'2026-11-06T06:05:00.000Z');
  assert.equal(e.outcomes[1].entryDay,'2026-11-10');
  assert.equal(e.outcomes[1].exitDay,'2026-11-10');
  assert.ok(Math.abs(e.outcomes[1].grossBps-500)<1e-8);
  assert.equal(e.outcomes[5].exitDay,'2026-11-16');
  assert.equal(e.outcomes[20].exitDay,'2026-12-07');
  assert.equal(report.byCategory.continuity[1].scored,1);
  assert.equal(study([]).events.length,0);
});

test('strict metadata, contradictory receipt and issuer mappings never bind an invented symbol',()=>{
  const primary=makeAlert(1), duplicate={...primary,firstSeenAt:'2026-11-06T15:05:00+09:00'};
  const inputs=[primary,duplicate,makeAlert(2),makeAlert(2,{symbol:'000660'}),
    makeAlert(3,{firstSeenAt:'2026-11-06T15:05:00Z'}),makeAlert(4,{url:'https://example.com'}),makeAlert(5,{corpCode:'00999999',symbol:'000660'})];
  const report=study(inputs);
  assert.equal(report.counts.exactDuplicates,1);
  assert.deepEqual(report.events.map(e=>e.filingId),[primary.filingId,makeAlert(5).filingId]);
  assert.equal(report.quarantine.find(q=>q.filingId===makeAlert(2).filingId).reason,'conflicting-receipt');
  assert.equal(report.counts.quarantined,4);
  assert.ok(disclosureStudySummary(report));
  assert.deepEqual(study([...inputs].reverse()),report);
  assert.equal(study([primary,makeAlert(6,{corpCode:'00000666'})]).counts.quarantined,2);
});

test('later same-issuer headlines and corrections are visible without inflating coverage',()=>{
  const report=study([makeAlert(3,{title:'[기재정정] 회생절차개시신청'}),makeAlert(2),makeAlert(1)]);
  assert.deepEqual(report.events.map(e=>e.status),['study','same-issuer-category','revision']);
  assert.deepEqual(report.coverage[1],{events:3,scored:1,pending:0,unavailable:0,excluded:2});
});

test('missing price, pending periods and unverified calendar are not replaced by later observations',()=>{
  const prices=priceFile();
  const missing=prices.sessions.find(x=>x.date==='2026-11-12');
  delete missing.quotes['005930'];
  let e=study([makeAlert(1)],prices).events[0];
  assert.equal(e.outcomes[1].status,'scored');
  assert.equal(e.outcomes[5].exitDay,'2026-11-16');
  assert.equal(e.outcomes[5].reason,'missing-price-or-status');
  assert.equal(e.outcomes[5].grossBps,null);
  missing.quotes['005930']=quote(100,100,{corporateAction:true});
  assert.equal(study([makeAlert(1)],prices).events[0].outcomes[5].reason,'corporate-action');
  missing.quotes['005930']=quote(100,100,{halted:true});
  assert.equal(study([makeAlert(1)],prices).events[0].outcomes[5].reason,'halted');
  prices.inputKind='historical-unverified';
  // The synthetic fixture deliberately skips Nov 9; the historical parser must use the known open day.
  prices.calendar['2026-11-09']={open:'09:00',close:'15:30'};prices.sessions.push({date:'2026-11-09',quotes:{'005930':quote()}});prices.sessions.sort((a,b)=>a.date.localeCompare(b.date));
  prices.sessions=prices.sessions.filter(x=>x.date<='2026-11-11');
  e=studyKrxDisclosures(diary([makeAlert(1)]),prices,{asOf:Date.parse('2026-11-11T07:00:00Z')}).events[0];
  assert.equal(e.outcomes[5].reason,'horizon-not-closed');
  delete prices.calendar['2026-11-09'];prices.sessions=prices.sessions.filter(x=>x.date!=='2026-11-09');
  e=study([makeAlert(1)],prices).events[0];
  assert.equal(e.outcomes[1].reason,'calendar-gap');
  assert.equal(e.outcomes[1].entryDay,null);
});

test('future prices cannot change observed cohort, provenance, or an elapsed 1-day outcome',()=>{
  const prices=priceFile();
  const before=study([makeAlert(1)],prices);
  for(const row of prices.sessions.filter(r=>r.date>'2026-11-10'))row.quotes['005930']=quote(90,500);
  const after=study([makeAlert(1)],prices);
  assert.deepEqual(before.counts,after.counts);
  assert.deepEqual(before.events[0].outcomes[1],after.events[0].outcomes[1]);
  assert.notEqual(before.events[0].outcomes[5].grossBps,after.events[0].outcomes[5].grossBps);
});

test('CLI accepts exactly two local files and runs with fetch disabled',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'market-desk-disclosure-study-'));
  try{
    const dia=join(tmp,'diary.json'), prices=join(tmp,'prices.json'), guard=join(tmp,'no-network.mjs');
    await Promise.all([
      writeFile(dia,JSON.stringify(diary([makeAlert(1)]))),
      writeFile(prices,JSON.stringify(priceFile())),
      writeFile(guard,"globalThis.fetch=()=>{throw Error('external fetch not allowed');};\n"),
    ]);
    const script=fileURLToPath(new URL('../scripts/krx-news-study.mjs',import.meta.url));
    const output=execFileSync(process.execPath,['--import',pathToFileURL(guard).href,script,dia,prices],{encoding:'utf8'});
    assert.equal(JSON.parse(output).kind,'krx-disclosure-study-v1');
  }finally{await rm(tmp,{force:true,recursive:true});}
});

const viewReport=()=>{
  const totals={events:1,scored:1,pending:0,unavailable:0,excluded:0};
  return {kind:'krx-disclosure-study-v1',observationDay:'2026-12-01',inputKind:'synthetic',counts:{input:2,events:1,exactDuplicates:1,quarantined:0},
    coverage:{1:{...totals},5:{...totals},20:{...totals}},byCategory:{earnings:{1:{...totals},5:{...totals},20:{...totals}}},
    events:[{symbol:'00A001',category:'earnings',title:'가상 공시',outcomes:{1:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-02',grossBps:50},5:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-08',grossBps:75},20:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-29',grossBps:100}}}]};
};
test('disclosure viewer keeps valid alphanumeric codes and refuses contradictory report metadata',()=>{
  assert.equal(disclosureStudySummary(viewReport()).events[0]?.symbol,'00A001');
  for(const edit of [x=>x.observationDay='2026-02-30',x=>x.inputKind='live',x=>x.counts.quarantined=2,x=>{x.coverage[1].scored=0;x.coverage[1].pending=1;}]){
    const x=viewReport();edit(x);assert.equal(disclosureStudySummary(x),null);
  }
});
test('unverified report never displays same-day or impossible-date result as an observed return',()=>{
  for(const edit of [x=>x.entryDay='2026-12-01',x=>x.entryDay='2026-02-30',x=>x.exitDay='2026-12-03',x=>x.grossBps=-10001]){
    const x=viewReport();x.events[0].symbol='005930';edit(x.events[0].outcomes[1]);const view=disclosureStudySummary(x);
    assert.ok(view===null||view.events[0].grossBps===null);
  }
});


test('the actual report generator and viewer agree on classified and quarantined events',()=>{
  const r=study([makeAlert(1),makeAlert(1),makeAlert(2,{title:'[기재정정] 회생절차개시신청'}),makeAlert(3,{url:'https://example.com'})]);
  const view=disclosureStudySummary(r);assert.ok(view);assert.deepEqual(view.counts,r.counts);assert.equal(view.events.length,r.events.length);
});


test('disclosure viewer validates every horizon and category against actual event outcomes',()=>{
  const make=()=>viewReport();
  for(const edit of [
    x=>delete x.events[0].outcomes[5],
    x=>{x.events[0].outcomes[5]={status:'pending',entryDay:'2026-12-02',exitDay:null,grossBps:null}},
    x=>{x.events[0].outcomes[20].exitDay='2026-12-02'},
    x=>{x.events[0].outcomes[20].grossBps=-10001},
    x=>{x.byCategory.wrong=x.byCategory.earnings;delete x.byCategory.earnings},
    x=>{x.byCategory.earnings[20].scored=0;x.byCategory.earnings[20].pending=1},
    x=>{x.counts.input++},
  ]){const x=make();edit(x);assert.equal(disclosureStudySummary(x),null);}
  const x=make();delete x.byCategory;
  assert.deepEqual(disclosureStudySummary(x).categories,[{name:'earnings',events:1,scored:1}]);
});

test('distinct blocked receipts account for all quarantined input rows without inflating unique diagnostics',()=>{
 const a=makeAlert(1),b=makeAlert(1,{symbol:'000660'}),invalid=makeAlert(2,{url:'https://example.com'});
 for(const inputs of [[a,b],[invalid,invalid],[a,a,b],[a,b,b,invalid,invalid]]){
  const report=study(inputs),view=disclosureStudySummary(report);
  assert.ok(view);assert.equal(report.counts.input,report.counts.events+report.counts.exactDuplicates+report.counts.quarantined);
  assert.equal(report.counts.quarantined,report.quarantine.reduce((n,r)=>n+r.rowCount,0));
  assert.deepEqual(study([...inputs].reverse()),report);
  const broken=structuredClone(report);broken.quarantine[0].rowCount++;assert.equal(disclosureStudySummary(broken),null);
 }
});

test('canonical disclosure receipts cannot be duplicated, quarantined and active, or relabelled as independent scored events',()=>{
 const valid=study([makeAlert(1),makeAlert(1),makeAlert(2),makeAlert(3,{title:'[기재정정] 회생절차개시신청'})]);
 assert.equal(disclosureStudySummary(valid).identityBound,true);
 const dup=study([makeAlert(1),makeAlert(1)]);dup.events.push(structuredClone(dup.events[0]));
 dup.counts.exactDuplicates=0;dup.counts.events=2;
 for(const h of [1,5,20])for(const c of [dup.coverage[h],dup.byCategory.continuity[h]]){c.events=2;c.scored=2;}
 assert.equal(disclosureStudySummary(dup),null);
 const blocked=study([makeAlert(1),makeAlert(1,{symbol:'000660'}),makeAlert(2)]);
 blocked.events[0].filingId=makeAlert(1).filingId;blocked.events[0].url=makeAlert(1).url;
 assert.equal(disclosureStudySummary(blocked),null);
 const relabel=structuredClone(valid);const prior=relabel.events[0];
 relabel.events[1].status='study';relabel.events[1].outcomes=structuredClone(prior.outcomes);
 for(const h of [1,5,20])for(const c of [relabel.coverage[h],relabel.byCategory.continuity[h]]){c.scored++;c.excluded--;}
 assert.equal(disclosureStudySummary(relabel),null);
 const revised=structuredClone(valid);revised.events[2].outcomes=structuredClone(prior.outcomes);
 for(const h of [1,5,20])for(const c of [revised.coverage[h],revised.byCategory.continuity[h]]){c.scored++;c.excluded--;}
 assert.equal(disclosureStudySummary(revised),null);
 for(const change of [x=>delete x.events[0].corpCode,x=>x.events[0].observationDay='2026-11-07',x=>x.events[0].firstSeenAt='2026-11-07T06:00:00Z',x=>x.events[1].corpCode='99999999']){
  const x=structuredClone(valid);change(x);assert.equal(disclosureStudySummary(x),null);
 }
 assert.equal(disclosureStudySummary(viewReport()).identityBound,false);
});

test('different categories for the same symbol cannot disagree on canonical measured outcomes',()=>{
 const report=study([makeAlert(1),makeAlert(2,{title:'유상증자결정',category:'corporate-action'})]);assert.equal(report.events.length,2);assert.ok(report.events.every(e=>e.status==='study'));assert.ok(disclosureStudySummary(report));assert.deepEqual(report.events[0].outcomes,report.events[1].outcomes);
 const bad=structuredClone(report);bad.events[1].outcomes[1].grossBps=-500;assert.equal(disclosureStudySummary(bad),null);
 const status=structuredClone(report);for(const h of [1,5,20]){const v=status.events[1].outcomes[h];v.status='unavailable';v.grossBps=null;v.reason='missing-price-or-status';delete v.exitCloseAt;for(const c of [status.coverage[h],status.byCategory['corporate-action'][h]]){c.scored--;c.unavailable++;}}
 assert.equal(disclosureStudySummary(status),null);
 const proof=structuredClone(report);delete proof.events[1].outcomes[1].exitCloseAt;assert.equal(disclosureStudySummary(proof),null);
 const other=study([makeAlert(1),makeAlert(2,{title:'[기재정정] 유상증자결정',category:'corporate-action'})]);assert.ok(disclosureStudySummary(other));
});
test('explicit missing roster membership cannot be replaced by an orphan quote in any horizon',async()=>{
 const {compactValidatedKrxResearch}=await import('../public/krx-research-format.js');
 const alert=makeAlert(1),rostered=priceFile();
 for(const row of rostered.sessions)row.universe={'005930':{state:'eligible',sector:'가상',sellTaxBps:20}};
 const original=study([alert],rostered);assert.equal(original.rosterBasis,'session-roster');assert.equal(original.events[0].outcomes[5].status,'scored');
 for(const missing of ['2026-11-10','2026-11-12','2026-11-16']){
   const prices=structuredClone(rostered),row=prices.sessions.find(x=>x.date===missing);delete row.universe['005930'];
   assert.ok(row.quotes['005930']);
   for(const input of [prices,compactValidatedKrxResearch(prices)]){
     const report=study([alert],input),out=report.events[0].outcomes[5];
     assert.equal(out.status,'unavailable');assert.equal(out.reason,'missing-session-roster');assert.equal(out.grossBps,null);
     assert.equal(disclosureStudySummary(report).rosterBasis,'session-roster');
   }
 }
 const incomplete=structuredClone(rostered);delete incomplete.sessions.find(x=>x.date==='2026-11-12').universe;
 assert.equal(study([alert],incomplete).events[0].outcomes[5].reason,'missing-session-roster');
 const legacy=study([alert]);assert.equal(legacy.rosterBasis,'price-only-unverified');assert.equal(legacy.events[0].outcomes[5].status,'scored');
 assert.equal(disclosureStudySummary(legacy).rosterBasis,'price-only-unverified');
});

test('disclosure viewer rejects impossible calendar horizon lengths and non-nested scored coverage',()=>{
 const prices=priceFile();for(const row of prices.sessions)row.universe={'005930':{state:'eligible',sector:'가상',sellTaxBps:20}};
 const good=study([makeAlert(1)],prices);assert.equal(disclosureStudySummary(good).rosterBasis,'session-roster');
 for(const mutate of [
  x=>x.events[0].outcomes[5].exitDay='2026-11-11',
  x=>x.events[0].outcomes[20].exitDay='2026-11-11',
  x=>x.events[0].outcomes[20].entryDay='2026-11-11',
  x=>{const v=x.events[0].outcomes[1];v.status='unavailable';v.grossBps=null;v.reason='missing-price-or-status';for(const c of [x.coverage[1],x.byCategory.continuity[1]]){c.scored--;c.unavailable++;}},
 ]){const input=structuredClone(good);mutate(input);assert.equal(disclosureStudySummary(input),null);}
 const old=viewReport();old.events[0].outcomes[20].exitDay='2026-12-09';assert.equal(disclosureStudySummary(old),null);
 const different=study([makeAlert(1),makeAlert(2,{corpCode:'00999999',symbol:'000660'})],prices);
 assert.ok(disclosureStudySummary(different));
 const branch=structuredClone(different);branch.events[1].outcomes[20].exitDay='2026-12-08';
 assert.equal(disclosureStudySummary(branch),null);
 const pending=studyKrxDisclosures(diary([makeAlert(1)]),prices,{asOf:Date.parse('2026-11-11T07:00:00Z')});
 assert.ok(disclosureStudySummary(pending),'unclosed later windows are legal');
 const missing=structuredClone(prices);delete missing.sessions.find(r=>r.date==='2026-11-10').quotes['005930'];
 assert.ok(disclosureStudySummary(study([makeAlert(1)],missing)),'prefix all unavailable remains legal');
});

test('historical disclosure calendar cannot shift a real next-session outcome by declaring an open day closed',async()=>{
 const {isKrxSession}=await import('../public/krx-sessions.js');
 const observed='2026-11-23',asOf=Date.parse('2026-12-26T00:00:00Z'),filingId='20261123000001',symbol='910001';
 const source={version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',complete:true,hasPublicationTime:false,day:observed,checkedAt:observed+'T10:00:00Z',
 alerts:[{filingId,corpCode:'00123456',symbol,publishedDate:observed,firstSeenAt:observed+'T06:05:00Z',priceStatus:'unconfirmed',modelEligible:false,title:'회생절차개시신청',category:'continuity',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
 const file={inputKind:'historical-unverified',source:'synthetic fixture for historical validation',calendar:{},sessions:[]};
 for(let i=0;i<33;i++){const date=new Date(Date.UTC(2026,10,23+i)).toISOString().slice(0,10);file.calendar[date]=isKrxSession(date)?{open:'09:00',close:'15:30'}:null;if(file.calendar[date])file.sessions.push({date,universe:{[symbol]:{state:'eligible',sector:'가상',sellTaxBps:20}},quotes:{[symbol]:quote(100,date==='2026-11-25'?150:100)}});}
 const run=f=>studyKrxDisclosures(source,f,{asOf});
 const good=run(file);assert.equal(good.events[0].outcomes[1].entryDay,'2026-11-24');assert.equal(good.events[0].outcomes[1].grossBps,0);assert.ok(disclosureStudySummary(good));
 const shifted=structuredClone(file);shifted.calendar['2026-11-24']=null;shifted.sessions=shifted.sessions.filter(x=>x.date!=='2026-11-24');
 assert.throws(()=>run(shifted),/2026-11-24.*개장·휴장일/);
 const synthetic=run({...shifted,inputKind:'synthetic'});assert.equal(synthetic.events[0].outcomes[1].entryDay,'2026-11-25');assert.equal(synthetic.events[0].outcomes[1].grossBps,5000);assert.ok(disclosureStudySummary(synthetic));
 // A previously exported contradictory historical report must not pass the viewer.
 assert.equal(disclosureStudySummary({...synthetic,inputKind:'historical-unverified'}),null);
 const falseOpen=structuredClone(file);falseOpen.calendar['2026-12-25']={open:'09:00',close:'15:30'};assert.throws(()=>run(falseOpen),/2026-12-25.*개장·휴장일/);
 const gap=structuredClone(shifted);delete gap.calendar['2026-11-24'];const withheld=run(gap);assert.equal(withheld.events[0].outcomes[1].reason,'calendar-gap');assert.equal(withheld.events[0].outcomes[1].grossBps,null);assert.ok(disclosureStudySummary(withheld));
});

test('historical disclosure imports cannot reveal a later observation or unclosed price',()=>{
 const observed='2026-12-24',filingId='20261224000001',symbol='910001';
 const source={version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',complete:true,hasPublicationTime:false,day:observed,checkedAt:observed+'T07:00:00Z',
 alerts:[{filingId,corpCode:'00123456',symbol,publishedDate:observed,firstSeenAt:observed+'T06:05:00Z',priceStatus:'unconfirmed',modelEligible:false,title:'회생절차개시신청',category:'continuity',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
 const file={inputKind:'historical-unverified',source:'synthetic fixture',calendar:{'2026-12-25':null,'2026-12-26':null,'2026-12-27':null,'2026-12-28':{open:'09:00',close:'15:30'}},sessions:[{date:'2026-12-28',quotes:{[symbol]:quote(100,105)}}]};
 const close=Date.parse('2026-12-28T06:30:00Z'),recent=Date.parse('2026-12-24T07:00:00Z');
 assert.throws(()=>studyKrxDisclosures(source,file,{asOf:close-1}));
 const report=studyKrxDisclosures(source,file,{asOf:close});
 assert.equal(report.events[0].outcomes[1].exitCloseAt,'2026-12-28T06:30:00.000Z');
 assert.ok(disclosureStudySummary(report,{now:close}));assert.equal(disclosureStudySummary(report,{now:close-1}),null);
 const legacy=structuredClone(report);delete legacy.evaluatedAt;delete legacy.events[0].outcomes[1].exitCloseAt;
 assert.equal(disclosureStudySummary(legacy,{now:recent}),null);
 assert.equal(disclosureStudySummary(legacy,{now:close-1}),null);assert.ok(disclosureStudySummary(legacy,{now:close}));
 const early=structuredClone(legacy);early.events[0].outcomes[1].exitCloseAt='2026-12-28T05:30:00Z';
 assert.equal(disclosureStudySummary(early,{now:close-1}),null);
 const wrongDate=structuredClone(report);wrongDate.events[0].outcomes[1].exitCloseAt='2026-12-27T06:30:00Z';
 assert.equal(disclosureStudySummary(wrongDate,{now:close}),null);
 const pending=studyKrxDisclosures(source,{...file,calendar:{...file.calendar,[observed]:{open:'09:00',close:'15:30'}},sessions:[{date:observed,quotes:{[symbol]:quote(100,100)}}]},{asOf:recent});
 assert.ok(disclosureStudySummary(pending,{now:recent}));assert.equal(disclosureStudySummary(pending,{now:Date.parse('2026-12-24T06:00:00Z')}),null);
 assert.ok(disclosureStudySummary({...report,inputKind:'synthetic'},{now:recent}));
});

test('canonical report cannot relabel a same-issuer title to inflate independent evidence',()=>{
 const alerts=[makeAlert(1),makeAlert(2)],good=study(alerts);
 assert.equal(good.events[1].status,'same-issuer-category');assert.ok(disclosureStudySummary(good));
 const forged=structuredClone(good),a=forged.events[0],b=forged.events[1];
 b.category='earnings';b.status='study';b.outcomes=structuredClone(a.outcomes);
 for(const h of [1,5,20]){
   const status=a.outcomes[h].status,group={events:1,scored:0,pending:0,unavailable:0,excluded:0,[status]:1};
   forged.coverage[h].excluded--;forged.coverage[h][status]++;
   forged.byCategory.continuity[h]={...group};
   forged.byCategory.earnings??={};forged.byCategory.earnings[h]={...group};
 }
 assert.equal(disclosureStudySummary(forged),null);
 const invalid=study([alerts[0],{...alerts[1],category:'earnings'}]);assert.equal(invalid.counts.quarantined,1);
});

test('historical disclosure prices cannot override confirmed delayed opening',()=>{
 const data={inputKind:'historical-unverified',source:'synthetic special session',calendar:{'2027-01-04':{open:'09:00',close:'09:30'}},sessions:[{date:'2027-01-04',quotes:{'005930':quote(100,105)}}]};
 assert.throws(()=>studyKrxDisclosures(diary([]),data,{asOf:Date.parse('2027-01-04T09:45:00+09:00')}),/2027-01-04 확인된 개장 시각/);
 data.calendar['2027-01-04']={open:'10:00',close:'15:30'};
 assert.throws(()=>studyKrxDisclosures(diary([]),data,{asOf:Date.parse('2027-01-04T09:45:00+09:00')}),/장 마감/);
 assert.doesNotThrow(()=>studyKrxDisclosures(diary([]),data,{asOf:Date.parse('2027-01-04T16:00:00+09:00')}));
});
