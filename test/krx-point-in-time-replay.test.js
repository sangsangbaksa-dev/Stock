import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {studyKrxDisclosures} from '../lib/krx-news-study.js';

test('research CLI: clipping or perturbing everything after the cutoff preserves all eight earlier paper books',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krx-prefix-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../scripts/krx-strategy-research.mjs',import.meta.url));
  const original=makeKrxResearchDemo(),cut=original.sessions[108].date;
  const run=async(name,doc)=>{
    const file=join(dir,name+'.json');await writeFile(file,JSON.stringify(doc));
    return JSON.parse(execFileSync(process.execPath,[cli,file],{encoding:'utf8',maxBuffer:8*1024*1024}));
  };
  const sliced=structuredClone(original);
  sliced.sessions=sliced.sessions.filter(x=>x.date<=cut);
  sliced.calendar=Object.fromEntries(Object.entries(sliced.calendar).filter(([d])=>d<=cut));
  const changed=structuredClone(original);
  for(const row of changed.sessions.filter(x=>x.date>cut))for(const [s,q] of Object.entries(row.quotes)){
    const factor=Number(s)%2===0?2:0.5;
    q.open=Math.round(q.open*factor);q.close=Math.round(q.close*factor);q.signalClose=Math.round(q.signalClose*factor);
    if(Number(s)%4===0){q.openVolume=0;row.universe[s].state='excluded';}
  }
  const [full,truncated,perturbed]=await Promise.all([run('full',original),run('truncated',sliced),run('perturbed',changed)]);
  assert.ok(truncated.dailyMarks.length>=40);
  assert.ok(truncated.dailyMarks.every(x=>Object.keys(x.equities??{}).length===8));
  assert.ok(Object.values(truncated.variants).every(x=>x.fills>0));
  for(const report of [full,perturbed]){
    assert.deepEqual(report.dailyMarks.filter(x=>x.date<=cut),truncated.dailyMarks);
    assert.deepEqual(report.weeklyRankIC.filter(x=>x.outcomeDate<=cut),truncated.weeklyRankIC);
  }
  assert.notDeepEqual(full.dailyMarks.at(-1),perturbed.dailyMarks.at(-1));
});

test('disclosure observation time: later reports cannot score a still-open horizon, even when synthetic closes are supplied',()=>{
  const day='2026-11-06',filingId='20261106000001';
  const base={filingId,corpCode:'00123456',symbol:'005930',publishedDate:day,firstSeenAt:'2026-11-06T00:30:00Z',
    title:'회생절차개시신청',category:'continuity',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId,
    priceStatus:'unconfirmed',modelEligible:false};
  const diary={version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',complete:true,hasPublicationTime:false,
    day,checkedAt:'2026-11-06T00:31:00Z',alerts:[base]};
  const open='2026-11-09';
  const prices={inputKind:'synthetic',source:'synthetic lookahead trap',calendar:{'2026-11-07':null,'2026-11-08':null,[open]:{open:'09:00',close:'15:30'}},
    sessions:[{date:open,quotes:{'005930':{open:10000,close:11500,halted:false,corporateAction:false}}}]};
  const replay=(doc,asOf)=>studyKrxDisclosures(doc,prices,{asOf:Date.parse(asOf)}).events;
  const pending=replay(diary,'2026-11-09T06:29:59Z')[0];
  assert.equal(pending.outcomes[1].status,'pending');
  assert.equal(pending.outcomes[1].grossBps,null);
  const id2='20261106000002',next={...base,filingId:id2,url:base.url.replace(filingId,id2),firstSeenAt:'2026-11-06T01:00:00Z',
    title:'[기재정정] 회생절차개시신청'};
  const expanded={...diary,checkedAt:'2026-11-06T01:01:00Z',alerts:[next,base]};
  assert.deepEqual(replay(expanded,'2026-11-09T06:29:59Z')[0],pending);
  assert.equal(replay(expanded,'2026-11-09T06:30:00Z')[1].status,'revision');
  const resolved=replay(diary,'2026-11-09T06:30:00Z')[0];
  assert.equal(resolved.outcomes[1].status,'scored');
  prices.sessions[0].quotes['005930'].close=100;
  assert.deepEqual(replay(diary,'2026-11-09T06:29:59Z')[0],pending);
  assert.notEqual(replay(diary,'2026-11-09T06:30:00Z')[0].outcomes[1].grossBps,resolved.outcomes[1].grossBps);
});
