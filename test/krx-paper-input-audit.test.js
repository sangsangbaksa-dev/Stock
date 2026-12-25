import test from 'node:test';
import assert from 'node:assert/strict';
import {auditKrxPaperInputs as audit} from '../lib/krx-paper-input-audit.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const symbol='999999',dayMs=86400000,minute=60000,half=30*minute;
const now=new Date('2024-12-13T23:00:00Z'),iso=n=>new Date(n).toISOString(),flat={o:100,h:105,l:96,c:101,v:20};
const short={open:'09:00',close:'10:30'};
const checkedAtDate=(day,k)=>Date.parse(day+'T09:00:00+09:00')+k*half+2*minute;
function fixture(){
  const calendar={},dates=[];
  for(let t=Date.parse('2024-10-28T00:00:00Z');t<=Date.parse('2024-12-13T00:00:00Z');t+=dayMs){
    const d=iso(t).slice(0,10),wd=new Date(t).getUTCDay();
    calendar[d]=[0,6].includes(wd)||d==='2024-12-04'?null:short;
    if(calendar[d])dates.push(d);
  }
  const firstDay='2024-12-02',i=dates.indexOf(firstDay),rosterByDay={},packets=[];
  for(let z=i;z<i+5;z++){
    const day=dates[z],previous=dates.slice(z-20,z);
    rosterByDay[day]=[symbol];
    for(let k=1;k<=3;k++){
      const n=checkedAtDate(day,k),checkedAt=iso(n),quoteAt=iso(n-2*minute);
      const bars=Array.from({length:k},(_,j)=>({...flat,t:iso(n-2*minute-(k-j)*half)}));
      packets.push({reviewPolicy:krxReviewPolicy,historyQuality:{previousTradingDay:previous.at(-1)},issues:[],
        portfolioBaseline:{version:1,source:'configured',symbols:[symbol]},draft:{version:1,market:'KRX',reviewPolicy:krxReviewPolicy,
          checkedAt,state:'complete',rows:[{symbol,currentBps:800,quoteAt}]},facts:[{symbol,fresh:true,bars}],
        daily:[{symbol,sessions:20,bars:previous.map(date=>({...flat,date:date.replaceAll('-','')}))}]});
    }
  }
  return {calendar,firstDay,rosterByDay,packets,disclosureSnapshots:[],source:'synthetic'};
}
const run=(change=()=>{},when=now)=>{const f=fixture();change(f);return audit(f,{now:when});};
test('counts five consecutive declared open sessions, not weekdays or successful days, with 20 strictly prior closes',()=>{
  const r=run();assert.deepEqual(r.sessions.map(x=>x.day),['2024-12-02','2024-12-03','2024-12-05','2024-12-06','2024-12-09']);
  assert.equal(r.status,'inputs-covered');assert.equal(r.source,'synthetic');assert.deepEqual(r.counts,
    {planned:15,covered:15,cashOnly:0,degraded:0,missing:0,invalid:0,pending:0});
  assert.equal(r.sessions[0].slots[0].rows[0].officialDisclosurePins,0);
});
test('an omitted session on the calendar is not inferred closed and prehistory must actually contain 20 sessions',()=>{
  assert.throws(()=>run(f=>delete f.calendar['2024-12-04']));
  assert.throws(()=>run(f=>f.firstDay='2024-10-30'));
  assert.throws(()=>run(f=>f.calendar['2024-12-07']=short));
});
test('a duplicate cannot replace another packet; a missing slot is counted even when all subsequent days are OK',()=>{
  const r=run(f=>{f.packets[0]=structuredClone(f.packets[1]);});
  assert.equal(r.status,'incomplete');assert.equal(r.counts.missing,1);assert.equal(r.counts.invalid,1);
  assert.equal(r.sessions[0].slots[1].state,'ambiguous-packet');
});
test('a missing middle session is reported by date even if length and latest daily close look adequate',()=>{
  const r=run(f=>{const d=f.packets[6].daily[0];d.bars.splice(10,1);d.bars.unshift({...flat,date:'20241001'});});
  const row=r.sessions[2].slots[0].rows[0];assert.deepEqual(row.issues,['daily-gap']);assert.equal(row.missingDailyDates.length,1);
  assert.equal(r.counts.degraded,1);assert.equal(r.counts.covered,14);
});
test('a missing middle 30-minute bar is not hidden by a fresh last bar',()=>{
  const r=run(f=>f.packets[2].facts[0].bars.splice(1,1));
  const row=r.sessions[0].slots[2].rows[0];assert.deepEqual(row.issues,['intraday-gap']);
  assert.deepEqual(row.missingBarStarts,['2024-12-02T00:30:00.000Z']);
});
test('a missing holding or cash mislabel does not disappear when checking only supplied rows',()=>{
  const r=run(f=>f.packets[0].draft.rows=[]);assert.equal(r.sessions[0].slots[0].rosterIssue,'roster-mismatch');
  assert.ok(r.sessions[0].slots[0].rows[0].issues.includes('missing-or-duplicate-symbol'));
  const q=run(f=>{for(const k in f.rosterByDay)f.rosterByDay[k]=[];for(const p of f.packets){p.portfolioBaseline.symbols=[];p.draft.rows[0].currentBps=0;}});
  assert.equal(q.status,'cash-no-symbols');assert.equal(q.counts.covered,0);assert.equal(q.counts.cashOnly,15);
  const m=run(f=>{f.rosterByDay[f.firstDay]=[];f.packets[0].portfolioBaseline.symbols=[];});
  assert.equal(m.sessions[0].slots[0].rosterIssue,'roster-mismatch');
});
test('malformed, delayed/future and wrong-source packets cannot make an upcoming session complete',()=>{
  const noInput=run(f=>f.packets=[],new Date('2024-12-02T00:31:00Z'));assert.equal(noInput.status,'in-progress');
  assert.equal(noInput.sessions[0].slots[0].state,'pending');assert.equal(noInput.sessions[0].slots[1].state,'upcoming');
  const invalid=run(f=>f.packets[0].draft.market='US');assert.equal(invalid.counts.invalid,1);
  const before=run(()=>{},new Date('2024-11-30T00:00:00Z'));assert.equal(before.unassignedPackets,15);assert.equal(before.counts.covered,0);
});
test('source issue, future daily rows, duplicate intraday OHLC labels and ambiguous pricing stay degraded',()=>{
  const result=run(f=>{
    f.packets[0].issues.push({symbol,issue:'history'});
    f.packets[1].daily[0].bars.push({...flat,date:'20241202'});
    f.packets[2].facts[0].bars.push(f.packets[2].facts[0].bars[0]);
    f.packets[3].facts[0].bars[0].v=0;
  });
  assert.equal(result.counts.degraded,4);
  assert.deepEqual(result.sessions[0].slots[0].rows[0].issues,['provider-issue']);
});
test('an issuer-linked cached filing must match frozen evidence; a future capture, stock mismatch or invented pin does not count',()=>{
  const r=run(f=>{
    const id='20241202000123',day='2024-12-02',url='https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+id;
    const at='2024-12-02T00:40:00.000Z',title='가상 공시',filing={filingId:id,symbol,publishedDate:day,corpCode:'12345678',title,url};
    f.disclosureSnapshots=[{version:1,source:'OpenDART',complete:true,day,checkedAt:at,currentMaterial:[filing],conflicts:[]}];
    const pin={source:'OpenDART',id:'krx:opendart:'+id,filingId:id,symbol,publishedDate:day,observedAt:at,title,url};
    for(const p of f.packets)p.independentEvidence={[symbol]:[structuredClone(pin)]};
    f.packets[2].independentEvidence[symbol][0].symbol='111111';
    f.packets[3].independentEvidence[symbol][0].title='changed';
  });
  assert.deepEqual(r.sessions[0].slots.map(s=>s.rows[0].officialDisclosurePins),[0,1,0]);
  assert.equal(r.sessions[1].slots[0].rows[0].officialDisclosurePins,0);
});
test('an independently frozen per-slot roster may change without rewriting the daily expected set',()=>{
  const r=run(f=>{const p=f.packets[1];p.portfolioBaseline.symbols=[];p.draft.rows[0].currentBps=0;
    f.rosterBySlot={[p.draft.rows[0].quoteAt]:[]};});
  assert.equal(r.counts.cashOnly,1);assert.equal(r.counts.covered,14);
  assert.throws(()=>run(f=>f.rosterBySlot={'2024-12-01T00:30:00.000Z':[]}));
});
test('archive CLI reads fixed named packets, never credits a misplaced file, and flags malformed evidence without exposing it',async t=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path'),{tmpdir}=await import('node:os'),{spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url'),script=fileURLToPath(new URL('../scripts/krx-paper-input-audit.mjs',import.meta.url));
  const dir=await mkdtemp(join(tmpdir(),'market-desk-audit-')),kr=join(dir,'kr'),config=join(dir,'plan.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const runCli=arg=>spawnSync(process.execPath,[script,arg],{encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:dir}});
  assert.equal(JSON.parse(runCli('--example-plan').stdout).source,'synthetic');
  const f=fixture(),{packets,disclosureSnapshots,...plan}=f;
  await writeFile(config,JSON.stringify({...plan,version:1}));
  assert.equal(runCli(config).status,2);
  const paths=[];
  for(const p of packets){const day=p.draft.checkedAt.slice(0,10),slot=Math.floor(Date.parse(p.draft.checkedAt)/half)*half;
    const folder=join(kr,day);await mkdir(folder,{recursive:true});const path=join(folder,iso(slot).slice(11,16).replace(':','')+'Z.json');
    paths.push(path);await writeFile(path,JSON.stringify(p));}
  const good=runCli(config);assert.equal(good.status,0);assert.equal(JSON.parse(good.stdout).counts.covered,15);
  await writeFile(paths[0],JSON.stringify(packets[1]));
  await mkdir(join(kr,'disclosures'));await writeFile(join(kr,'disclosures',plan.firstDay+'.json'),'private-malformed-do-not-echo');
  const bad=runCli(config),report=JSON.parse(bad.stdout);
  assert.equal(bad.status,2);assert.equal(report.archiveState,'unreadable-archive');assert.equal(report.counts.covered,14);
  assert.deepEqual(report.archiveErrors.map(x=>x.kind),['packet','disclosure']);assert.ok(!bad.stdout.includes('private-malformed'));
});

test('every archived intraday candle is completed and ordered at the audited slot, even extra rows',()=>{
 const bad=run(f=>f.packets[0].facts[0].bars.push({...flat,t:'2024-12-02T01:00:00.000Z',h:200,c:190}));
 assert.equal(bad.counts.covered,14);assert.deepEqual(bad.sessions[0].slots[0].rows[0].issues,['intraday-gap']);
 for(const extra of ['2024-12-02T00:30:00.000Z','2024-12-02T00:00:00.000Z','2024-11-30T00:30:00.000Z','2024-11-29T00:01:00.000Z']){
  const r=run(f=>f.packets[0].facts[0].bars.push({...flat,t:extra}));
  assert.equal(r.counts.degraded,1,extra);
 }
 const valid=run(f=>f.packets[0].facts[0].bars.unshift({...flat,t:'2024-11-29T01:00:00.000Z'}));
 assert.equal(valid.status,'inputs-covered');assert.equal(valid.counts.covered,15);
});

test('malformed extra daily candles do not make an archived packet complete',()=>{
 for(const date of ['20240931','20241027','20241025']){
   const r=run(f=>f.packets[0].daily[0].bars.unshift({...flat,date,...(date==='20241025'?{v:0}:{})}));
   assert.equal(r.counts.degraded,1,date);assert.ok(r.sessions[0].slots[0].rows[0].issues.includes('daily-gap'));
 }
 const valid=run(f=>f.packets[0].daily[0].bars.unshift({...flat,date:'20241025'}));
 assert.equal(valid.status,'inputs-covered');
});
