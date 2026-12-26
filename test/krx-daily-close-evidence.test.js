import test from 'node:test';
import assert from 'node:assert/strict';
import {readSiteFile} from '../public/site-data.js';
import {riskBoard,dayChange,dayChangeMissing,periodReturn} from '../public/site-risk.js';
import {dayGrid} from '../public/krx-day-grid.js';
import {krxCircuit} from '../public/krx-circuit.js';
import {isKrxSession} from '../public/krx-sessions.js';
const A='900001';
function fixture(frames){
 const at=new Date(Date.parse(frames.at(-1).at)+30*60000).toISOString();
 return {version:1,market:'KRX',state:'complete',checkedAt:at,rows:[{symbol:A,route:'skip',sector:'가상 업종',currentBps:3000,quoteAt:at}],comparison:{symbols:[A],initialWeights:{[A]:3000},initialKrw:1_000_000,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0},participationBps:100,frames}};
}
const frame=(at,close=10000)=>({at,quotes:{[A]:{open:10000,close,openVolume:100000,halted:false,corporateAction:false}}});
const read=frames=>{const raw=fixture(frames);return readSiteFile(raw,{now:Date.parse(raw.checkedAt)});};
const circuit=v=>krxCircuit(v.history.map(p=>({t:p.t,value:p.v})),undefined,{initialCapital:v.capital});
test('a missing previous closing mark cannot become a zero daily loss or normal circuit status',()=>{
 const prior=frame('2026-12-23T00:00:00Z'),last=frame('2026-12-24T06:00:00Z'),complete=frame('2026-12-23T06:00:00Z',12000);
 const missing=read([prior,last]);assert.equal(missing.valuationGap,false);
 assert.equal(dayChange(missing),null);assert.equal(dayChangeMissing(missing),true);
 assert.equal(dayGrid(missing.history.map(p=>({t:p.t,value:p.v}))).flat,0);assert.equal(circuit(missing).state,'unknown');assert.equal(circuit(missing).lastDayPct,null);
 assert.equal(periodReturn(missing,0).pnl,0);assert.equal(periodReturn(missing,0).gapped,true);
 const actual=read([prior,complete,last]);assert.ok(Math.abs(dayChange(actual).pct+0.05660377358490566)<1e-12);assert.equal(circuit(actual).state,'cooldown');
 const partial=read([prior,complete,frame('2026-12-24T00:00:00Z')]);
 assert.ok(Math.abs(dayChange(partial).pct+0.05660377358490566)<1e-12);assert.equal(circuit(partial).state,'cooldown');assert.equal(circuit(partial).release,null);assert.equal(dayGrid(partial.history.map(p=>({t:p.t,value:p.v}))).down,0);
});
test('morning marks over twenty dates are not complete daily statistics or month annualization',()=>{
 const days=Array.from({length:40},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10)).filter(isKrxSession).slice(0,21);
 const sparse=read(days.map((d,i)=>frame(d+(i===20?'T06:00:00Z':'T00:00:00Z'),10000+i*100)));
 const risk=riskBoard(sparse);assert.equal(risk.pace.sessions,1);assert.equal(risk.pace.monthly,null);assert.equal(risk.dailyVol,null);assert.ok(risk.missingDays>0);
 const full=read(days.map((d,i)=>frame(d+'T06:00:00Z',10000+i*100)));
 const verified=riskBoard(full);assert.equal(verified.pace.sessions,21);assert.ok(Number.isFinite(verified.pace.monthly));assert.ok(Number.isFinite(verified.dailyVol));assert.equal(verified.missingDays,0);
});
