import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reserveKisIntent,recordKisOutcome,inspectKisJournal,readSyntheticKisFills} from '../lib/krx-kis-journal.js';
import {classifySyntheticKisNotice,syntheticKisAcknowledgement,syntheticKisFill,reconcileSyntheticKisFill} from '../lib/krx-kis-synthetic-fill.js';
import {replaySyntheticKisAccount} from '../lib/krx-kis-week.js';

const day='2026-12-04',reserved=new Date(day+'T02:04:00.000Z'),now=new Date(+reserved+6000);
const order={side:'buy',checkedAt:day+'T02:02:00.000Z',symbol:'005930',shares:4,limitKrw:70000,initialShares:0};
const proof={day,side:'buy',ordered:4,filled:1,before:0,after:1};

test('H0STCNI9 receipt, rejection and execution hints are separate from confirmed fills',()=>{
  const ack=syntheticKisAcknowledgement(syntheticKisFill(proof));
  const fields={ODER_NO:'0000000001',OODER_NO:'0000000000',SELN_BYOV_CLS:'02',RCTF_CLS:'0',ODER_KIND:'00',
    STCK_SHRN_ISCD:'005930',CNTG_QTY:'1',CNTG_UNPR:'70000',STCK_CNTG_HOUR:'110402',RFUS_YN:'0',CNTG_YN:'2',
    ACPT_YN:'2',BRNC_NO:'12345',ODER_QTY:'4',ORD_EXG_GB:'1',ODER_PRC:'70000'};
  const read=(edit={},outer={},ref=ack)=>classifySyntheticKisNotice({synthetic:true,trId:'H0STCNI9',day,
    fields:{...fields,...edit},...outer},order,ref,now);
  assert.equal(read(),'execution-notice');
  const receipt={CNTG_YN:'1',ACPT_YN:'1',CNTG_QTY:'0',CNTG_UNPR:'0'};
  assert.equal(read(receipt),'receipt-notice');
  assert.equal(read({...receipt,RFUS_YN:'1'}),'rejection-notice');
  assert.equal(read({}, {},null),'unmatched-notice');
  for(const edit of [{trId:'H0STCNI0'},{synthetic:false},{day:'2026-12-03'},{fields:null}])
    assert.equal(read({},edit),'unmatched-notice');
  for(const [key,value] of Object.entries({ACNT_NO:'sensitive',CNTG_YN:'1',ACPT_YN:'3',RFUS_YN:'1',
    CNTG_QTY:'0',CNTG_UNPR:'71000',ODER_PRC:'1',ODER_QTY:'5',STCK_CNTG_HOUR:'110400',STCK_SHRN_ISCD:'000660',
    ODER_NO:'0000000002',BRNC_NO:'22222',SELN_BYOV_CLS:'01',RCTF_CLS:'1',ORD_EXG_GB:'2',ODER_KIND:'01'}))
    assert.equal(read({[key]:value}),'unmatched-notice',key);
  assert.equal(read({STCK_CNTG_HOUR:'110407'}),'unmatched-notice');
  assert.equal(read({CNTG_QTY:'5'}),'unmatched-notice');
  assert.equal(read({CNTG_QTY:1}),'unmatched-notice');
});

async function start(t,accepted=false){
  const folder=await mkdtemp(join(tmpdir(),'stock-kis-fill-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const {id}=reserveKisIntent(folder,order,reserved);
  const response=accepted?syntheticKisAcknowledgement(syntheticKisFill(proof)):{state:'unknown'};
  recordKisOutcome(folder,id,response,new Date(+reserved+2000));
  return folder;
}

test('a single apparently matching row cannot resolve an unknown attempt without full matching evidence',async t=>{
  const folder=await start(t);
  for(const mutate of [
    v=>v.synthetic=false,v=>v.day='2026-12-03',v=>v.before=1,v=>v.after=2,
    v=>{v.before=100;v.after=101;},
    v=>v.acknowledgement=null,v=>v.acknowledgement.rt_cd='1',v=>v.acknowledgement.output.ODNO='0000000002',
    v=>v.inquiry.tr_cont='M',v=>v.inquiry.output1.push(v.inquiry.output1[0]),v=>v.inquiry.output1=[],
    v=>v.inquiry.output2.tot_ccld_qty='2',v=>v.inquiry.output2.tot_ord_qty='5',
    (v,r)=>v.acknowledgement.output.ORD_TMD=r.ord_tmd='110345',
    (v,r)=>v.acknowledgement.output.ORD_TMD=r.ord_tmd='110435',
    ...Object.entries({ord_gno_brno:'55555',ord_dt:'20261205',ord_tmd:'110403',ord_unpr:'71000',ord_dvsn_cd:'01',
      pdno:'000660',sll_buy_dvsn_cd:'01',ord_qty:'6',rmn_qty:'4',cncl_cfrm_qty:'1',excg_id_dvsn_cd:'NXT',
      rjct_qty:'1',tot_ccld_amt:'70001',orgn_odno:'0000000001',rvse_cncl_dvsn_cd:'01',
      tot_ccld_qty:1}).map(([k,value])=>(v,r)=>r[k]=value)
  ]){
    const data=syntheticKisFill(proof);
    mutate(data,data.inquiry.output1[0]);
    assert.throws(()=>reconcileSyntheticKisFill(folder,data,now));
    assert.equal(inspectKisJournal(folder,now).unresolved.state,'unknown');
  }
  const partial=reconcileSyntheticKisFill(folder,syntheticKisFill(proof),now);
  assert.deepEqual(partial,{state:'partial',filledShares:1,addedShares:1,heldShares:1});
  assert.equal(reconcileSyntheticKisFill(folder,syntheticKisFill(proof),now).addedShares,0);
  const completed=syntheticKisFill({...proof,filled:4,after:4});
  assert.equal(reconcileSyntheticKisFill(folder,completed,now).addedShares,3);
  assert.equal(inspectKisJournal(folder,now).unresolved,null);
  assert.throws(()=>reconcileSyntheticKisFill(folder,completed,now));
});

test('mixed rejection and remaining shares never release an order, cancellation needs a zero remainder',async t=>{
  const folder=await start(t);
  for(const mix of [{rejected:3},{cancelled:2},{rejected:2,cancelled:1},{cancelled:4}]){
    assert.throws(()=>reconcileSyntheticKisFill(folder,syntheticKisFill({...proof,...mix}),now));
  }
  const done=reconcileSyntheticKisFill(folder,syntheticKisFill({...proof,cancelled:3}),now);
  assert.deepEqual(done,{state:'cancelled',filledShares:1,addedShares:1,heldShares:1});
  assert.equal(inspectKisJournal(folder,now).unresolved,null);
  assert.equal(reserveKisIntent(folder,order,now).state,'duplicate');
});

test('matching changes to both messages cannot switch the initial position, branch or order second',async t=>{
  for(const accepted of [false,true]){
    const folder=await start(t,accepted);
    if(!accepted)reconcileSyntheticKisFill(folder,syntheticKisFill(proof),now);
    for(const mutate of [
      data=>{data.before=100;data.after=104;},
      (data,row)=>data.acknowledgement.output.KRX_FWDG_ORD_ORGNO=row.ord_gno_brno='99999',
      (data,row)=>data.acknowledgement.output.ORD_TMD=row.ord_tmd='110405',
      (data,row)=>data.acknowledgement.output.ODNO=row.odno='0000000003'
    ]){
      const completed=syntheticKisFill({...proof,filled:4,after:4});
      mutate(completed,completed.inquiry.output1[0]);
      assert.throws(()=>reconcileSyntheticKisFill(folder,completed,now));
      assert.equal(inspectKisJournal(folder,now).unresolved.filledShares,accepted?0:1);
    }
    const done=reconcileSyntheticKisFill(folder,syntheticKisFill({...proof,filled:4,after:4}),now);
    assert.equal(done.addedShares,accepted?4:3);
    assert.equal(done.heldShares,4);
  }
});

const worker=`
import {reconcileSyntheticKisFill} from ${JSON.stringify(new URL('../lib/krx-kis-synthetic-fill.js',import.meta.url).href)};
const [folder,raw,now,action]=process.argv.slice(1);
const result=reconcileSyntheticKisFill(folder,JSON.parse(raw),new Date(now));
if(action==='exit')process.exit(86);
console.log(JSON.stringify(result));
`;
function inOtherProcess(folder,receipt,action='report'){
  const child=spawnSync(process.execPath,['--input-type=module','--eval',worker,'--',folder,
    JSON.stringify(receipt),now.toISOString(),action],{encoding:'utf8',windowsHide:true,timeout:20000,cwd:folder});
  assert.ifError(child.error);
  assert.equal(child.status,action==='exit'?86:0,child.stderr);
  if(action!=='exit')return JSON.parse(child.stdout);
}

test('the same partial report crossing processes credits shares and fees exactly once',async t=>{
  const folder=await start(t),receipt=syntheticKisFill(proof),inquiry=receipt.inquiry;
  let earlier;
  // During validation the outer process has already inspected the old count.
  // Complete the competing transaction synchronously to make the race deterministic.
  Object.defineProperty(receipt,'inquiry',{get(){
    earlier??=inOtherProcess(folder,syntheticKisFill(proof));
    return inquiry;
  }});
  const later=reconcileSyntheticKisFill(folder,receipt,now);
  assert.equal(earlier.addedShares,1);
  assert.equal(later.addedShares,0);
  assert.equal(inspectKisJournal(folder,now).unresolved.filledShares,1);
  assert.deepEqual(readSyntheticKisFills(folder,now),[{day,symbol:order.symbol,side:'buy',limitKrw:70000,beforeShares:0,shares:1}]);
  assert.deepEqual(replaySyntheticKisAccount(folder,now),{cash:3929930,shares:1,cost:70,executed:1});
});

test('restart after a committed fill rebuilds cash and prevents a new order from a stale position',async t=>{
  const folder=await start(t);
  inOtherProcess(folder,syntheticKisFill(proof),'exit');
  assert.equal(reconcileSyntheticKisFill(folder,syntheticKisFill(proof),now).addedShares,0);
  inOtherProcess(folder,syntheticKisFill({...proof,filled:4,after:4}),'exit');
  assert.equal(inspectKisJournal(folder,now).unresolved,null);
  assert.deepEqual(replaySyntheticKisAccount(folder,now),{cash:3719720,shares:4,cost:280,executed:4});
  const nextDay='2026-12-07',opened=new Date(nextDay+'T02:04:00Z'),checkedAt=nextDay+'T02:02:00.000Z';
  assert.throws(()=>reserveKisIntent(folder,{...order,checkedAt},opened));
  assert.throws(()=>reserveKisIntent(folder,{...order,checkedAt,side:'sell',initialShares:5},opened));
  const sell={...order,checkedAt,side:'sell',initialShares:4};
  const {id}=reserveKisIntent(folder,sell,opened);
  recordKisOutcome(folder,id,{state:'unknown'},new Date(+opened+2000));
  const recovered=new Date('2026-12-08T00:06:00Z');
  const receipt=syntheticKisFill({day:nextDay,side:'sell',ordered:4,filled:1,before:4,after:3,cancelled:3});
  assert.equal(reconcileSyntheticKisFill(folder,receipt,recovered).addedShares,1);
  assert.deepEqual(replaySyntheticKisAccount(folder,recovered),{cash:3789650,shares:3,cost:350,executed:5});
  assert.equal(readSyntheticKisFills(folder,recovered).at(-1).day,nextDay);
  assert.equal(inspectKisJournal(folder,recovered).dayNotionalKrw,0);
});
