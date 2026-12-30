import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectKisUniverse} from '../lib/krx-kis-coverage.js';

const day='2026-12-23',now=new Date(day+'T08:00:00Z');
const row=(market,i)=>({market,symbol:String(100000+i),group:market==='KONEX'?'KN':'ST',entryBlock:null,
  blocked:null,basePrice:10000,previousVolume:100000,marketCapEok:10000-i,name:'private fixture'});
function master(){
  return {source:'한국투자증권 종목 마스터',dates:{KOSPI:day,KOSDAQ:day,KONEX:day},counts:{KOSPI:30,KOSDAQ:22,KONEX:1},
    listings:[...Array.from({length:30},(_,i)=>row('KOSPI',i)),...Array.from({length:21},(_,i)=>row('KOSDAQ',i+30)),
      {...row('KOSDAQ',51),entryBlock:'시장경보 지정'},row('KONEX',52)]};
}
async function sample(t){
  const root=await mkdtemp(join(tmpdir(),'krx-local-kis-list-')),file=join(root,'universe.json');
  t.after(()=>rm(root,{recursive:true,force:true}));
  return {root,file,inspect:()=>inspectKisUniverse(root,now),put:data=>writeFile(file,JSON.stringify(data))};
}

test('master inspection counts the scanner selection union without reading holdings or exposing names',async t=>{
  const s=await sample(t),data=master();
  await s.put(data);
  await writeFile(join(s.root,'positions.json'),'not for this command');
  const report=await s.inspect();
  assert.equal(report.state,'counted');
  assert.equal(report.listed,53);
  assert.equal(report.excluded,1);
  assert.equal(report.screenedIn,52);
  assert.equal(report.previewScope,51);
  assert.equal(report.boards.KONEX.previewScope,0);
  assert.equal(report.hypothetical.uniqueSelections,43);
  assert.equal(report.hypothetical.slots,12);
  assert.equal(report.hypothetical.holdings,0);
  assert.equal(report.networkRequests,0);
  assert.doesNotMatch(JSON.stringify(report),/private fixture|100001|positions/);
  assert.equal(await readFile(s.file,'utf8'),JSON.stringify(data));
  assert.deepEqual((await readdir(s.root)).sort(),['positions.json','universe.json']);
});

test('missing, mixed-day, duplicate and inconsistent local masters do not produce a partial count',async t=>{
  const s=await sample(t);
  assert.equal((await s.inspect()).reason,'master-missing');
  for(const change of [u=>u.dates.KOSDAQ='2026-12-22',u=>u.source='other',u=>u.counts.KONEX++,
    u=>u.listings[0].market='OTHER',u=>u.listings[0].group='ET',u=>u.listings[0].blocked='halt',
    u=>u.listings[0].symbol=u.listings[40].symbol,u=>u.listings[0].previousVolume=0,
    u=>delete u.listings[0].entryBlock]){
    const data=master();change(data);await s.put(data);
    const result=await s.inspect();
    assert.equal(result.state,'blocked');
    assert.equal(result.listed,undefined);
  }
});
