import test from 'node:test';
import assert from 'node:assert/strict';
import {tearSheet,returnsFromMarks,researchTearSheets,probabilisticSharpe,deflatedSharpe,signFlipPValue,benjaminiHochberg,
  walkForward,walkForwardPaired,robustnessGate,normalCdf,normalInv,studentTCdf,studentTInv} from '../public/krx-quant-stats.js';
import {krxFactorCheck,spearman} from '../public/krx-factor-check.js';
import {compareKrxResearch,readKrxResearchInput} from '../public/krx-research.js';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';

function sample(){
  let x=7;const rnd=()=>{x=(x*1103515245+12345)%2147483648;return x/2147483648;};
  const rs=[],bs=[];
  for(let i=0;i<300;i++){const b=(rnd()-0.5)*0.03;bs.push(b);rs.push(0.0004+0.8*b+(rnd()-0.5)*0.01);}
  const mk=a=>({returns:a.map((r,i)=>({date:'d'+i,r})),gaps:0,sessions:a.length});
  return {rs,bs,mk};
}
const near=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);

// Reference values computed with QuantStats 0.0.86 on the same series
// (sharpe, sortino, max_drawdown, volatility, win_rate, profit_factor, greeks, information_ratio, PSR).
test('tear sheet matches QuantStats 0.0.86 on a fixed series',()=>{
  const {rs,bs,mk}=sample(),t=tearSheet(mk(rs),mk(bs));
  near(t.sharpe,0.505217);near(t.sortino,0.73111);near(t.maxDrawdown,0.085477);
  near(t.volatility,0.123747);near(t.winRate,0.51);near(t.profitFactor,1.078281);
  near(t.versus.beta,0.8200037886,1e-8);near(t.versus.informationRatio,1.0048171322,1e-8);
  near(probabilisticSharpe(rs),0.70883,1e-5);
});

test('missing closes break the return chain instead of becoming 0%',()=>{
  const marks=[{date:'a',equities:{x:101}},{date:'b',equities:null},{date:'c',equities:{x:99}},{date:'d',equities:{x:100}}];
  const s=returnsFromMarks(marks,'x',100);
  assert.deepEqual(s.returns.map(r=>r.date),['a','d']);
  assert.equal(s.gaps,1);
  assert.equal(tearSheet(s).complete,false);
});

test('deflated Sharpe gets stricter as more trials are declared',()=>{
  const {rs}=sample();
  const one=deflatedSharpe(rs,{trials:1}),many=deflatedSharpe(rs,{trials:100});
  assert.ok(many.thresholdAnnual>one.thresholdAnnual);
  assert.ok(many.probability<one.probability);
});

test('sign-flip p-value is deterministic and detects a planted edge',()=>{
  const noise=Array.from({length:120},(_,i)=>Math.sin(i*1.7)*0.01);
  const edge=noise.map(x=>x+0.004);
  assert.equal(signFlipPValue(noise),signFlipPValue(noise));
  assert.ok(signFlipPValue(edge)<0.01);
  assert.ok(signFlipPValue(noise)>0.05);
});

test('Benjamini-Hochberg keeps order and nulls',()=>{
  const q=benjaminiHochberg([0.01,null,0.04,0.03]);
  assert.equal(q[1],null);
  near(q[0],0.03,1e-12);near(q[2],0.04,1e-12);near(q[3],0.04,1e-12);
});

test('normal helpers are consistent',()=>{
  for(const p of [0.01,0.2,0.5,0.9,0.999])near(normalCdf(normalInv(p)),p,1e-6);
  assert.equal(walkForward([1,2,3]),null);
});

test('research output carries tear sheets, gate and factor check without touching selection',()=>{
  const r=compareKrxResearch(makeKrxResearchDemo());
  assert.equal(Object.keys(r.tearSheets).length,8);
  assert.equal(r.tearSheets['fixed-1'].versus,undefined);
  assert.deepEqual(r.robustness.map(x=>x.strategy),['momentum','matched','filtered']);
  for(const row of r.robustness)assert.ok(['survived','rejected','insufficient'].includes(row.verdict));
  assert.equal(r.factorCheck.kind,'factor-check');
  // Some stressed demo fills are partial. Returns remain descriptive, but
  // the gate cannot give a decision on the claimed fully executed strategy.
  assert.equal(r.robustness[0].verdict,'insufficient');assert.ok(r.robustness[0].reasons.includes('execution-unverified'));
});

test('factor check ignores data after each horizon (no look-ahead)',()=>{
  const input=makeKrxResearchDemo();
  const config={...input,cutoff:63};
  const base=krxFactorCheck(config);
  // Change every price in the last session: only horizons that reach it may move.
  const last=input.sessions.length-1,changed=structuredClone(input);
  for(const q of Object.values(changed.sessions[last].quotes)){q.close*=2;q.open*=2;q.signalClose*=2;}
  const after=krxFactorCheck({...changed,cutoff:63});
  const lastDate=input.sessions[last].date;
  for(const f of Object.keys(base.factors))for(const h of base.horizons){
    base.factors[f][h].rows.forEach((row,i)=>{
      const other=after.factors[f][h].rows[i];
      const idx=input.sessions.findIndex(s=>s.date===row.entryDate);
      if(idx+h-1<last&&row.signalDate<lastDate)assert.deepEqual(other.ic,row.ic);
    });
  }
});

test('decision edge skips overlapping windows on one symbol and needs a real sample',async()=>{
  const {decisionEdge}=await import('../public/krx-quant-stats.js');
  const row=(symbol,decision,entryDay,exitDay,netBps)=>({symbol,decision,nextSessionOpen:{state:'scored',entryDay,exitDay,netBps}});
  const rounds=[{checkedAt:'2026-11-01T00:00:00Z',rows:[row('005930','change','2026-11-02','2026-11-06',40),
    row('000660','hold','2026-11-02','2026-11-03',-10),{symbol:'035420',decision:'change',nextSessionOpen:{state:'pending'}}]},{checkedAt:'2026-11-03T00:00:00Z',rows:[row('005930','change','2026-11-04','2026-11-10',90)]}];
  const e=decisionEdge(rounds);
  assert.equal(e.overlappingSkipped,1);
  assert.equal(e.all.n,2);
  assert.equal(e.verdict,'insufficient-sample');
  const many=[{checkedAt:'2026-09-30T00:00:00Z',rows:Array.from({length:30},(_,i)=>row(String(900001+i),'change','2026-10-01','2026-10-05',25+(i%5)))}];
  const blocked=decisionEdge(many);
  assert.equal(blocked.all.n,30);
  assert.equal(blocked.all.blockCount,1);
  assert.equal(blocked.verdict,'insufficient-sample');
  const datePlus=days=>new Date(Date.UTC(2026,9,1+days)).toISOString().slice(0,10);
  const independent=[{checkedAt:'2026-09-30T00:00:00Z',rows:Array.from({length:30},(_,i)=>row(String(900001+i),'change',datePlus(2*i),datePlus(2*i+1),25+(i%5)))}];
  const acrossDates=decisionEdge(independent);
  assert.equal(acrossDates.all.blockCount,30);
  assert.equal(acrossDates.verdict,'edge-observed');
});

function makeFrozenCohort({size=21,length=168}={}){
  const symbols=Array.from({length:size},(_,k)=>'S'+String(k+1).padStart(2,'0'));
  const sessions=[];
  let d=new Date('2025-01-06T12:00:00Z');
  while(sessions.length<length){
    if(d.getUTCDay()>=1&&d.getUTCDay()<=5){
      const n=sessions.length;
      sessions.push({date:d.toISOString().slice(0,10),
        universe:Object.fromEntries(symbols.map(s=>[s,{state:'eligible'}])),
        quotes:Object.fromEntries(symbols.map((s,k)=>[s,{signalClose:100*(1+(k+1)/1000)**n,open:100,close:100+k,openVolume:100000,halted:false,corporateAction:false}]))});
    }
    d.setUTCDate(d.getUTCDate()+1);
  }
  return {sessions,cutoff:63,feeBps:0,slippageBps:0};
}

test('future gaps cannot promote a lower-ranked stock or change turnover on a previously frozen signal',()=>{
  const baseline=makeFrozenCohort();
  const changed=structuredClone(baseline);
  // Missing execution close, but independently observed adjusted signal
  // close remains valid for future signals. Historical halts are tested separately.
  changed.sessions[63].quotes.S21.close=null;
  changed.sessions[63].quotes.S17.close=2000;
  const before=krxFactorCheck(baseline).factors.momentum63[1];
  const after=krxFactorCheck(changed).factors.momentum63[1];
  const a=after.rows[0];
  assert.deepEqual(a.quantileCoverage.at(-1),{expected:4,observed:3});
  assert.equal(a.observed,20);
  assert.equal(a.quantiles.at(-1),null);
  assert.equal(a.spread,null);
  assert.ok(a.reasons.includes('incomplete-quantile'));
  assert.ok(before.rows[0].quantiles.at(-1)>0);
  assert.equal(before.all.completeSpreadSnapshots-after.all.completeSpreadSnapshots,1);
  assert.deepEqual(after.rows.map(r=>r.topTurnover),before.rows.map(r=>r.topTurnover));
});

test('discovery returns end before the first confirmation signal, including 20-day overlapping labels',()=>{
  const checked=krxFactorCheck(makeFrozenCohort()).factors.momentum63;
  for(const h of [1,5,20]){
    const e=checked[h],done=e.rows.filter(r=>!r.pending),half=Math.floor(done.length/2);
    const boundary=done[half].signalDate;
    const kept=done.slice(0,half).filter(r=>r.exitDate<boundary);
    assert.equal(e.split.firstConfirmationSignal,boundary);
    assert.equal(e.split.lastDiscoveryExit,kept.at(-1).exitDate);
    assert.ok(e.split.lastDiscoveryExit<boundary);
    assert.equal(e.discovery.scheduled,kept.length);
    assert.equal(e.split.excludedOverlapping,half-kept.length);
  }
  assert.ok(checked[20].split.excludedOverlapping>0);
});

test('a not-yet-elapsed endpoint stays pending even when no eligible prices exist',()=>{
  const input=makeFrozenCohort();
  for(const s of input.sessions)s.universe={};
  const e=krxFactorCheck(input).factors.momentum63[20];
  assert.ok(e.rows.at(-1).pending);
  assert.equal(e.rows.at(-1).exitDate,null);
  assert.ok(e.rows.at(-1).reasons.includes('horizon-not-elapsed'));
  assert.equal(e.all.observed,0);
});

test('changing only confirmation closing prices can change confirmation but not any discovery statistic',()=>{
  const input=makeFrozenCohort(), h=20;
  const before=krxFactorCheck(input).factors.momentum63[h];
  const changed=structuredClone(input);
  for(const s of changed.sessions){
    if(s.date<before.split.firstConfirmationSignal)continue;
    for(const [name,q] of Object.entries(s.quotes))q.close=160-Number(name.slice(1));
  }
  const after=krxFactorCheck(changed).factors.momentum63[h];
  assert.deepEqual(after.split,before.split);
  assert.deepEqual(after.discovery,before.discovery);
  assert.ok(before.confirmation.spreadMean>0&&after.confirmation.spreadMean<0);
  assert.equal(before.confirmation.icMean,1);
  assert.equal(after.confirmation.icMean,-1);
});

test('five-bucket means and monotonicity require identical dates, not different flat-return days',()=>{
  const input=makeFrozenCohort({size:50,length:85});
  const entryDates=krxFactorCheck(input).factors.momentum63[1].rows.map(r=>r.entryDate);
  assert.equal(entryDates.length,5);
  entryDates.forEach((date,bucket)=>{
    const quotes=input.sessions.find(s=>s.date===date).quotes;
    const codes=Object.keys(quotes);
    for(const symbol of codes)quotes[symbol].close=98+bucket;
    // This date has one complete bucket, but 46/50 outcomes are still
    // available, so the 90% overall guard does not suppress the test.
    for(let b=0;b<5;b++)if(b!==bucket)quotes[codes[b*10]].close=null;
  });
  const partial=krxFactorCheck(input).factors.momentum63[1];
  const firstAvailable=partial.rows.map((r,b)=>r.quantiles[b]);
  assert.equal(spearman([0,1,2,3,4],firstAvailable),1);
  assert.ok(partial.rows.every(r=>r.observed===46&&r.ic===null));
  assert.deepEqual(partial.all.quantileMeans,[null,null,null,null,null]);
  assert.equal(partial.all.completeQuantileSnapshots,0);
  assert.equal(partial.all.monotonic,null);

  const next=makeFrozenCohort({size:50,length:86}).sessions.at(-1);
  assert.equal(next.date>input.sessions.at(-1).date,true);
  for(const q of Object.values(next.quotes))q.close=101;
  input.sessions.push(next);
  const oneCommon=krxFactorCheck(input).factors.momentum63[1];
  assert.equal(oneCommon.all.completeQuantileSnapshots,1);
  for(const mean of oneCommon.all.quantileMeans)near(mean,0.01,1e-12);
  assert.equal(oneCommon.all.monotonic,null);
  assert.equal(oneCommon.all.completeSpreadSnapshots,1);
  assert.equal(oneCommon.all.spreadMean,0);
});

test('Q5−Q1 still uses a date when an unrelated middle bucket is incomplete',()=>{
  const input=makeFrozenCohort({size:20,length:64});
  input.sessions[63].quotes.S10.close=null;
  const summary=krxFactorCheck(input).factors.momentum63[1].all;
  assert.equal(summary.completeQuantileSnapshots,0);
  assert.equal(summary.completeSpreadSnapshots,1);
  near(summary.spreadMean,.16,1e-12);
});

test('backtest overfitting (CSCV) is low for a persistent edge and near a coin flip for noise',async()=>{
  const {backtestOverfitting}=await import('../public/krx-quant-stats.js');
  let x=7;const noise=()=>{x=(x*1103515245+12345)%2147483648;return x/2147483648-.5;};
  const noiseOnly=Array.from({length:8},()=>Array.from({length:1600},()=>noise()*.02));
  const coin=backtestOverfitting(noiseOnly);
  assert.equal(coin.available,true);
  assert.equal(coin.splits,5000);
  assert.ok(coin.probability>.2&&coin.probability<.8,'noise picks a random winner: '+coin.probability);
  const withEdge=noiseOnly.map((s,i)=>i===3?s.map(r=>r+.004):s);
  assert.ok(backtestOverfitting(withEdge).probability<.05);
  assert.equal(backtestOverfitting([noiseOnly[0]]).available,false);
  assert.equal(backtestOverfitting(noiseOnly,{blocks:5}).available,false);
  assert.equal(backtestOverfitting(noiseOnly.map(s=>s.slice(0,60))).available,false);
  assert.equal(backtestOverfitting([[...noiseOnly[0].slice(0,99),NaN,...noiseOnly[0].slice(100)],noiseOnly[1]]).available,false);
  assert.equal(backtestOverfitting(noiseOnly.slice(0,3),{blocks:6}).splits,20,'all C(6,3) splits when small');
});

test('Student t helpers match published critical values and approach the normal curve',()=>{
  near(studentTInv(0.975,4),2.776445,1e-5);near(studentTInv(0.975,10),2.228139,1e-5);near(studentTInv(0.999,29),3.396240,1e-5);
  near(studentTCdf(2,10),0.963306,1e-5);near(studentTCdf(-2,10),1-0.963306,1e-5);
  near(studentTCdf(1.96,1e6),normalCdf(1.96),1e-5);
  assert.equal(studentTCdf(0,5),0.5);
  assert.ok(Number.isNaN(studentTCdf(1,0)));
});

test('factor p-values use the number of confirmation snapshots, not a large-sample normal curve',()=>{
  const r=krxFactorCheck({...makeKrxResearchDemo(),cutoff:63});
  let checked=0;
  for(const row of Object.values(r.factors))for(const e of Object.values(row)){
    const {tStat,observed,effective}=e.confirmation;
    assert.ok(effective<=observed); // 겹치는 보유 기간은 독립 회차로 세지 않는다
    if(tStat===null){assert.equal(e.pValue,null);continue;}
    near(e.pValue,effective>1?2*(1-studentTCdf(Math.abs(tStat),effective-1)):1,1e-9);
    if(tStat)assert.ok(e.pValue>2*(1-normalCdf(Math.abs(tStat))));
    checked++;
  }
  assert.ok(checked>0);
});

test('identical daily returns have no measurable Sharpe instead of an astronomically large one',()=>{
  for(const r of [0.001,0.0003,-0.002]){
    const rs=Array(75).fill(r),sheet=tearSheet({returns:rs.map((x,i)=>({date:'d'+i,r:x})),gaps:0,sessions:75});
    assert.equal(sheet.sharpe,null);
    assert.equal(probabilisticSharpe(rs),null);
    assert.equal(deflatedSharpe(rs),null);
  }
});

test('a top-minus-bottom spread pays a round trip on both legs',()=>{
  const r=krxFactorCheck({...makeKrxResearchDemo(),cutoff:63}),e=r.factors.momentum63[1];
  near(e.netSpreadAfterCosts,e.confirmation.spreadMean-2*r.roundTripBps/10000,1e-12);
});

test('tied scores across quantile boundaries cannot manufacture spread, monotonicity or turnover',()=>{
  const constant=makeFrozenCohort({size:20,length:90});
  for(const s of constant.sessions)for(const q of Object.values(s.quotes))q.signalClose=100;
  const e=krxFactorCheck(constant).factors.momentum63[1];
  assert.ok(e.rows.every(r=>r.reasons.includes('tied-quantile-boundary')));
  assert.equal(e.all.icMean,null);assert.equal(e.all.spreadMean,null);assert.equal(e.netSpreadAfterCosts,null);
  assert.equal(e.all.monotonic,null);assert.equal(e.all.topTurnover,null);assert.equal(e.all.completeQuantileSnapshots,0);
  assert.equal(e.all.tiedQuantileSnapshots,e.rows.length);
  const partial=makeFrozenCohort({size:20,length:90}),codes=Object.keys(partial.sessions[0].quotes);
  for(const s of partial.sessions)s.quotes[codes[4]].signalClose=s.quotes[codes[3]].signalClose;
  const b=krxFactorCheck(partial).factors.momentum63[1];
  assert.ok(b.rows.every(r=>r.reasons.includes('tied-quantile-boundary')&&r.ic!==null));
  assert.equal(b.all.spreadMean,null);assert.equal(b.all.completeQuantileSnapshots,0);
  // Equal scores strictly inside one bucket do not require splitting the tie.
  const within=makeFrozenCohort({size:20,length:90});
  for(const s of within.sessions)s.quotes[codes[1]].signalClose=s.quotes[codes[0]].signalClose;
  const c=krxFactorCheck(within).factors.momentum63[1];
  assert.ok(c.rows.every(r=>!r.reasons.includes('tied-quantile-boundary')));
  assert.ok(c.all.completeQuantileSnapshots>0);
});

test('a missing close cannot stitch a false profitable equity path or conceal a deep drawdown',()=>{
  const input=makeKrxResearchDemo();
  for(const q of Object.values(input.sessions[70].quotes))q.halted=true;
  for(const row of input.sessions.slice(71))for(const q of Object.values(row.quotes)){
    q.open=Math.floor(q.open/2);q.close=Math.floor(q.close/2);q.signalClose=Math.floor(q.signalClose/2);
  }
  const r=compareKrxResearch(input),sheet=r.tearSheets['fixed-1'];
  assert.equal(r.holdout.commonFrames,74);assert.equal(sheet.complete,false);
  assert.equal(sheet.missingMarks,1);assert.equal(sheet.gaps,1);assert.equal(sheet.unavailableReturns,2);
  assert.ok(r.variants['fixed-1'].returnPct<0||r.variants['fixed-1'].return<0||r.variants['fixed-1'].pnl<0,'original mark path shows loss');
  for(const key of ['totalReturn','cagr','maxDrawdown','longestDrawdownSessions','calmar'])assert.equal(sheet[key],null,key);
  assert.equal(r.tearSheets['momentum-1'].versus.excessTotal,null);
  assert.ok(Number.isFinite(sheet.volatility),'observed daily diagnostic remains available');
});

test('a quote shell with no intermediate close is the same missing horizon evidence as no quote',()=>{
  const input=makeKrxResearchDemo(),symbol='900001',i=65;
  const evalRow=v=>krxFactorCheck(readKrxResearchInput(v)).factors.momentum63[5].rows[0];
  const base=evalRow(input);
  assert.equal(base.observed,15);
  const absent=structuredClone(input);delete absent.sessions[i].quotes[symbol];
  const expected=evalRow(absent);
  assert.equal(expected.observed,14);
  assert.ok(expected.reasons.includes('incomplete-quantile'));
  for(const q of [{halted:false,corporateAction:false},{halted:false,corporateAction:false,close:null}]){
    const changed=structuredClone(input);changed.sessions[i].quotes[symbol]=q;
    const actual=evalRow(changed);assert.equal(actual.observed,expected.observed);
    assert.deepEqual(actual.quantileCoverage,expected.quantileCoverage);assert.deepEqual(actual.quantiles,expected.quantiles);
  }
  const noOpen=structuredClone(input);delete noOpen.sessions[i].quotes[symbol].open;
  assert.equal(evalRow(noOpen).observed,base.observed);
});

test('signal lookback missing roster or a historical halt removes the same candidates as a missing quote',()=>{
  const input=makeKrxResearchDemo(),i=10,symbols=Object.keys(input.sessions[i].universe).slice(0,4);
  const baseline=compareKrxResearch(input);
  assert.equal(baseline.weeklyRankIC[0].scorable,15);
  const absent=structuredClone(input);
  for(const s of symbols)delete absent.sessions[i].quotes[s];
  const expected=compareKrxResearch(absent);
  assert.equal(expected.weeklyRankIC[0].scorable,11);
  const row=r=>r.factorCheck.factors.momentum63[1].rows[0];
  assert.equal(row(expected).scored,11);assert.equal(row(expected).ic,null);
  assert.ok(row(expected).reasons.includes('signal-coverage'));
  for(const change of [(r,s)=>delete r.universe[s],(r,s)=>r.quotes[s].halted=true]){
    const modified=structuredClone(input);
    for(const s of symbols)change(modified.sessions[i],s);
    const actual=compareKrxResearch(modified);
    assert.deepEqual(actual.weeklyRankIC[0],expected.weeklyRankIC[0]);
    assert.deepEqual(row(actual),row(expected));
    assert.deepEqual(actual.rounds,expected.rounds);
  }
  const known=structuredClone(input);
  for(const s of symbols){known.sessions[i].universe[s].state='excluded';known.sessions[i].quotes[s].corporateAction=true;}
  const adj=compareKrxResearch(known);
  assert.deepEqual(adj.weeklyRankIC[0],baseline.weeklyRankIC[0]);
  assert.deepEqual(row(adj),row(baseline));
});

test('CSCV treats tied training winners equally, independently of input order',async()=>{
 const {backtestOverfitting}=await import('../public/krx-quant-stats.js');
 const a=[1,2,1,2,1],b=[0,1,0,1,0],c=[-1,0,-1,0,-1],d=[1,-1,1,-1,1];
 const x=[...a,...b,...a,...b].map(v=>v/1024),y=[...a,...b,...c,...d].map(v=>v/1024);
 const one=backtestOverfitting([x,y],{blocks:4}),two=backtestOverfitting([y,x],{blocks:4});
 assert.deepEqual(one,two);assert.equal(one.splits,6);assert.ok(one.tiedSplits>0);assert.equal(one.probability,.25);
 for(const invalid of [[x,y.slice(0,19)],[x,[...y,0]],[x,null]])assert.equal(backtestOverfitting(invalid,{blocks:4}).available,false);
 for(const invalid of [{blocks:4.5},{blocks:22},{blocks:4,maxSplits:0}])assert.equal(backtestOverfitting([x,y],invalid).available,false);
});

test('robustness verdict requires complete execution and the whole stressed date grid',()=>{
 const sessions=[],calendar={};
 for(let ts=Date.UTC(2024,0,1);sessions.length<190;ts+=86400000){
  const day=new Date(ts),date=day.toISOString().slice(0,10);if([0,6].includes(day.getUTCDay())){calendar[date]=null;continue;}
  calendar[date]={open:'09:00',close:'15:30'};
  const i=sessions.length,universe={},quotes={};
  for(let k=0;k<20;k++){
   const s=String(900001+k),pre=k<10?.004+.00005*k:.0001+.00001*k,post=k<10?-.004-.00001*k:.005+.00002*k;
   const price=Math.round(20000*Math.exp(pre*Math.min(i,62)+post*Math.max(0,i-62)));
   universe[s]={state:'eligible',sector:'가상'+Math.floor(k/2),sellTaxBps:20};
   quotes[s]={open:price,close:price,signalClose:price,openVolume:i===63&&k===9?1:1000000,halted:false,corporateAction:false};
  }
  sessions.push({date,universe,quotes});
 }
 const input={sessions,calendar,initialKrw:50000000,feeBps:2,slippageBps:10,participationBps:100,holdoutStart:sessions[63].date,inputKind:'historical-unverified',source:'가상 자료'};
 const out=compareKrxResearch(input);
 assert.equal(out.status,'incomplete');assert.equal(out.holdout.commonFrames,out.holdout.sessions);
 assert.ok(out.robustness.every(v=>v.verdict==='insufficient'&&v.reasons.includes('execution-unverified')&&v.checks.every(c=>c.pass===null)));
 assert.ok(out.robustness[0].checks.some(c=>Number.isFinite(c.value)),'descriptive measures remain available');
 const marks=Array.from({length:60},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),equities:{'fixed-1':1000+i,'fixed-2':1000+i,'momentum-1':1000*Math.exp((i+1)*.01+(i%3)*.001),'momentum-2':i===0?1100:null}}));
 const row=robustnessGate(marks,1000,{strategies:['momentum']})[0];
 assert.equal(row.verdict,'insufficient');assert.equal(row.stressObservations,1);assert.ok(row.reasons.includes('missing-closes'));assert.equal(row.checks.find(c=>c.rule==='cost-stress').value,null);
});

test('CSCV refuses undefined Sharpe rankings regardless of constant return scale',async()=>{
 const {backtestOverfitting}=await import('../public/krx-quant-stats.js');
 const a=Array(20).fill(.001);
 for(const scale of [.002,.003,.004]){
  const p=backtestOverfitting([a,Array(20).fill(scale)],{blocks:4});
  assert.equal(p.available,false);assert.equal(p.invalidSplits,6);assert.equal(p.splits,6);assert.equal(p.probability,undefined);
 }
 const mixed=[...Array(10).fill(.001),...Array.from({length:10},(_,i)=>.001+(i%5-2)*.0001)];
 const p=backtestOverfitting([mixed,Array.from({length:20},(_,i)=>.001+(i%5-2)*.0002)],{blocks:4});
 assert.equal(p.available,false);assert.ok(p.invalidSplits>0&&p.invalidSplits<p.splits);assert.equal(p.probability,undefined);
});

test('CSCV uses centered variance for genuinely tiny nonzero return variation',async()=>{
 const {backtestOverfitting}=await import('../public/krx-quant-stats.js');
 const a=Array.from({length:20},(_,i)=>.001+1e-12*(i%5-2));
 const b=Array.from({length:20},(_,i)=>.001+2e-12*(i%5-2));
 for(const [first,second] of [[a,b],[b,a]]){
  const result=backtestOverfitting([first,second],{blocks:4});
  assert.equal(result.available,true);assert.equal(result.splits,6);assert.equal(result.tiedSplits,0);assert.equal(result.probability,0);
  assert.ok(Math.abs(result.medianLogit-Math.log(2))<1e-12);
 }
});

test('CSCV centered block merges agree with direct sample variance across heterogeneous blocks',async()=>{
 const {backtestOverfitting}=await import('../public/krx-quant-stats.js');
 const series=[
  Array.from({length:20},(_,i)=>.005+Math.floor(i/5)*.0005+(i%5-2)*.0001),
  Array.from({length:20},(_,i)=>.004+Math.floor(i/5)*.0012+(i%5-2)*.0003),
  Array.from({length:20},(_,i)=>.008-Math.floor(i/5)*.001+(i%5-2)*.0004)
 ];
 const score=(list,blocks)=>{const xs=blocks.flatMap(k=>list.slice(k*5,k*5+5));const m=xs.reduce((a,b)=>a+b,0)/xs.length;return m/Math.sqrt(xs.reduce((a,b)=>a+(b-m)**2,0)/(xs.length-1));};
 const logits=[];
 for(let first=0;first<4;first++)for(let second=first+1;second<4;second++){
  const train=[first,second],test=[0,1,2,3].filter(i=>!train.includes(i)),ins=series.map(s=>score(s,train)),oos=series.map(s=>score(s,test));
  const winner=ins.indexOf(Math.max(...ins));assert.equal(ins.filter(v=>v===ins[winner]).length,1);
  const rank=oos.filter(v=>v<oos[winner]).length+1;const w=rank/4;logits.push(Math.log(w/(1-w)));
 }
 logits.sort((a,b)=>a-b);
 const result=backtestOverfitting(series,{blocks:4});assert.equal(result.available,true);assert.equal(result.probability,logits.filter(x=>x<=0).length/6);
 assert.ok(Math.abs(result.medianLogit-(logits[2]+logits[3])/2)<1e-12);
});
test('constant nonzero benchmark cannot acquire beta, annual alpha or shape from floating-point residue',async()=>{
 const mk=a=>({returns:a.map((r,i)=>({date:String(i),r})),gaps:0,sessions:a.length});
 const {sheetRows}=await import('../public/research-quant.js'),cell=(name,sheet)=>sheetRows.find(([label])=>label.startsWith(name))[1](sheet);
 for(const n of [10,300])for(const constant of [.001,-.001,0]){
  const b=Array(n).fill(constant),s=Array.from({length:n},(_,i)=>.002+(i%5-2)*.003);
  const flat=tearSheet(mk(b)),t=tearSheet(mk(s),mk(b));
  assert.equal(flat.volatility,0);assert.equal(flat.sharpe,null);
  assert.equal(flat.skew,null);assert.equal(flat.excessKurtosis,null);
  assert.equal(t.versus.beta,null);assert.equal(t.versus.alphaAnnual,null);
  assert.ok(Number.isFinite(t.versus.excessTotal));assert.ok(t.versus.trackingError>0);
  if(n===300){assert.equal(cell('연환산 알파',t),'—');assert.equal(cell('왜도 / 초과첨도',flat),'— / —');}
 }
});
test('a genuinely varying tiny centered benchmark still supplies finite relative statistics',()=>{
 const mk=a=>({returns:a.map((r,i)=>({date:String(i),r})),gaps:0,sessions:a.length});
 const b=Array.from({length:300},(_,i)=>.001+(i%5-2)*1e-12),s=b.map(x=>.002+2*(x-.001));
 const flat=tearSheet(mk(b)),t=tearSheet(mk(s),mk(b));
 assert.ok(flat.volatility>0);near(flat.skew,0,1e-6);near(flat.excessKurtosis,-1.3,1e-6);
 near(t.versus.beta,2,1e-6);near(t.versus.alphaAnnual,0,1e-8);assert.ok(t.versus.trackingError>0);
});
const browserModule=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('mobile actual tear-sheet table does not display undefined regression statistics',{skip:!browserModule,timeout:45000},async t=>{
 const {readFile}=await import('node:fs/promises'),{chromium}=await import(browserModule),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const page=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://quant.test')return r.abort();if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><main id="host"></main>'});const n=u.pathname.slice(1);if(!/^[a-z0-9-]+\.(js|css)$/.test(n))return r.abort();const body=await readFile(new URL('../public/'+n,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:n.endsWith('.js')?'text/javascript':'text/css',body}):r.fulfill({status:404,body:''});});
 await page.goto('https://quant.test/');
 const actual=await page.evaluate(async()=>{
  const {tearSheet}=await import('/krx-quant-stats.js'),{compareKrxResearch}=await import('/krx-research.js'),{makeKrxResearchDemo}=await import('/krx-research-demo.js'),{renderResearchQuant}=await import('/research-quant.js');
  const r=compareKrxResearch(makeKrxResearchDemo()),mk=a=>({returns:a.map((r,i)=>({date:String(i),r})),gaps:0,sessions:a.length}),fixed=Array(300).fill(.001),active=Array.from({length:300},(_,i)=>.002+(i%5-2)*.003);
  r.tearSheets['fixed-1']=tearSheet(mk(fixed));r.tearSheets['momentum-1']=tearSheet(mk(active),mk(fixed));renderResearchQuant(r,document.querySelector('#host'));
  const table=document.querySelector('[aria-labelledby="rq-sheet-h1"] table'),row=label=>[...table.querySelectorAll('tbody tr')].find(x=>x.querySelector('th').textContent.startsWith(label));
  return {shape:row('왜도').children[1].textContent,beta:row('베타').children[2].textContent,alpha:row('연환산 알파').children[2].textContent,excess:row('첫 바스켓 대비 초과').children[2].textContent};
 });
 assert.deepEqual({...actual,excess:undefined},{shape:'— / —',beta:'—',alpha:'—',excess:undefined});assert.match(actual.excess,/%/);
});


test('rising day share includes observed flat days and never counts unavailable days as flat',async()=>{
 const {sheetRows}=await import('../public/research-quant.js'),display=sheetRows.find(([label])=>label==='상승일 비율')[1];
 const marks=values=>values.map((v,i)=>({date:'d'+i,equities:v===null?null:{'fixed-1':v}}));
 const calc=values=>researchTearSheets(marks(values),1000000,['fixed-1'])['fixed-1'];
 const one=calc(Array(100).fill(1010000));assert.equal(one.observations,100);assert.equal(one.winRate,1);assert.equal(one.risingDayRate,.01);assert.equal(one.flatDays,99);assert.equal(display(one),'1.0%');
 const mixed=calc([1010000,...Array(99).fill(1000000)]);assert.equal(mixed.winRate,.5);assert.equal(mixed.risingDayRate,.01);assert.equal(mixed.flatDays,98);assert.equal(display(mixed),'1.0%');
 const flat=calc(Array(100).fill(1000000));assert.equal(flat.winRate,null);assert.equal(flat.risingDayRate,0);assert.equal(flat.flatDays,100);assert.equal(display(flat),'0.0%');
 const gap=calc([1010000,null,1000000,1000000]);assert.equal(gap.observations,2);assert.equal(gap.risingDayRate,.5);assert.equal(gap.flatDays,1);assert.equal(display(gap),'50.0%');
});

test('unmeasured factor horizons do not shrink the prespecified 12-test family',()=>{
 const symbols=Array.from({length:10},(_,k)=>String(900001+k)),sessions=[],calendar={};
 let seed=1;const rand=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
 for(let date=new Date('2020-01-06T00:00:00Z');sessions.length<121;date=new Date(+date+86400000)){
   if([0,6].includes(date.getUTCDay()))continue;const i=sessions.length,day=date.toISOString().slice(0,10);
   calendar[day]={open:'09:00',close:'15:30'};const rank=symbols.map((s,k)=>({s,v:k*.3+rand()*10})).sort((a,b)=>a.v-b.v);
   sessions.push({date:day,universe:Object.fromEntries(symbols.map((s,k)=>[s,{state:'eligible',sector:'가상 업종 '+k,sellTaxBps:0}])),
     quotes:Object.fromEntries(symbols.map((s,k)=>[s,{signalClose:100000+i*(100+k*100),open:10000,close:i>=64&&date.getUTCDay()===2?null:10000+100*rank.findIndex(x=>x.s===s),openVolume:100000,halted:false,corporateAction:false}]))});
 }
 const out=compareKrxResearch({inputKind:'synthetic',source:'synthetic 12-hypothesis multiple testing',initialKrw:1000000,feeBps:1,slippageBps:1,participationBps:100,holdoutStart:sessions[63].date,calendar,sessions}).factorCheck;
 const rows=Object.values(out.factors).flatMap(f=>Object.values(f)),measured=rows.filter(r=>r.pValue!==null),unmeasured=rows.filter(r=>r.pValue===null);
 assert.equal(rows.length,12);assert.equal(measured.length,4);assert.equal(unmeasured.length,8);
 const one=out.factors.momentum63[1];near(one.pValue,.0805357033,1e-6);near(one.qValue,.2416071099,1e-6);assert.equal(one.verdict,'not-confirmed');
 assert.ok(unmeasured.every(r=>r.qValue===null&&r.verdict!=='consistent'));
});

test('removing contrary frozen-cohort outcomes cannot promote confirmatory inference',()=>{
 const symbols=Array.from({length:10},(_,k)=>String(900001+k)),sessions=[],calendar={};
 let seed=2;const rand=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};
 for(let date=new Date('2020-01-06T00:00:00Z');sessions.length<160;date=new Date(+date+86400000)){
  if([0,6].includes(date.getUTCDay()))continue;const i=sessions.length,day=date.toISOString().slice(0,10);calendar[day]={open:'09:00',close:'15:30'};
  const ranked=[symbols[9],...symbols.slice(0,9).map((s,k)=>({s,v:k*.7+rand()*10})).sort((a,b)=>a.v-b.v).map(x=>x.s)];
  sessions.push({date:day,universe:Object.fromEntries(symbols.map((s,k)=>[s,{state:'eligible',sector:'가상 업종 '+k,sellTaxBps:0}])),
    quotes:Object.fromEntries(symbols.map((s,k)=>[s,{signalClose:100000+i*(100+k*100),open:10000,close:10000+100*ranked.indexOf(s),openVolume:100000,halted:false,corporateAction:false}]))});
 }
 const input={inputKind:'synthetic',source:'synthetic frozen cohort missing contrary outcomes',initialKrw:1000000,feeBps:1,slippageBps:1,participationBps:100,holdoutStart:sessions[63].date,calendar,sessions};
 const base=compareKrxResearch(input).factorCheck.factors.momentum63[1];near(base.qValue,.17922,1e-4);assert.equal(base.verdict,'not-confirmed');
 const missing=structuredClone(input);for(const row of base.rows)missing.sessions.find(s=>s.date===row.entryDate).quotes[symbols[9]].close=null;
 const after=compareKrxResearch(missing).factorCheck.factors.momentum63[1];
 assert.ok(after.confirmation.icMean>base.confirmation.icMean);assert.ok(after.rows.every(r=>r.pending||r.observed===9));
 assert.equal(after.verdict,'insufficient');assert.equal(after.pValue,null);assert.equal(after.qValue,null);assert.ok(after.reasons.includes('incomplete-frozen-cohort'));assert.ok(after.confirmation.incompleteOutcomeSnapshots>0);assert.equal(after.confirmation.spreadMean,null);
});

test('walk-forward gate requires compound window wins, not positive mean daily excess',()=>{
 const dates=[];for(let d=new Date('2025-01-06T00:00:00Z');dates.length<160;d=new Date(+d+86400000))if(![0,6].includes(d.getUTCDay()))dates.push(d.toISOString().slice(0,10));
 const strategies=['momentum','matched','filtered'],initial=1000000,keys=[...strategies,'fixed'].flatMap(x=>[x+'-1',x+'-2']);
 let equity=initial;
 const marks=dates.map((date,i)=>{equity=Math.round(equity*(1+(i<120?(i%2?-.18:.20):.08)));return {date,equities:Object.fromEntries(keys.map(k=>[k,k.startsWith('fixed')?initial:equity]))};});
 const execution={evaluated:32,skipped:0,variants:Object.fromEntries(keys.map(k=>[k,{latestCommon:true,reconciled:true,fills:1}]))};
 const rows=robustnessGate(marks,initial,{execution});for(const row of rows){
   assert.equal(row.verdict,'rejected');assert.equal(row.walkForward.positive,1);assert.equal(row.walkForward.windows,4);
   assert.deepEqual(row.checks.filter(c=>!c.pass).map(c=>c.rule),['walk-forward']);
 }
 const rs=Array.from({length:40},(_,i)=>i%2?-.18:.20),bs=Array(40).fill(0);assert.equal(walkForward(rs).positive,4);assert.equal(walkForwardPaired(rs,bs).positive,0);
 // Compounding the excess return directly is not the same as comparing
 // the compounded books when the benchmark moves: both finish at 1.17.
 const a=Array.from({length:20},(_,i)=>i%5===0?.30:i%5===1?-.10:0),b=Array.from({length:20},(_,i)=>i%5===0?.17:0);
 assert.equal(walkForwardPaired(a,b).positive,0);assert.ok(walkForwardPaired(a,b).relativeLogGrowth.every(x=>Math.abs(x)<1e-12));
 assert.equal(walkForwardPaired(a,b.slice(1)),null);
});
