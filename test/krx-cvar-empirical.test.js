import test from 'node:test';import assert from 'node:assert/strict';
import {researchTearSheets,tearSheet} from '../public/krx-quant-stats.js';
import {sheetRows} from '../public/research-quant.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} vs ${b}`);
const make=rs=>({returns:rs.map((r,i)=>({date:String(i),r})),gaps:0,sessions:rs.length});
test('historical 5% expected shortfall uses exactly lower tail probability mass even with VaR ties',()=>{
 const marks=[];let capital=1_000_000;
 for(let t=Date.UTC(2020,0,6);marks.length<100;t+=86400000){
  if([0,6].includes(new Date(t).getUTCDay()))continue;
  if(marks.length<4)capital*=.8;
  marks.push({date:new Date(t).toISOString().slice(0,10),equities:{'fixed-1':capital}});
 }
 const sheet=researchTearSheets(marks,1_000_000,['fixed-1'])['fixed-1'];
 near(sheet.var95,0);near(sheet.cvar95,-.16);
 const render=sheetRows.find(([label])=>label==='일간 CVaR 95%')[1];
 assert.match(render(sheet),/−16\.00%/);
 const fractional=tearSheet(make([-.2,-.1,...Array(19).fill(0)]));
 near(fractional.cvar95,(-.2-.1*.05)/1.05);assert.ok(fractional.cvar95<=fractional.var95);
 const small=tearSheet(make([-.2,0,.1]));near(small.cvar95,-.2);assert.ok(small.cvar95<=small.var95);
 const flat=tearSheet(make(Array(100).fill(0)));near(flat.cvar95,0);
});
