import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionMemory,normaliseAuditDecisions,scoredDecisions,threeStrike} from '../public/krx-three-strike.js';
import {isKrxSession} from '../public/krx-sessions.js';
const dayShift=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const adjacent=(d,n)=>{do{d=dayShift(d,n);}while(!isKrxSession(d));return d;};
const weeks=[];for(let d='2026-07-06';weeks.length<20;d=dayShift(d,7))if(isKrxSession(d))weeks.push(d);


const scored=(symbol,decision,exitDay,netBps,entryDay='2026-11-02')=>({symbol,decision,
  nextSessionOpen:{state:'scored',entryDay,exitDay,netBps}});
const rounds=rows=>[{checkedAt:'2026-11-01T09:30:00+09:00',rows}];

test('only scored rows with valid days count, ordered by exit day',()=>{
  const list=scoredDecisions(rounds([
    scored('005930','change','2026-11-10',-5),
    {symbol:'000660',decision:'change',nextSessionOpen:{state:'pending'}},
    scored('035420','hold','2026-11-05',12),
    scored('068270','change','bad-day',-50),
    scored('000270','change','2026-11-09',Number.NaN),
  ]));
  assert.deepEqual(list.map(d=>d.symbol),['035420','005930']);
  assert.throws(()=>scoredDecisions(null),/rounds/);
});

test('three trailing net losses enter safety mode and a non-negative result clears it',()=>{
  const losing=[scored('A00001','change','2026-11-03',8),scored('A00002','change','2026-11-04',-3),
    scored('A00003','hold','2026-11-05',-1),scored('A00004','change','2026-11-06',-20)];
  const safe=threeStrike(rounds(losing));
  assert.equal(safe.state,'safety');
  assert.equal(safe.streak,3);
  assert.equal(safe.scored,4);
  assert.equal(safe.recent[0].symbol,'A00004');
  assert.equal(threeStrike(rounds(losing.slice(0,3))).state,'watch');
  assert.equal(threeStrike(rounds([...losing,scored('A00005','hold','2026-11-07',0)])).state,'normal');
  assert.equal(threeStrike([]).state,'no-data');
  assert.equal(threeStrike(rounds(losing),{limit:4}).state,'watch');
});

test('decision memory ranks the worst symbols first and writes a short lesson',()=>{
  const memory=decisionMemory([
    scored('005930','change','2026-11-03',-10),scored('005930','change','2026-11-08',-12),scored('005930','change','2026-11-12',5),
    scored('000660','change','2026-11-04',30),scored('000660','change','2026-11-09',22),
    scored('035420','hold','2026-11-05',-4),
  ].map((row,i)=>({checkedAt:'2026-11-01T09:3'+i+':00+09:00',rows:[row]})));
  assert.deepEqual(memory.map(m=>m.symbol),['005930','035420','000660']);
  assert.equal(memory[0].sumBps,-17);
  assert.match(memory[0].lesson,/엄격/);
  assert.match(memory[1].lesson,/유지 이유/);
  assert.match(memory[2].lesson,/우연/);
});

test('duplicate audit samples never multiply a loss or choose conflicting evidence',()=>{
 const row=scored('900001','change','2026-12-04',-10,'2026-12-02'),a={checkedAt:'2026-12-01T00:30:00Z',rows:[row]},b={...a,checkedAt:'2026-12-01T09:30:00+09:00'};
 const options={evidenceAsOf:'2026-12-04T07:00:00Z'};
 const duplicates=[a,structuredClone(a),b];
 assert.equal(threeStrike(duplicates,options).state,'normal');assert.equal(threeStrike(duplicates,options).scored,1);
 assert.equal(decisionMemory(duplicates,options)[0].sumBps,-10);
 assert.equal(normaliseAuditDecisions(duplicates,options).duplicates,2);
 const conflict={...b,rows:[{...row,nextSessionOpen:{...row.nextSessionOpen,netBps:10}}]};
 assert.equal(threeStrike([a,conflict],options).state,'unreadable');assert.equal(threeStrike([conflict,a],options).state,'unreadable');
 const distinct={...a,checkedAt:'2026-12-01T01:00:00Z'};
 assert.equal(threeStrike([a,distinct],options).scored,2);
 assert.equal(threeStrike([a],{evidenceAsOf:'2026-12-03T07:00:00Z'}).state,'unreadable');
 assert.equal(threeStrike([a],{now:Date.parse('2026-12-03T07:00:00Z')}).state,'unreadable');
 for(const malformed of [
  {...a,checkedAt:'2026-11-31T00:30:00Z'},
  {...a,rows:[{...row,symbol:'not-a-symbol'}]},
  {...a,rows:[{...row,nextSessionOpen:{...row.nextSessionOpen,exitDay:'2026-12-32'}}]},
  {...a,rows:[{...row,nextSessionOpen:{state:'unscored',code:'conflicting-decision-records'}}]}
 ])assert.equal(threeStrike([malformed],options).state,'unreadable');
});

test('scored audit results cannot use a pre-decision fill or evidence later than capture',()=>{
 const checkedAt='2026-12-24T05:00:00Z',options={now:Date.parse('2026-12-25T10:00:00Z'),evidenceAsOf:'2026-12-25T08:00:00Z'};
 const base={state:'scored',entryDay:'2026-12-25',exitDay:'2026-12-25',netBps:999};
 const audit=(basis,result)=>[{checkedAt,rows:[{symbol:'900001',decision:'change',[basis]:result}]}];
 assert.equal(threeStrike(audit('nextSessionOpen',base),options).scored,1);
 assert.equal(threeStrike(audit('nextSessionOpen',{...base,entryDay:'2026-12-24'}),options).state,'unreadable');
 const valid={...base,entryAt:'2026-12-25T00:00:00Z',exitAt:'2026-12-25T06:30:00Z'};
 assert.equal(threeStrike(audit('nextSessionOpen',valid),options).scored,1);
 for(const bad of [{...valid,entryAt:'2026-12-24T00:00:00Z'},{...valid,exitAt:'2026-12-25T09:00:00Z'},{...valid,exitAt:null},{...valid,exitAt:'2026-12-24T06:30:00Z'}])
   assert.equal(threeStrike(audit('nextSessionOpen',bad),options).state,'unreadable');
 const after={...base,entryDay:'2026-12-24',exitDay:'2026-12-24',entryAt:'2026-12-24T05:01:00Z',exitAt:'2026-12-24T06:30:00Z'};
 assert.equal(threeStrike(audit('afterDecision',after),{...options,basis:'afterDecision'}).scored,1);
 assert.equal(threeStrike(audit('afterDecision',{...after,entryAt:checkedAt}),{...options,basis:'afterDecision'}).state,'unreadable');
 assert.equal(threeStrike(audit('afterDecision',valid),{...options,basis:'afterDecision'}).state,'unreadable');
});

test('canonical safety cannot be released by weekend or skipped next-session profit',async()=>{
 const {decisionEdge}=await import('../public/krx-quant-stats.js');
 const make=(d,e,exit)=>{const net=(exit/100-1)*10000-20;return {checkedAt:d+'T01:00:00Z',recordedAt:d+'T01:01:00Z',rows:[{symbol:'900001',decision:'change',currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:20,nextSessionOpen:{state:'scored',entryDay:e,exitDay:e,entryAt:e+'T00:00:00Z',exitAt:e+'T06:30:00Z',entryPrice:100,exitPrice:exit,netBps:net,portfolioBps:net*.1}}]};};
 const opts={now:Date.parse('2026-12-24T07:01:00Z'),evidenceAsOf:'2026-12-24T07:00:00Z'};
 const losses=[make('2026-12-14','2026-12-15',99),make('2026-12-15','2026-12-16',99),make('2026-12-16','2026-12-17',99)];
 assert.equal(threeStrike(losses,opts).state,'safety');
 for(const d of ['2026-12-19','2026-12-22']){
   const records=[...losses,make('2026-12-18',d,102)];assert.equal(normaliseAuditDecisions(records,opts).invalid,1);assert.equal(normaliseAuditDecisions(records,opts).list.length,3);assert.equal(threeStrike(records,opts).state,'unreadable');assert.notEqual(decisionEdge(records,opts).verdict,'edge-observed');
 }
 assert.equal(threeStrike([...losses,make('2026-12-18','2026-12-21',102)],opts).state,'normal');
 const delayed=make('2026-12-30','2027-01-04',102),later={now:Date.parse('2027-01-04T07:01:00Z'),evidenceAsOf:'2027-01-04T07:00:00Z'};
 assert.equal(normaliseAuditDecisions([delayed],later).invalid,1);delayed.rows[0].nextSessionOpen.entryAt='2027-01-04T01:00:00Z';assert.equal(normaliseAuditDecisions([delayed],later).invalid,0);
});
test('canonical audit evidence requires entry after the archived final decision and distinct timing cannot be deduped',async()=>{
 const {decisionEdge}=await import('../public/krx-quant-stats.js');
 const {auditSamples}=await import('../public/krx-alpha-decay.js');
 const opts={basis:'afterDecision',now:Date.parse('2026-12-25T10:00:00Z'),evidenceAsOf:'2026-12-25T08:00:00Z'};
 const series=Array.from({length:20},(_,i)=>{
   const date=weeks[i];
   return {checkedAt:date+'T00:25:00Z',recordedAt:date+'T00:45:00Z',rows:[{symbol:'900001',decision:'change',currentBps:0,comparisonBps:800,horizonSessions:1,roundTripCostBps:20,
    afterDecision:{state:'scored',entryAt:date+'T00:30:00Z',entryDay:date,exitAt:date+'T06:30:00Z',exitDay:date,netBps:50+i%3,entryPrice:100,exitPrice:100*(1+(70+i%3)/10000),portfolioBps:(50+i%3)*.08}}]};
 });
 assert.equal(normaliseAuditDecisions(series,opts).invalid,20);
 assert.equal(normaliseAuditDecisions(series,opts).list.length,0);
 assert.notEqual(decisionEdge(series,opts).verdict,'edge-observed');
 assert.throws(()=>auditSamples({rounds:series,evidenceAsOf:opts.evidenceAsOf},'afterDecision'),/충돌/);
 const good=series.map(r=>({...r,rows:r.rows.map(x=>({...x,afterDecision:{...x.afterDecision,entryAt:x.afterDecision.entryDay+'T01:00:00Z'}}))}));
 assert.equal(normaliseAuditDecisions(good,opts).list.length,20);
 assert.equal(decisionEdge(good,opts).verdict,'edge-observed');
 const a=good[0],date=a.rows[0].afterDecision.entryDay;
 for(const recordedAt of [null,'wrong',date+'T00:24:00Z',date+'T00:55:00Z',date+'T01:00:00Z'])assert.equal(normaliseAuditDecisions([{...a,recordedAt}],opts).invalid,1);
 const noTimes=structuredClone(a);delete noTimes.rows[0].afterDecision.entryAt;delete noTimes.rows[0].afterDecision.exitAt;
 assert.equal(normaliseAuditDecisions([noTimes],opts).invalid,1);
 const missingExit=structuredClone(a);delete missingExit.rows[0].afterDecision.exitDay;
 assert.throws(()=>auditSamples({rounds:[missingExit]},'afterDecision'),/충돌/);
 const alternate={...a,recordedAt:date+'T00:46:00Z'};
 assert.equal(normaliseAuditDecisions([a,alternate],opts).conflicts,1);
 const price=structuredClone(a);price.rows[0].afterDecision.entryAt=date+'T01:30:00Z';
 assert.equal(normaliseAuditDecisions([a,price],opts).conflicts,1);
 const tz={...a,checkedAt:date+'T09:25:00+09:00',recordedAt:date+'T09:45:00+09:00'};
 assert.equal(normaliseAuditDecisions([a,tz],opts).duplicates,1);
});

test('canonical audit recomputes price direction, costs and portfolio impact instead of trusting imported profits',async()=>{
 const {decisionEdge}=await import('../public/krx-quant-stats.js');
 const {auditSamples}=await import('../public/krx-alpha-decay.js');
 const options={now:Date.parse('2026-12-25T10:00:00Z')};
 const make=(i,decision='change',from=0,to=800,exit=100)=>{
   const d=weeks[i],e=adjacent(d,1);
   const alternative=Math.sign(to-from)*(exit/100-1)*10000-20,net=decision==='change'?alternative:-alternative;
   return {checkedAt:d+'T00:25:00Z',recordedAt:d+'T00:26:00Z',rows:[{symbol:'900001',decision,currentBps:from,comparisonBps:to,horizonSessions:1,roundTripCostBps:20,nextSessionOpen:{state:'scored',entryDay:e,exitDay:e,entryAt:e+'T00:00:00Z',exitAt:e+'T06:30:00Z',entryPrice:100,exitPrice:exit,netBps:net,portfolioBps:net*Math.abs(to-from)/10000,...(decision==='change'?{}:{alternativeNetBps:alternative})}}]};
 };
 const flat=Array.from({length:20},(_,i)=>make(i));
 assert.equal(normaliseAuditDecisions(flat,options).list.length,20);
 assert.equal(decisionEdge(flat,options).verdict,'edge-not-shown');
 assert.equal(threeStrike(flat,options).streak,20);
 const fake=structuredClone(flat);for(const [i,r] of fake.entries()){r.rows[0].nextSessionOpen.netBps=100+i%2;r.rows[0].nextSessionOpen.portfolioBps=(100+i%2)*.08;}
 assert.equal(normaliseAuditDecisions(fake,options).invalid,20);
 assert.equal(decisionEdge(fake,options).verdict,'unreadable');
 assert.throws(()=>auditSamples({rounds:fake}),/충돌/);
 for(const [i,decision] of ['hold','skip','change'].entries()){
   const round=make(i,decision,800,0,98);
   assert.equal(normaliseAuditDecisions([round],options).list.length,1);
   for(const key of ['entryPrice','exitPrice','portfolioBps',...(decision==='change'?[]:['alternativeNetBps'])]){
     const invalid=structuredClone(round);delete invalid.rows[0].nextSessionOpen[key];
     assert.equal(normaliseAuditDecisions([invalid],options).invalid,1,key);
   }
 }
 const a=make(0),b=structuredClone(a);b.rows[0].nextSessionOpen.entryPrice=101;b.rows[0].nextSessionOpen.exitPrice=101;
 assert.equal(normaliseAuditDecisions([a,b],options).conflicts,1);
 const partial=structuredClone(a);delete partial.recordedAt;delete partial.rows[0].nextSessionOpen.exitDay;
 assert.throws(()=>auditSamples({rounds:[partial]}),/충돌/);
 const older=rounds([scored('900001','change','2026-11-06',10)]);
 assert.equal(normaliseAuditDecisions(older,options).unverifiedEconomics,1);
});

test('coincident audit outcomes cannot release safety by ticker order or import order',()=>{
 const date='2026-12-22',base={checkedAt:'2026-12-21T05:00:00Z',recordedAt:'2026-12-21T05:05:00Z'};
 const row=(symbol,exit,at=date+'T06:30:00Z')=>{
   const net=(exit/100-1)*10000-20;
   return {symbol,decision:'change',currentBps:0,comparisonBps:800,horizonSessions:1,roundTripCostBps:20,nextSessionOpen:{state:'scored',entryDay:date,exitDay:date,entryAt:date+'T00:00:00Z',exitAt:at,netBps:net,portfolioBps:net*.08,entryPrice:100,exitPrice:exit}};
 };
 const rows=[row('000001',102),row('000002',99),row('000003',99),row('000004',99)];
 for(const sample of [rows,[...rows].reverse(),rows.map((r,i)=>({...r,symbol:'00000'+(4-i)}))]){
   const s=threeStrike([{...base,rows:sample}]);assert.equal(s.state,'safety');assert.equal(s.streak,3);assert.equal(s.mixedCohorts,1);
 }
 const later=rows.map((r,i)=>i===0?row('000001',102,date+'T07:00:00Z'):r);
 assert.equal(threeStrike([{...base,rows:later}]).streak,0);
 const older=rows.map(r=>({symbol:r.symbol,decision:r.decision,nextSessionOpen:{state:'scored',entryDay:date,exitDay:date,netBps:r.nextSessionOpen.netBps}}));
 const legacy={checkedAt:base.checkedAt,rows:older};
 assert.equal(threeStrike([legacy]).streak,3);
 const next={checkedAt:base.checkedAt,rows:[scored('000005','hold','2026-12-23',0,date)]};
 assert.equal(threeStrike([legacy,next]).streak,0);
});

test('canonical audit cannot claim twenty sessions from same-day prices or zero-duration fills',async()=>{
 const {decisionEdge}=await import('../public/krx-quant-stats.js');
 const {auditSamples}=await import('../public/krx-alpha-decay.js');
 const options={now:Date.parse('2026-12-25T10:00:00Z')};
 const make=(offset,horizon=20,exitOffset=0)=>{
  const start=new Date(Date.UTC(2026,2,3+offset)),exit=new Date(Date.UTC(2026,2,3+offset+exitOffset)),day=start.toISOString().slice(0,10),last=exit.toISOString().slice(0,10);
  const checked=adjacent(day,-1);
  return {checkedAt:checked+'T05:00:00Z',recordedAt:checked+'T05:05:00Z',rows:[{symbol:'000001',decision:'change',currentBps:0,comparisonBps:800,horizonSessions:horizon,roundTripCostBps:20,nextSessionOpen:{state:'scored',entryDay:day,exitDay:last,entryAt:day+'T00:00:00Z',exitAt:last+'T06:30:00Z',entryPrice:100,exitPrice:102,netBps:180,portfolioBps:14.4}}]};
 };
 const fake=Array.from({length:20},(_,i)=>make(i*7));
 assert.equal(normaliseAuditDecisions(fake,options).invalid,20);assert.equal(decisionEdge(fake,options).verdict,'unreadable');
 assert.throws(()=>auditSamples({rounds:fake}),/충돌/);
 const valid=make(0,1);assert.equal(normaliseAuditDecisions([valid],options).list.length,1);
 const instant=structuredClone(valid);instant.rows[0].nextSessionOpen.exitAt=instant.rows[0].nextSessionOpen.entryAt;
 assert.equal(normaliseAuditDecisions([instant],options).invalid,1);
 assert.equal(normaliseAuditDecisions([make(0,1,1)],options).invalid,1);
 assert.equal(normaliseAuditDecisions([make(0,20,18)],options).invalid,1);
 assert.equal(normaliseAuditDecisions([make(0,20,27)],options).list.length,1);
});
