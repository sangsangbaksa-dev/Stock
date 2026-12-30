import test from 'node:test';
import assert from 'node:assert/strict';
import {compareKrxResearch} from '../public/krx-research.js';

function fixture({fall=false}={}) {
  const sessions=[], calendar={};
  for(let ts=Date.UTC(2025,0,6);sessions.length<108;ts+=86400000) {
    const date=new Date(ts).toISOString().slice(0,10),dow=new Date(ts).getUTCDay();
    if(!dow||dow===6) continue;
    calendar[date]={open:'09:00',close:'15:30'};
    const i=sessions.length, universe={}, quotes={};
    for(let k=0;k<12;k++){
      const s=String(1000+k).padStart(6,'0'), close=12000+i*(fall?-40:40+k);
      universe[s]={state:'eligible',sector:'sector-'+Math.floor(k/3),sellTaxBps:18};
      quotes[s]={open:close-10,close,signalClose:close,openVolume:100000,halted:false,corporateAction:false};
    }
    sessions.push({date,universe,quotes});
  }
  return {initialKrw:1000000,feeBps:5,slippageBps:15,participationBps:50,sessions,calendar,
    holdoutStart:sessions[63].date,source:'테스트용 가상 자료',inputKind:'synthetic'};
}

test('compares frozen and rebalanced portfolios at identical holdout times with double costs',()=>{
  const a=fixture(), out=compareKrxResearch(a);
  assert.equal(out.status,'synthetic-only');
  assert.equal(out.holdout.commonFrames,45);
  assert.equal(out.holdout.start,a.sessions[63].date);
  assert.equal(out.variants['fixed-1'].fills,10);
  assert.ok(out.variants['fixed-2'].costKrw>out.variants['fixed-1'].costKrw);
  assert.ok(out.variants['fixed-2'].returnPct<out.variants['fixed-1'].returnPct);
  assert.ok(Object.values(out.variants).every(v=>v.reconciled&&v.latestCommon));
});

test('downturn hypothesis can stand aside without allocating to other stocks',()=>{
  const out=compareKrxResearch(fixture({fall:true}));
  assert.equal(out.rounds.weakBreadth,out.rounds.evaluated);
  assert.equal(out.variants['filtered-1'].fills,0);
  assert.equal(out.variants['filtered-1'].returnPct,0);
  assert.ok(out.variants['momentum-1'].fills>0);
});

test('today signal close cannot choose today holdings or trade missing opening volume',()=>{
  const a=fixture(), b=structuredClone(a), c=structuredClone(a);
  const first=a.sessions[63],symbol=Object.keys(first.quotes)[0];
  b.sessions[63].quotes[symbol].signalClose=99999999;
  for(const q of Object.values(c.sessions[63].quotes)) q.openVolume=0;
  assert.equal(compareKrxResearch(a).variants['fixed-1'].returnPct,compareKrxResearch(b).variants['fixed-1'].returnPct);
  const missed=compareKrxResearch(c);
  assert.equal(missed.variants['fixed-1'].fills,0);
  assert.equal(missed.variants['fixed-1'].blockedRounds,1);
  assert.equal(missed.status,'synthetic-only');
});

test('rejects incomplete calendar, missing warmup, ambiguous costs and invalid listing flag',()=>{
  const a=fixture(),b=structuredClone(a),c=structuredClone(a),d=structuredClone(a);
  b.sessions.splice(30,1);
  c.holdoutStart=c.sessions[62].date;
  d.sessions[1].universe['001000'].state='unknown';
  assert.throws(()=>compareKrxResearch(b),/시간순/);
  assert.throws(()=>compareKrxResearch(c),/63거래일/);
  assert.throws(()=>compareKrxResearch(d),/적격/);
  assert.throws(()=>compareKrxResearch({...a,slippageBps:0,feeBps:0}),/거래비용/);
});

test('a corporate action on a held name stops comparable valuation instead of manufacturing loss',()=>{
  const a=fixture(), k='001011';
  a.sessions[66].quotes[k].corporateAction=true;
  a.sessions[66].quotes[k].close=6000;
  const out=compareKrxResearch({...a,inputKind:'historical-unverified'});
  assert.equal(out.status,'incomplete');
  assert.equal(out.holdout.commonFrames,3);
  assert.equal(out.variants['fixed-1'].paused,true);
  assert.equal(out.variants['fixed-1'].markedAt,a.sessions[65].date);
});

test('the public example is clearly synthetic and its result is deterministic',async()=>{
  const {makeKrxResearchDemo}=await import('../public/krx-research-demo.js');
  const a=compareKrxResearch(makeKrxResearchDemo());
  assert.equal(a.status,'synthetic-only');
  assert.equal(a.holdout.sessions,75);
  assert.equal(a.holdout.commonFrames,75);
  assert.equal(a.rounds.weakBreadth>0,true);
  assert.deepEqual(a,compareKrxResearch(makeKrxResearchDemo()));
});

test('the strategy category leads from the landing to the offline lab without network or form permissions',async()=>{
  const {readFile}=await import('node:fs/promises');
  const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
  assert.match(await read('landing.html'),/href="\/\?view=comparison">전략 연구/);
  const desk=await read('index.html');
  assert.match(desk,/<nav[^>]+data-desk-section="comparison"[^>]*>[\s\S]*?href="\/research\.html">전략 실험실[\s\S]*?<\/nav>/);
  const page=await read('research.html');
  assert.match(page,/connect-src 'none'/);
  assert.match(page,/form-action 'none'/);
  const script=await read('research.js');
  const worker=await read('krx-research-worker.js');
  assert.doesNotMatch(script+worker,/\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage)\b/);
});

test('reports stock exposure and rebases complete monthly returns to preceding shared close',()=>{
  const out=compareKrxResearch(fixture({fall:true}));
  assert.equal(out.variants['filtered-1'].meanStockWeightPct,0);
  assert.equal(out.variants['filtered-1'].zeroStockCloses,45);
  assert.ok(out.variants['fixed-1'].meanStockWeightPct>70);
  assert.ok(out.monthly.length>=2);
  assert.ok(out.monthly.every(p=>p.complete&&p.returnPct['filtered-1']===0));
  const compounded=100*(out.monthly.reduce((value,m)=>value*(1+m.returnPct['fixed-1']/100),1)-1);
  assert.ok(Math.abs(compounded-out.variants['fixed-1'].returnPct)<1e-8);
});

test('does not publish a monthly number with a missed close or a missing previous-month endpoint',()=>{
  const a=fixture(), firstMonth=a.holdoutStart.slice(0,7);
  const last=a.sessions.findLast(r=>r.date.startsWith(firstMonth));
  for(const q of Object.values(last.quotes)) q.close=null;
  const out=compareKrxResearch({...a,inputKind:'historical-unverified'});
  assert.equal(out.status,'incomplete');
  assert.equal(out.monthly[0].commonFrames,out.monthly[0].sessions-1);
  assert.equal(out.monthly[0].returnPct['momentum-1'],null);
  assert.equal(out.monthly[1].commonFrames,out.monthly[1].sessions);
  assert.equal(out.monthly[1].returnPct['fixed-1'],null);
});

test('compact input preserves the complete comparison with explicit zero and missing values',async()=>{
  const {packKrxResearch}=await import('../public/krx-research.js');
  const a=fixture(),s='001011';
  a.sessions[64].quotes[s].close=null;
  a.sessions[68].quotes[s].openVolume=0;
  a.sessions[68].universe[s].sellTaxBps=0;
  a.sessions[70].universe['001000'].state='excluded';
  const packed=JSON.parse(JSON.stringify(packKrxResearch(a)));
  assert.equal(packed.format,'krx-research-compact-v1');
  assert.deepEqual(compareKrxResearch(packed),compareKrxResearch(a));
  assert.ok(JSON.stringify(packed).length<JSON.stringify(a).length/2);
});

test('rejects malformed compact rows, references, duplicate instruments and unknown versions',async()=>{
  const {packKrxResearch}=await import('../public/krx-research.js');
  const ok=packKrxResearch(fixture());
  const bads=[a=>{a.days[0][1].push(a.days[0][1][0])},a=>{a.days[0][2].push(a.days[0][2][0])},
    a=>{a.days[0][2][0][0]=-1},a=>{a.days[0][1][0][1]=999},a=>{a.days[0][2][0][5]=4},
    a=>{a.days[0][1][0][2]=null},a=>{a.format='unknown'},a=>{a.symbols.push(a.symbols[0])}];
  for(const edit of bads){
    const a=structuredClone(ok);
    edit(a);
    assert.throws(()=>compareKrxResearch(a),/축약 JSON|형식/);
  }
});

test('matched momentum shares the same entry count and risk-off cash policy without ex-post matching',()=>{
  const falling=compareKrxResearch(fixture({fall:true}));
  assert.equal(falling.variants['matched-1'].fills,0);
  assert.equal(falling.variants['matched-1'].zeroStockCloses,falling.holdout.sessions);
  assert.ok(falling.variants['momentum-1'].fills>0);
  const base=fixture(), end=base.sessions[62].date;
  // One high-rank, very volatile symbol is rejected by the filter, but remains in ranked momentum.
  const volatile='001011';
  for(const [i,row] of base.sessions.entries()){
    if(row.date>end) break;
    row.quotes[volatile].signalClose=i%2?8000:16000+i*85;
  }
  const out=compareKrxResearch(base);
  assert.equal(Object.keys(out.variants).length,8);
  assert.equal(out.variants['matched-1'].reconciled,true);
  assert.equal(out.variants['filtered-1'].reconciled,true);
  assert.notEqual(out.variants['matched-1'].returnPct,out.variants['filtered-1'].returnPct);
});

test('weekly ranking keeps a full 63-close history and stable ties regardless of input key order',()=>{
  const mixed=fixture();
  // Earliest required close affects only the first round; an invalid later
  // close also changes eligibility even when that value is outside the 20-day trend.
  for(const symbol of ['001000','001001','001002','001003'])mixed.sessions[0].quotes[symbol].signalClose=null;
  const first=compareKrxResearch(mixed);
  assert.equal(first.rounds.skipped,1);
  assert.equal(first.rounds.weakCoverage,1);
  assert.ok(first.rounds.evaluated>0);

  const tied=fixture();
  for(const [i,day] of tied.sessions.entries()) for(const q of Object.values(day.quotes)){
    q.signalClose=20000+i*45; // Tie on signal; execution quotes remain different.
  }
  const reversed={...tied,sessions:tied.sessions.map(row=>({...row,
    universe:Object.fromEntries(Object.entries(row.universe).reverse()),
    quotes:Object.fromEntries(Object.entries(row.quotes).reverse()),
  }))};
  assert.deepEqual(compareKrxResearch(reversed),compareKrxResearch(tied));
});

test('an execution-day corporate action on an unowned candidate blocks the round, not future valuation',()=>{
  const data=fixture(), first=data.sessions[63];
  first.quotes['001011'].corporateAction=true;
  const result=compareKrxResearch({...data,inputKind:'historical-unverified'});
  assert.equal(result.status,'incomplete');
  assert.equal(result.holdout.commonFrames,result.holdout.sessions);
  assert.equal(result.variants['fixed-1'].fills,0,'the fixed basket never retries its missed first entry');
  assert.equal(result.variants['fixed-1'].blockedRounds,1);
  assert.equal(result.variants['momentum-1'].blockedRounds,1);
  assert.ok(result.variants['momentum-1'].fills>0,'a later planned round can fill');
  assert.ok(Object.values(result.variants).every(v=>!v.paused&&v.latestCommon));
});


test('past-data runs and packing refuse a session before its stated KST close',async()=>{
  const {packKrxResearch}=await import('../public/krx-research.js');
  const input=fixture(), last=input.sessions.at(-1).date;
  input.calendar[last].close='14:45'; // Use the supplied early close, not a hard-coded 15:30.
  const historical={...input,inputKind:'historical-unverified'};
  const close=Date.parse(last+'T14:45:00+09:00');
  for(const f of [packKrxResearch,compareKrxResearch]){
    assert.throws(()=>f(historical,{asOf:close-1}),/장 마감이 지난 거래일/);
    assert.doesNotThrow(()=>f(historical,{asOf:close}));
    assert.doesNotThrow(()=>f(input,{asOf:close-60000}));
  }
  assert.throws(()=>compareKrxResearch(packKrxResearch(historical,{asOf:close}),{asOf:close-1}),/장 마감이 지난 거래일/);
});

test('marks the price-only return basis and does not silently discard explicit dividend amounts',async()=>{
  const {packKrxResearch}=await import('../public/krx-research.js');
  const a=fixture();
  const result=compareKrxResearch(a);
  assert.equal(result.returnBasis,'net-price-excluding-dividends-and-cash-interest');
  assert.ok(result.limitations.some(line=>line.includes('배당과 예수금 이자')));
  const quote=Object.values(a.sessions.at(-1).quotes)[0];
  for(const amount of [1000,0,null]){
    quote.cashDividendPerShareKrw=amount;
    assert.throws(()=>compareKrxResearch(a),/현금배당 금액 입력은 지원하지 않습니다/);
    assert.throws(()=>packKrxResearch(a),/현금배당 금액 입력은 지원하지 않습니다/);
  }
});

test('position sizing changes exposure; a missing close never becomes a zero daily return',()=>{
  const input=fixture(), base=compareKrxResearch(input), half=compareKrxResearch(input,{targetBps:400});
  assert.equal(half.targetBps,400);
  assert.ok(half.variants['fixed-1'].meanStockWeightPct<base.variants['fixed-1'].meanStockWeightPct);
  assert.ok(Number.isFinite(half.variants['fixed-1'].annualSharpe));
  assert.ok(half.dailyMarks.every(row=>row.equities));
  for(const q of Object.values(input.sessions[85].quotes))q.close=null;
  const incomplete=compareKrxResearch(input);
  assert.equal(incomplete.dailyMarks[85-63].equities,null);
  assert.equal(incomplete.variants['fixed-1'].annualSharpe,null);
});

test('historical research cannot erase a known trading day from both data and calendar',async()=>{
 const {makeKrxResearchDemo}=await import('../public/krx-research-demo.js');
 const {isKrxSession}=await import('../public/krx-sessions.js');
 const {readKrxResearchInput}=await import('../public/krx-research.js');
 const input=makeKrxResearchDemo(),dates=[],calendar={};
 for(let t=Date.UTC(2026,0,1);dates.length<input.sessions.length;t+=864e5){
  const day=new Date(t).toISOString().slice(0,10);
  if(isKrxSession(day)){dates.push(day);calendar[day]={open:'09:00',close:'15:30'};}else calendar[day]=null;
 }
 const historical={...input,inputKind:'historical-unverified',source:'합성 거래일 누락 검증',calendar,holdoutStart:dates[63],sessions:input.sessions.map((r,i)=>({...r,date:dates[i]}))};
 const opts={asOf:Date.parse('2026-12-31T10:00:00Z')};
 assert.equal(readKrxResearchInput(historical,opts).sessions.length,138);
 const removed=historical.sessions[75].date,missing=structuredClone(historical);
 delete missing.calendar[removed];missing.sessions=missing.sessions.filter(r=>r.date!==removed);
 assert.throws(()=>readKrxResearchInput(missing,opts),/거래일 표가 누락/);
 missing.calendar[removed]=null;
 assert.throws(()=>readKrxResearchInput(missing,opts),/거래일 표가 누락/);
 // Synthetic calendar experiments still use their own explicit schedule.
 assert.equal(readKrxResearchInput({...missing,inputKind:'synthetic'},opts).sessions.length,137);
});

test('known delayed opening cannot manufacture a historical completed equity day before the exchange opens',async()=>{
 const {makeKrxResearchDemo}=await import('../public/krx-research-demo.js'),{isKrxSession}=await import('../public/krx-sessions.js'),{compareKrxResearch,packKrxResearch}=await import('../public/krx-research.js');
 const original=makeKrxResearchDemo(),days=[],calendar={};for(let t=Date.parse('2027-01-04T00:00:00Z');days.length<121;t-=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d)){days.unshift(d);calendar[d]={open:d==='2027-01-04'?'10:00':'09:00',close:'15:30'};}else calendar[d]=null;}
 const input={...original,inputKind:'historical-unverified',source:'synthetic delayed-open fixture',calendar,holdoutStart:days[63],sessions:original.sessions.slice(0,121).map((r,i)=>({...r,date:days[i]}))},early={asOf:Date.parse('2027-01-04T09:45:00+09:00')};
 assert.throws(()=>compareKrxResearch(input,early),/장 마감/);
 const bad=structuredClone(input);bad.calendar['2027-01-04']={open:'09:00',close:'09:30'};
 assert.throws(()=>compareKrxResearch(bad,early),/2027-01-04 확인된 개장 시각/);assert.throws(()=>packKrxResearch(bad,early),/확인된 개장 시각/);
 assert.doesNotThrow(()=>compareKrxResearch(input,{asOf:Date.parse('2027-01-04T16:00:00+09:00')}));
 assert.doesNotThrow(()=>compareKrxResearch({...bad,inputKind:'synthetic'},early));
});
