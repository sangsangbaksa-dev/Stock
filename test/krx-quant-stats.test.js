import test from 'node:test';
import assert from 'node:assert/strict';
import {tearSheet,returnsFromMarks,probabilisticSharpe,deflatedSharpe,signFlipPValue,benjaminiHochberg,
  walkForward,robustnessGate,normalCdf,normalInv} from '../public/krx-quant-stats.js';
import {krxFactorCheck} from '../public/krx-factor-check.js';
import {compareKrxResearch} from '../public/krx-research.js';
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
  // The demo's momentum book trails the first basket, so the gate must reject it.
  assert.equal(r.robustness[0].verdict,'rejected');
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
  const rounds=[{rows:[row('005930','change','2026-11-02','2026-11-06',40),row('005930','change','2026-11-04','2026-11-10',90),
    row('000660','hold','2026-11-02','2026-11-03',-10),{symbol:'035420',decision:'change',nextSessionOpen:{state:'pending'}}]}];
  const e=decisionEdge(rounds);
  assert.equal(e.overlappingSkipped,1);
  assert.equal(e.all.n,2);
  assert.equal(e.verdict,'insufficient-sample');
  const many=[{rows:Array.from({length:30},(_,i)=>row('S'+i,'change','2026-10-01','2026-10-05',25+(i%5)))}];
  assert.equal(decisionEdge(many).verdict,'edge-observed');
});

function makeFrozenCohort(){
  const symbols=Array.from({length:21},(_,k)=>'S'+String(k+1).padStart(2,'0'));
  const sessions=[];
  let d=new Date('2025-01-06T12:00:00Z');
  while(sessions.length<168){
    if(d.getUTCDay()>=1&&d.getUTCDay()<=5){
      const n=sessions.length;
      sessions.push({date:d.toISOString().slice(0,10),
        universe:Object.fromEntries(symbols.map(s=>[s,{state:'eligible'}])),
        quotes:Object.fromEntries(symbols.map((s,k)=>[s,{signalClose:100*(1+(k+1)/1000)**n,open:100,close:100+k}]))});
    }
    d.setUTCDate(d.getUTCDate()+1);
  }
  return {sessions,cutoff:63,feeBps:0,slippageBps:0};
}

test('future gaps cannot promote a lower-ranked stock or change turnover on a previously frozen signal',()=>{
  const baseline=makeFrozenCohort();
  const changed=structuredClone(baseline);
  changed.sessions[63].quotes.S21.halted=true;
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
