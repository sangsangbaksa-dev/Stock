import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {alignedReturns} from '../tools/research/krx-replay-2026-12/common-nav.mjs';
const dir=new URL('../tools/research/krx-replay-2026-12/',import.meta.url);
function series(year,g){const dates=[],nav=[];let v=1;for(let d=new Date(Date.UTC(year,0,6));dates.length<161;d=new Date(+d+86400000))if(![0,6].includes(d.getUTCDay())){dates.push(d.toISOString().slice(0,10));nav.push(v);v*=1+g+(dates.length%2?.001:-.001);}return {dates,nav};}
const run=(script,data,args)=>{const temp=mkdtempSync(join(tmpdir(),'replay-dates-'));try{const file=join(temp,'nav.json');writeFileSync(file,JSON.stringify(data));return spawnSync(process.execPath,[fileURLToPath(new URL(script,dir)),file,...args],{encoding:'utf8'});}finally{rmSync(temp,{recursive:true,force:true});}};
test('documented replay CLIs reject non-overlapping and shifted calendar grids',()=>{
 const data={'candidate@10':series(2020,.005),'base@10':series(2020,-.002),bench_capw80:series(2020,-.003)};
 // Dates from the generator match exactly in this control.
 const gate=run('gate.mjs',data,['@10','base@10']);assert.equal(gate.status,0,gate.stderr);
 const pbo=run('pbo.mjs',data,['@10']);assert.equal(pbo.status,0);assert.match(pbo.stdout,/"available":true/);
 const disjoint={...data,'candidate@10':series(2021,.005)};
 for(const [script,args] of [['gate.mjs',['@10','base@10']],['pbo.mjs',['@10']]]){
  const out=run(script,disjoint,args);assert.notEqual(out.status,0);assert.match(out.stderr,/Incompatible NAV date grid/);assert.equal(out.stdout,'');
  const shifted=structuredClone(data);shifted['candidate@10'].dates.splice(40,1);shifted['candidate@10'].nav.splice(40,1);
  assert.notEqual(run(script,shifted,args).status,0);
  const duplicate=structuredClone(data);duplicate['candidate@10'].dates[40]=duplicate['candidate@10'].dates[39];
  assert.match(run(script,duplicate,args).stderr,/Invalid dated NAV series/);
 }
 const wrongBench={...data,bench_capw80:series(2021,-.003)};assert.notEqual(run('gate.mjs',wrongBench,['@10','base@10']).status,0);
 assert.throws(()=>alignedReturns({...data,'candidate@10':{...data['candidate@10'],dates:undefined}},['candidate@10']),/Invalid dated NAV/);
 for(const v of [0,-1,null,'1',Infinity]){const wrong=structuredClone(data);wrong['candidate@10'].nav[0]=v;assert.throws(()=>alignedReturns(wrong,['candidate@10']),/Invalid dated NAV/);}
});
