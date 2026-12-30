import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {projectReview} from '../lib/astra-review-card.js';
import {makeDrafts,draftFor} from '../lib/stock-claude-draft.js';
import {handoff,draftStatus} from '../lib/stock-handoff.js';
import {localBroker} from '../lib/stock-desk-broker.js';
import {separateDeskActive} from '../scripts/stock-desk.mjs';

const at='2026-12-28T00:42:05.000Z';
const view=projectReview({at,kind:'astra-simulation',model:'gpt-6.3-astra',
  rows:['buy','sell','hold'].map((side,i)=>({symbol:'90000'+i,name:'test-equity-'+i,side,
    phase:i===2?'hold':'candidate',price:70000,shares:i===2?0:i+1}))});
const model=async rows=>({drafts:rows.map(({i,shares,side})=>({i,shares,tr:side==='buy'?'TTTC0012U':'TTTC0011U',venue:'KRX',type:'00'}))});
const snap={view,eligible:Object.fromEntries(view.rows.map(r=>[r.symbol,{market:'KOSDAQ',sector:'A'}]))};
test('separate local account state stops a second enrollment or order path',async t=>{
  const {folder}=await fixture(t),other=join(folder,'desk-app');
  assert.equal(await separateDeskActive(folder),false);
  await mkdir(other);
  await writeFile(join(other,'state.marker'),'{}');
  assert.equal(await separateDeskActive(folder),true);
  const idle={version:1,key:null,orders:[],stop:{active:false}};
  for(const patch of [{},{key:{}},{orders:[{}]},{stop:{active:true}}]){
    await writeFile(join(other,'state.json'),JSON.stringify({...idle,...patch}));
    assert.equal(await separateDeskActive(folder),!!Object.keys(patch).length);
  }
});
async function fixture(t){
  const folder=await mkdtemp(join(tmpdir(),'stock-handoff-')),dir=join(folder,'paper-sync');
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await mkdir(dir);
  for(const [key,data] of [['desk-candidates',snap],['astra-status',{at,state:'simulated',submission:false}],['summary',{at}]])
    await writeFile(join(dir,key+'.json'),JSON.stringify(data));
  return {dir,folder,clock:()=>new Date(at),format:model};
}
test('exact order and issue binding, no codes, names, prices, holds, secrets, or account to Claude',async()=>{
  const drafted=await makeDrafts(view,async rows=>{
    assert.deepEqual(rows,[{i:0,side:'buy',shares:1},{i:1,side:'sell',shares:2}]);
    return model(rows);
  });
  assert.equal(drafted.submission,false);
  assert.equal(draftFor(drafted,view.rows[1],at).tr,'TTTC0011U');
  assert.throws(()=>draftFor(drafted,view.rows[0],at+'x'));
  assert.throws(()=>draftFor(drafted,view.rows[2],at));
  assert.throws(()=>draftFor(drafted,{...view.rows[0],shares:9},at));
  assert.throws(()=>draftFor({...drafted,submission:true},view.rows[0],at));
  const noOp=await makeDrafts({...view,rows:[view.rows[2]]},async()=>assert.fail());
  assert.equal(noOp.status,'empty');
});
test('a bad output from Claude cannot enlarge or change a ticket',async()=>{
  for(const wrong of [{venue:'NXT'},{tr:'TTTC0011U'},{shares:100},{i:1},{type:'01'},{approve:true}]){
    await assert.rejects(makeDrafts(view,async rows=>{
      const result=await model(rows);Object.assign(result.drafts[0],wrong);return result;
    }));
  }
});
test('scheduled handoff records one draft per slot and never writes live state',async t=>{
  const f=await fixture(t);
  let calls=0;
  f.format=rows=>{calls++;return model(rows);};
  for(let i=0;i<2;i++)assert.equal(await handoff(f),'ready');
  assert.equal(calls,1);
  assert.equal((await draftStatus(f.dir,at)).drafts.length,2);
  await assert.rejects(readFile(join(f.folder,'desktop-live.json')),{code:'ENOENT'});
});
test('stop, late slot, timeout and expired draft all fail closed',async t=>{
  for(const mode of ['stop','expired','timeout','during','late']){
    const f=await fixture(t);
    let calls=0;
    const stop=()=>writeFile(join(f.folder,'KIS.STOP'),'1');
    if(mode==='stop')await stop();
    if(mode==='late'||mode==='expired')f.clock=()=>new Date(mode==='late'?'2026-12-28T06:12:00Z':Date.parse(at)+300000);
    f.format=async rows=>{calls++;if(mode==='timeout')throw Error();if(mode==='during')await stop();return model(rows);};
    assert.equal(await handoff(f),'blocked');
    assert.equal(calls,['timeout','during'].includes(mode)?1:0);
    assert.deepEqual((await draftStatus(f.dir,at)).drafts,[]);
  }
});
test('fresh quote requires a same-day recent minute observation',async()=>{
  for(const recent of [false,true]){
    const cfg={mode:'real',account:'12345678',product:'01',appKey:'mock',appSecret:'mock'};
    const broker=localBroker(cfg,async(url,opts)=>{
      if(String(url).endsWith('tokenP'))return Response.json({access_token:'dummy'});
      const tr=opts.headers.tr_id,stamp=new Date(Date.now()+32400000).toISOString();
      const output={temp_stop_yn:'N',vi_cls_code:'N',stck_prpr:'70000',bstp_kor_isnm:'A',stck_shrn_iscd:'900000'};
      const output2=[{stck_bsop_date:recent?stamp.slice(0,10).replaceAll('-',''):'20000101',stck_cntg_hour:stamp.slice(11,19).replaceAll(':','')}];
      return Response.json({rt_cd:'0',output,output2},{headers:{tr_id:tr}});
    });
    if(recent)assert.equal((await broker.freshQuote('900000')).price,70000);
    else await assert.rejects(broker.freshQuote('900000'));
  }
});
