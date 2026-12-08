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
