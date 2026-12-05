// Synthetic cross-layer regression only: no provider, model or broker contact.
import test from 'node:test';
import assert from 'node:assert/strict';
import {unlinkSync} from 'node:fs';
import {mkdtemp,mkdir,rm,writeFile,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {krxEntryPolicy,selectCoverage,validateKrxEntryEligibility} from '../lib/krx-universe.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {krxPortfolioBaseline,planKrxPortfolio} from '../public/krx-sweep.js';
import {buildKrxTriageScreen} from '../lib/krx-triage.js';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';
import {makeKrxPaperWeekEntryProof} from '../lib/krx-paper-week-entry-proof.js';
import {runKrxPaperWeek} from '../lib/krx-paper-week.js';
const day='2026-12-04',base=Date.parse(day+'T00:00:00Z'),at=m=>new Date(base+m*60000).toISOString();
const names=Array.from({length:10},(_,i)=>'9F'+String(i+1).padStart(4,'0')),loss=names[9],danger='9F0020';
const staticWeights=Object.fromEntries(names.map((s,i)=>[s,i===9?1800:500]));
const held=(symbol,i)=>({symbol,sector:'fixture-'+Math.floor(i/3),paperBps:800});
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',authorizationRef:'entirely-invented',
  validFrom:day,validThrough:day,symbols:names,externalModel:false,orders:false};
function packet(minute,unclear){
 const checkedAt=at(minute),quoteAt=at(Math.floor(minute/30)*30),holdings=names.filter(s=>!(unclear&&s===loss)).map(held);
 const p={mode:'full',reviewPolicy:krxReviewPolicy,portfolioBaseline:krxPortfolioBaseline(staticWeights,null),
   draft:{version:1,state:'complete',market:'KRX',reviewPolicy:krxReviewPolicy,checkedAt,rows:[...names,danger].map((symbol,i)=>({
      symbol,sector:held(symbol,i).sector,currentBps:staticWeights[symbol]??0,quoteAt,listingMarket:'KOSPI',route:'skip'
   }))},facts:[...names,danger].map(symbol=>({symbol,fresh:true,move:symbol===loss&&unclear?-0.4:symbol===danger?0.2:0})),
   issues:[],daily:[...names,danger].map(symbol=>({symbol,sessions:23})),
   roundTripCostBps:Object.fromEntries([...names,danger].map(symbol=>[symbol,20])),universe:{dates:{KOSPI:day,KOSDAQ:day,KONEX:day}},
   entryEligibility:Object.fromEntries([...names,danger].map(symbol=>[symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,
       block:symbol===danger?'이상급등 지정':null}])),
   paperBasket:{type:'equal-weight-paper-reference',targetHoldings:10,cashBps:10000-holdings.length*800,holdings},
   paperReplaySnapshot:{observedAt:at(minute+0.2),universeAsOf:at(minute+0.1),holdings}};
 if(unclear)delete p.entryEligibility[loss];
 return p;
}
test('ten held, late −40% name with unknown archive/risk + local grant withdrawal: preserved exposure, no new risky admission, no weekly P&L',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ten-held-loss-check-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const get=t.mock.method(globalThis,'fetch',()=>assert.fail('no provider HTTP in fixture'));
 const privateRoot=join(root,'private'),terminal=join(privateRoot,'kis-quotes');await mkdir(terminal,{mode:0o700,recursive:true});
 const authorization=join(terminal,'authorization.json');
 await writeFile(authorization,JSON.stringify(grant),{mode:0o600});
 await writeFile(join(terminal,'credential.json'),JSON.stringify({version:1,provider:'kis-openapi',appKey:'invented',appSecret:'invented',accessToken:'invented',
    expiresAt:at(560)}),{mode:0o600});
 const known=packet(32,false),changed=packet(62,true),heldRows=changed.draft.rows.filter(x=>names.includes(x.symbol));
 const roster=[...names,danger].map(symbol=>({symbol,market:'KOSPI',group:'ST',blocked:null,
    entryBlock:symbol===loss?'당일 상품 또는 위험 상태 미확인':symbol===danger?'이상급등 지정':null,basePrice:100000,previousVolume:100000}));
 assert.deepEqual(selectCoverage(roster,staticWeights).map(x=>x.symbol),names);
 assert.throws(()=>selectCoverage(roster.filter(x=>x.symbol!==loss),staticWeights),/보유 종목/);
 const view=buildKrxTriageScreen(changed,[loss],{checkedAt:at(61),sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0},new Date(at(62)));
 assert.equal(view.holdings.length,10);
 assert.equal(view.holdings.find(x=>x.symbol===loss).scope,'reduce-only');
 assert.equal(view.holdings.find(x=>x.symbol===loss).positionBps,1800);
 assert.ok(view.candidates.every(x=>x.symbol!==danger));
 const stale=structuredClone(changed);
 stale.draft.rows.find(x=>x.symbol===loss).quoteAt=at(30);
 const staleSweep=planKrxPortfolio(stale,new Date(at(62)));
 assert.equal(staleSweep.sweep.expected,10);assert.equal(staleSweep.sweep.verified,9);
 assert.equal(staleSweep.sweep.positions.find(x=>x.symbol===loss).state,'unverified');
 assert.deepEqual(staleSweep.urgent,[]);assert.deepEqual(staleSweep.debate,[]);
 const rowsFor=(symbol,bps)=>({rows:[{...changed.draft.rows.find(r=>r.symbol===symbol),targetBps:bps}]});
 assert.equal(heldRows.length,10);assert.throws(()=>validateKrxEntryEligibility(changed,rowsFor(danger,800)));
 assert.throws(()=>validateKrxEntryEligibility(changed,rowsFor(loss,2000)));assert.doesNotThrow(()=>validateKrxEntryEligibility(changed,rowsFor(loss,1400)));
 let clocks=0,requests=0;
 await assert.rejects(collectLocalKisCapture(privateRoot,{symbol:loss,day,fromLabel:'10:00'},{now:()=>{
   if(++clocks===2)unlinkSync(authorization);return new Date(at(122));
 },fetcher:async()=>{requests++;throw Error('unexpected call');}}),/허가가 바뀌었거나 만료/);
 assert.equal(requests,0);assert.equal(get.mock.callCount(),0);
 await assert.rejects(lstat(join(terminal,'captures',day,loss+'-1000.json')),{code:'ENOENT'});
 const dir=join(root,'archive'),evidence=join(dir,'sample');await mkdir(evidence,{recursive:true});await mkdir(join(dir,day));
 const scans=[known,changed],snapshots=scans.map(p=>p.paperReplaySnapshot),cut=new Date(at(122)),proofs=[];
 for(const [i,p] of scans.entries()){
  const bytes=Buffer.from(JSON.stringify(p)+'\n'),proof=makeKrxPaperWeekEntryProof({day,snapshot:p.paperReplaySnapshot,packetBytes:bytes,notAfter:cut});
  proofs.push(proof);await writeFile(join(dir,day,(i?'0100':'0030')+'Z.json'),bytes);
 }
 const all=Object.fromEntries(names.map(s=>[s,10000])),minus={...all};delete minus[loss];
 const record={version:1,kind:'krx-paper-coverage-day',day,recordedAt:at(121),window:'observed-session',
   snapshots,entryProofs:proofs,frames:[{at:at(30),closeAt:at(60),closePrices:all},
     {at:at(60),closeAt:at(90),closePrices:minus},{at:at(90),closeAt:at(120),closePrices:{...minus}}]};
 const samplePath=join(evidence,day+'.json');await writeFile(samplePath,JSON.stringify(record));
 const weekId='ten-held-unknown',plan={version:1,kind:'krx-paper-week-plan',weekId,
   calendar:Object.fromEntries(['2026-11-30','2026-12-01','2026-12-02','2026-12-03',day].map(d=>[d,{open:'09:00',close:'11:00'}])),
   expiresAt:'2026-12-05T00:00:00.000Z',evidenceDirectory:'sample'};
 const first=await runKrxPaperWeek(dir,plan,{now:cut});
 assert.equal(first.days.at(-1).state,'rejected');assert.equal(first.days.at(-1).reasonCode,'incomplete-session-evidence');
 assert.equal(first.verifiedDays,0);
 // An invented, already available close can restore local input coverage only.
 // This is not a strategy P&L, execution-size or actual account-cash check.
 record.frames[1].closePrices[loss]=6000;
 await writeFile(samplePath,JSON.stringify(record));
 const fixed=await runKrxPaperWeek(dir,plan,{now:cut});
 assert.equal(fixed.days.at(-1).state,'coverage-only');assert.equal(fixed.verifiedDays,0);assert.equal(fixed.comparisonState,'pending');
 assert.doesNotMatch(JSON.stringify(fixed),new RegExp(loss+'|markedEquityKrw|returnPct|costKrw'));
 await assert.rejects(lstat(join(dir,'paper-weeks',weekId,'paper-week-metrics-commit.json')),{code:'ENOENT'});
 await assert.rejects(lstat(join(dir,'paper-weeks',weekId,'paper-week-metrics.json')),{code:'ENOENT'});
});
