import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {scanKisFixture} from './fixtures/krx-kis-scanner.js';

const cli=fileURLToPath(new URL('../scripts/krx-kis-vts.mjs',import.meta.url));
const day='2026-12-04',optIn='--paper-orders';
const scope={version:1,provider:'kis-openapi',authorizationRef:'UNIT-TEST-ONLY',
  validFrom:day,validThrough:day,symbols:['005930']};
const reads={...scope,scope:'domestic-vts-readonly-preview',orders:false,externalModel:false};
const orders={...scope,scope:'domestic-vts-orders',buy:true,sell:true,cancel:true,
  maxOrderKrw:500000,maxShares:10,cancelAfterSeconds:10};
const paper=['KIS_MODE=paper','KIS_ACCOUNT_PRODUCT=01','KIS_ACCOUNT_NO=00000000',
  'KIS_APP_KEY=fixture-public','KIS_APP_SECRET=fixture-private'].join('\n');
const save=(file,data)=>writeFile(file,typeof data==='string'?data:JSON.stringify(data),{mode:0o600});

// Preload this in an isolated CLI process. No socket may open, even on an error.
// The independent simulated broker retains its state across CLI restarts.
async function isolatedBroker(){
  const {Socket}=await import('node:net');
  const {syncBuiltinESMExports}=await import('node:module');
  const timers=(await import('node:timers/promises')).default,os=(await import('node:os')).default;
  const {readFileSync,existsSync,writeFileSync}=await import('node:fs'),{join}=await import('node:path');
  const {MARKET_DESK_DIR:root,SIDE:side,DRILL:drill,TRACE:trace}=process.env;
  const statePath=join(root,'test-exchange.json'),state=existsSync(statePath)?JSON.parse(readFileSync(statePath,'utf8')):{};
  const calls=[],violations=[];
  function check(ok,code){
    if(!ok){violations.push(code);throw Error('Invalid fixture request');}
  }
  const cancelling=process.argv[2]==='cancel',recovery=cancelling||process.argv[2]==='resume';
  let ms=state.clock?state.clock+(recovery?62000:2000):Date.parse('2026-12-04T02:04:00Z');
  const D=Date;
  globalThis.Date=class extends D{
    constructor(...args){super(...(args.length?args:[ms]));}
    static now(){return ms;}
  };
  const kst=t=>new D(t+9*3600000).toISOString().slice(11,19).replaceAll(':','');
  Socket.prototype.connect=()=>check(false,'socket');
  os.homedir=()=>root;
  timers.setTimeout=async delay=>{check(Number.isFinite(delay)&&delay>=0,'delay');ms+=delay;};
  syncBuiltinESMExports();
  process.on('exit',()=>{
    writeFileSync(statePath,JSON.stringify({...state,clock:ms}));
    writeFileSync(join(root,trace),JSON.stringify({calls,violations}));
  });
  const {syntheticKisTransport}=await import(process.env.FIXTURE_URL);
  const cycle=process.argv[2]==='cycle',qty=cycle?1:4;
  const preflight=syntheticKisTransport(side,drill==='occupied'?{shares:1,cash:3930000}:{});
  const trading='/uapi/domestic-stock/v1/trading/',cancellation='7770054321',branch='93218';
  globalThis.fetch=async(url,options)=>{
    const {method,headers}=options,tr=headers.tr_id??'oauth';
    const second=cycle&&!!(state.sale||tr==='VTTC0011U'),direction=second?'sell':side;
    const submit=direction==='buy'?'VTTC0012U':'VTTC0011U',original=second?'7770012346':'7770012345';
    const orderTime=second?state.sale:state.placed;
    check(url.origin==='https://openapivts.koreainvestment.com:29443'&&!url.username&&!url.password&&!url.hash,'origin');
    check(options.redirect==='error'&&options.credentials==='omit'&&options.cache==='no-store'&&options.signal,'transport');
    check(calls.length<90&&(!calls.length||ms-calls.at(-1).at>=1100),'request pacing');
    calls.push({tr,at:ms});
    if(tr==='oauth'){
      check(method==='POST'&&url.pathname==='/oauth2/tokenP'&&!url.search,'oauth');
      return preflight.fetcher(url,options);
    }
    check(headers.authorization==='Bearer offline-fixture'&&headers.appkey==='fixture-public'&&
      headers.appsecret==='fixture-private'&&headers.custtype==='P','headers');
    const reply=data=>Response.json({rt_cd:'0',...data},{headers:{tr_id:tr,tr_cont:'D'}});
    if(method==='POST'){
      const body=JSON.parse(options.body);
      check(!url.search&&body.CANO==='00000000'&&body.ACNT_PRDT_CD==='01'&&
        body.ORD_DVSN==='00'&&body.EXCG_ID_DVSN_CD==='KRX','cash KRX');
      if(tr===submit){
        check(!orderTime&&(!second||state.placed)&&url.pathname===trading+'order-cash','no resubmission');
        check(body.PDNO==='005930'&&body.ORD_QTY===String(qty)&&body.ORD_UNPR==='70000'&&
          (direction==='sell'?body.SLL_TYPE==='01':!body.SLL_TYPE),'fixed limit order');
        if(second)state.sale=ms;else state.placed=ms;
        state.queries=0;
        if(drill==='lost-submit')throw Error('fixture-private 7770012345');
        if(drill==='stop-after-submit')writeFileSync(join(root,'kr','KIS.STOP'),'');
        if(drill==='revoke-after-submit')writeFileSync(join(root,'.market-desk-private','kis-vts','orders.json'),'{}');
      }else{
        check(tr==='VTTC0013U'&&url.pathname===trading+'order-rvsecncl'&&state.placed&&!state.cancelled,'unique cancel');
        if(cancelling)check(calls.at(-2)?.tr==='VTTC0081R'&&ms-orderTime<120000,'cancel before automatic deadline');
        check(state.queries>0&&(drill==='stop-after-submit'||ms-orderTime>=10000)&&body.KRX_FWDG_ORD_ORGNO===branch&&
          body.ORGN_ODNO===original&&body.RVSE_CNCL_DVSN_CD==='02'&&body.ORD_QTY===String(cycle?1:3)&&
          body.QTY_ALL_ORD_YN==='Y'&&body.ORD_UNPR==='70000','cancel confirmed remainder only');
        state.cancelled=ms;
        if(drill==='lost-cancel')throw Error('fixture-private 7770054321');
        if(drill==='filled-during-cancel')return reply({rt_cd:'1',msg1:'fixture-private'});
      }
      return reply({output:{KRX_FWDG_ORD_ORGNO:branch,ODNO:tr===submit?original:cancellation,ORD_TMD:kst(ms)}});
    }
    check(method==='GET'&&options.body===undefined,'read method');
    if(!state.placed){
      const result=await preflight.fetcher(url,options);
      if(tr==='VTTC8908R'&&url.searchParams.get('ORD_DVSN')==='01'){
        if(drill==='stop-before-submit')writeFileSync(join(root,'kr','KIS.STOP'),'');
        if(drill==='revoke-before-submit')writeFileSync(join(root,'.market-desk-private','kis-vts','orders.json'),'{}');
      }
      return result;
    }
    const raced=drill==='filled-during-cancel';
    const partial=['partial','lost-cancel','stop-after-submit'].includes(drill)||raced&&!state.cancelled;
    const unfilled=drill==='no-buy-fill'&&!second||drill==='no-sale-fill'&&second;
    const rejected=drill==='rejected'||drill==='rejected-sale'&&second?qty:0;
    const filled=rejected||unfilled?0:partial?1:qty;
    const cancelled=state.cancelled&&!raced?qty-filled:0;
    const amount=filled*70000;
    if(cycle&&!second&&(tr.startsWith('FHK')||tr==='VTTC8908R')){
      return syntheticKisTransport('sell',{cash:3930000,shares:1}).fetcher(url,options);
    }
    check(url.searchParams.get('CANO')==='00000000'&&url.searchParams.get('ACNT_PRDT_CD')==='01','account');
    if(tr==='VTTC8434R'){
      check(url.pathname===trading+'inquire-balance','balance');
      const shares=drill==='stale-balance'?2:direction==='buy'?filled:qty-filled;
      const cash=cycle?4000000-shares*70000:side==='buy'?4000000-amount:3220000+amount;
      return syntheticKisTransport(direction,{cash,shares}).fetcher(url,options);
    }
    check(tr==='VTTC0081R'&&url.pathname===trading+'inquire-daily-ccld','daily order inquiry');
    const review=cycle&&!second&&url.searchParams.get('ODNO')===''&&url.searchParams.get('PDNO')==='';
    check(review||url.searchParams.get('ODNO')===original&&url.searchParams.get('ORD_GNO_BRNO')===branch&&
      url.searchParams.get('PDNO')==='005930'&&url.searchParams.get('EXCG_ID_DVSN_CD')==='KRX','match original order');
    state.queries=(state.queries??0)+1;
    if(drill==='daily-unavailable'||state.cancelled&&drill==='lost-cancel')throw Error('fixture-private 7770054321');
    const row={ord_dt:'20261204',ord_gno_brno:branch,odno:original,orgn_odno:'',ord_dvsn_cd:'00',
      sll_buy_dvsn_cd:direction==='buy'?'02':'01',pdno:'005930',ord_qty:String(qty),ord_unpr:'70000',ord_tmd:kst(orderTime),
      tot_ccld_qty:String(filled),tot_ccld_amt:String(amount),cncl_cfrm_qty:String(cancelled),rmn_qty:String(qty-filled-cancelled-rejected),
      rjct_qty:String(rejected),cncl_yn:cancelled?'Y':'',loan_dt:'',excg_id_dvsn_cd:'KRX'};
    if(review&&drill==='other-buy')row.odno='7770012348';
    if(review&&drill==='modified-buy')row.ord_unpr='71000';
    if(review&&drill==='changed-fill')row.tot_ccld_amt='69900';
    return reply({output1:[row],output2:{tot_ord_qty:String(qty),tot_ccld_qty:String(filled),tot_ccld_amt:String(amount)}});
  };
}

async function fixture(t,side='buy',{grant=true,cycle=false}={}){
  const {root,folder,decisionName}=await scanKisFixture(t,side);
  const privateRoot=join(root,'.market-desk-private'),dir=join(privateRoot,'kis-vts');
  await mkdir(privateRoot,{mode:0o700});await mkdir(dir,{mode:0o700});
  const config=join(dir,'account.env'),authorization=join(dir,'orders.json'),preload=join(root,'offline.mjs');
  await save(config,paper);
  await save(join(dir,'authorization.json'),reads);
  if(grant)await save(authorization,cycle?{...orders,cycle:true}:orders);
  await save(preload,'await ('+isolatedBroker.toString()+')();');
  let sequence=0;
  async function execute(args,drill='filled'){
    const trace='call-'+(++sequence)+'.json';
    const env={HOME:root,USERPROFILE:root,MARKET_DESK_DIR:root,SIDE:side,DRILL:drill,TRACE:trace,
      FIXTURE_URL:new URL('../lib/krx-kis-demo.js',import.meta.url).href,
      ...(drill==='real-env'?{KIS_MODE:'real'}:{}),
      ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})};
    const result=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,cli,...args],
      {cwd:root,env,encoding:'utf8',timeout:15000,windowsHide:true});
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout+result.stderr,
      /fixture-|00000000|777001234[568]|7770054321|93218|offline-fixture|UNIT-TEST-ONLY|CANO|account\.env|authorizationRef/i);
    const {calls,violations}=JSON.parse(await readFile(join(root,trace),'utf8'));
    assert.deepEqual(violations,[]);
    const report=result.stdout?JSON.parse(result.stdout):null;
    if(report)assert.equal(report.liveTrading,false);
    return {status:result.status,report,steps:calls.map(x=>x.tr)};
  }
  return {folder,config,authorization,decisionName,execute,
    cancel:drill=>execute(['cancel',optIn],drill),
    cycle:drill=>execute(['cycle','005930',optIn],drill),
    run:drill=>execute(['run',decisionName,optIn],drill),resume:drill=>execute(['resume',optIn],drill)};
}

test('VTS CLI rejects live flags, absent or invalid order consent and real account settings before any request',async t=>{
  const s=await fixture(t,'buy',{grant:false});
  for(const args of [['run',s.decisionName],['run',s.decisionName,'--real'],['run',s.decisionName,optIn,'--real'],
    ['resume'],['cancel'],['cancel','--real'],['cancel','7770012345',optIn]]){
    const r=await s.execute(args);
    assert.equal(r.status,1);assert.deepEqual(r.steps,[]);
  }
  const disabled=async()=>{
    const result=await s.run();
    assert.equal(result.status,2);assert.deepEqual(result.steps,[]);
    assert.equal(result.report.state,'blocked');
  };
  await disabled();
  for(const update of [{scope:'domestic-live-orders'},{buy:false},{cancel:false},{symbols:['000660']},
    {validThrough:'2026-12-03'},{maxOrderKrw:500001},{maxShares:11},{real:true}]){
    await save(s.authorization,{...orders,...update});
    await disabled();
  }
  await save(s.authorization,'{"buy":false,'+JSON.stringify(orders).slice(1));
  await disabled();
  await save(s.authorization,orders);
  await save(s.config,paper.replace('paper','real'));
  await disabled();
  await save(s.config,paper);
  const real=await s.run('real-env');
  assert.equal(real.status,2);assert.deepEqual(real.steps,[]);
  await save(join(s.folder,'KIS.STOP'),'');
  await disabled();
});

const expected=['oauth','VTTC8434R','VTTC0081R','FHKST01010100','FHKST01010200','FHKST03010200','VTTC8908R','VTTC8908R'];
test('cycle reconciles a one-share buy, refreshes the account and sells only that share',async t=>{
  const s=await fixture(t,'buy',{cycle:true}),r=await s.cycle();
  assert.equal(r.status,0,r.report.reason);
  assert.equal(r.report.roundTripComplete,true);assert.equal(r.report.retainedShares,0);
  assert.deepEqual(r.report.legs.map(x=>[x.side,x.filledShares,x.balanceMatched]),[['buy',1,true],['sell',1,true]]);
  assert.deepEqual(r.steps,[...expected,'VTTC0012U','VTTC0081R','VTTC8434R',
    ...expected.slice(1),'VTTC0011U','VTTC0081R','VTTC8434R']);
  const retry=await s.cycle();
  assert.equal(retry.status,2);assert.deepEqual(retry.steps,[]);
});

test('cycle requires its own permission, both sides and an empty account',async t=>{
  const s=await fixture(t);
  for(const grant of [orders,{...orders,cycle:true,sell:false},{...orders,cycle:true,buy:false}]){
    await save(s.authorization,grant);
    const r=await s.cycle();
    assert.equal(r.status,2);assert.deepEqual(r.steps,[]);
  }
  await save(s.authorization,{...orders,cycle:true});
  const occupied=await s.cycle('occupied');
  assert.equal(occupied.status,2);
  assert.equal(occupied.report.reason,'cycle-account-not-empty');
  assert.deepEqual(occupied.steps,expected);
});

test('cycle respects urgent-only and observe-only operator commands before authentication',async t=>{
  const s=await fixture(t,'buy',{cycle:true});
  for(const mode of ['urgent-only','observe-only']){
    await save(join(s.folder,'operator-command.json'),{version:1,mode,untilDate:day,note:'fixture-private'});
    const r=await s.cycle();
    assert.equal(r.status,2);assert.equal(r.report.state,'blocked');
    assert.equal(r.report.reason,'operator-restricted');assert.deepEqual(r.steps,[]);
  }
});

test('cycle does not sell a pre-existing or unrelated execution in place of the confirmed purchase',async t=>{
  for(const drill of ['other-buy','modified-buy','changed-fill']){
    const s=await fixture(t,'buy',{cycle:true}),r=await s.cycle(drill);
    assert.equal(r.status,2);assert.equal(r.report.roundTripComplete,false);
    assert.equal(r.report.retainedShares,1);
    assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U']);
    assert.equal(r.steps.at(-1),'VTTC0081R');
  }
});

test('cycle cancels an unfilled leg once and reports the retained position without an automatic retry',async t=>{
  for(const drill of ['no-buy-fill','no-sale-fill']){
    const s=await fixture(t,'buy',{cycle:true}),r=await s.cycle(drill);
    const bought=drill==='no-sale-fill';
    assert.equal(r.status,2);assert.equal(r.report.state,'cancelled',r.report.reason);
    assert.equal(r.report.retainedShares,bought?1:0);assert.equal(r.report.roundTripComplete,false);
    assert.equal(r.report.legs.at(-1).cancelledShares,1);
    assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U',...(bought?['VTTC0011U']:[]),'VTTC0013U']);
    assert.deepEqual(r.steps.slice(-2),['VTTC0081R','VTTC8434R']);
  }
});

test('cycle reports the retained share if the broker rejects the sale',async t=>{
  const s=await fixture(t,'buy',{cycle:true}),r=await s.cycle('rejected-sale');
  assert.equal(r.status,2);assert.equal(r.report.state,'rejected');
  assert.equal(r.report.retainedShares,1);assert.equal(r.report.roundTripComplete,false);
  assert.equal(r.report.rejectedShares,1);assert.equal(r.report.filledShares,0);
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U','VTTC0011U']);
});

test('VTS CLI buys and sells the scanner quantity and confirms execution from the order and holdings',async t=>{
  for(const side of ['buy','sell']){
    const s=await fixture(t,side);
    const local=await s.execute(['status',s.decisionName]);
    assert.equal(local.status,0);assert.deepEqual(local.steps,[]);
    const r=await s.run();
    assert.deepEqual(r.steps,[...expected,side==='buy'?'VTTC0012U':'VTTC0011U','VTTC0081R','VTTC8434R']);
    assert.equal(r.status,0);assert.equal(r.report.state,'filled');
    assert.equal(r.report.filledShares,4);assert.equal(r.report.remainingShares,0);
    const retry=await s.run();
    assert.equal(retry.status,2);assert.ok(!retry.steps.some(tr=>tr.endsWith('U')));
  }
});

test('VTS CLI cancels a partially filled sale once, waits for cancellation proof and reconciles the last three shares',async t=>{
  const s=await fixture(t,'sell'),r=await s.run('partial');
  assert.equal(r.status,0);
  assert.equal(r.report.state,'cancelled');
  assert.equal(r.report.filledShares,1);assert.equal(r.report.cancelledShares,3);assert.equal(r.report.remainingShares,0);
  assert.deepEqual(r.steps.filter(tr=>tr.endsWith('U')),['VTTC0011U','VTTC0013U']);
  assert.deepEqual(r.steps.slice(-2),['VTTC0081R','VTTC8434R']);
});

test('VTS CLI checks the stop switch and order consent again after the last preflight response',async t=>{
  for(const drill of ['stop-before-submit','revoke-before-submit']){
    const s=await fixture(t),r=await s.run(drill);
    assert.equal(r.status,2);assert.deepEqual(r.steps,expected);
    assert.equal(r.report.state,'blocked');
  }
});

test('valid but lower local caps block the approved scanner quantity before submission',async t=>{
  for(const update of [{maxShares:3},{maxOrderKrw:279999}]){
    const s=await fixture(t);
    await save(s.authorization,{...orders,...update});
    const r=await s.run();
    assert.equal(r.status,2);assert.equal(r.report.state,'blocked');
    assert.equal(r.report.reason,'order-limit');assert.deepEqual(r.steps,expected);
  }
});

test('revoking the grant after submission halts all requests until authorized reconciliation',async t=>{
  const s=await fixture(t),r=await s.run('revoke-after-submit');
  assert.equal(r.status,2);assert.equal(r.report.state,'unresolved');
  assert.deepEqual(r.steps,[...expected,'VTTC0012U']);
  const blocked=await s.resume();
  assert.equal(blocked.status,2);assert.deepEqual(blocked.steps,[]);
  await save(s.authorization,orders);
  const recovered=await s.resume();
  assert.equal(recovered.status,0);assert.equal(recovered.report.state,'filled');
  assert.deepEqual(recovered.steps,['oauth','VTTC0081R','VTTC8434R']);
});

test('a missing submit acknowledgement survives restart without duplicate submission or blind cancellation',async t=>{
  const s=await fixture(t),r=await s.run('lost-submit');
  assert.equal(r.status,2);assert.equal(r.report.state,'unresolved');
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U']);
  for(const recovery of [s.run,s.resume,s.cancel]){
    const result=await recovery('lost-submit');
    assert.equal(result.status,2);assert.deepEqual(result.steps,[]);
    if(recovery===s.cancel)assert.equal(result.report.reason,'acknowledgement-unknown');
  }
});

test('cancel requires a pending acknowledged order and cancels the freshly checked remainder before its timeout',async t=>{
  const s=await fixture(t,'sell');
  await save(s.authorization,{...orders,cancelAfterSeconds:120});
  const empty=await s.cancel();
  assert.equal(empty.status,2);assert.deepEqual(empty.steps,[]);
  assert.equal(empty.report.reason,'nothing-to-resume');
  const pending=await s.run('daily-unavailable');
  assert.equal(pending.status,2);assert.equal(pending.report.state,'unresolved');
  assert.deepEqual(pending.steps,[...expected,'VTTC0011U','VTTC0081R','VTTC0081R','VTTC0081R']);
  const r=await s.cancel('partial');
  assert.equal(r.status,0,r.report.reason);assert.equal(r.report.state,'cancelled');
  assert.equal(r.report.orderPosts,0);assert.equal(r.report.cancelPosts,1);
  assert.equal(r.report.filledShares,1);assert.equal(r.report.cancelledShares,3);
  assert.deepEqual(r.steps,['oauth','VTTC0081R','VTTC0013U','VTTC0081R','VTTC8434R']);
  const repeat=await s.cancel();
  assert.equal(repeat.status,2);assert.deepEqual(repeat.steps,[]);
});

test('cancel reconciles a fill during the outage without sending an unnecessary cancellation',async t=>{
  const s=await fixture(t);
  await save(s.authorization,{...orders,cancelAfterSeconds:120});
  const pending=await s.run('daily-unavailable');
  assert.equal(pending.report.state,'unresolved');
  const r=await s.cancel('filled');
  assert.equal(r.status,0);assert.equal(r.report.state,'filled');
  assert.equal(r.report.filledShares,4);assert.equal(r.report.cancelledShares,0);
  assert.deepEqual(r.steps,['oauth','VTTC0081R','VTTC8434R']);
});

test('cancel cannot repeat a claimed cancellation even if its acknowledgement and inquiries were lost',async t=>{
  const s=await fixture(t),pending=await s.run('lost-cancel');
  assert.equal(pending.report.state,'unresolved');
  assert.deepEqual(pending.steps.filter(x=>x.endsWith('U')),['VTTC0012U','VTTC0013U']);
  await save(s.authorization,{...orders,symbols:['000660']});
  const denied=await s.cancel();
  assert.equal(denied.status,2);assert.deepEqual(denied.steps,[]);
  assert.equal(denied.report.reason,'order-not-authorized');
  await save(s.authorization,orders);
  const failed=await s.cancel('lost-cancel');
  assert.equal(failed.status,2);assert.equal(failed.report.state,'unresolved');
  assert.deepEqual(failed.steps,['oauth','VTTC0081R','VTTC0081R','VTTC0081R']);
  const r=await s.cancel('partial');
  assert.equal(r.status,0);assert.equal(r.report.state,'cancelled');
  assert.equal(r.report.filledShares,1);assert.equal(r.report.cancelledShares,3);
  assert.deepEqual(r.steps,['oauth','VTTC0081R','VTTC8434R']);
});

test('a confirmed fill with stale balance stays unresolved until a separate recovery rechecks holdings',async t=>{
  const s=await fixture(t),r=await s.run('stale-balance');
  assert.equal(r.status,2);assert.equal(r.report.state,'unresolved');
  const recovered=await s.resume('filled');
  assert.equal(recovered.status,0);assert.equal(recovered.report.state,'filled');
  assert.deepEqual(recovered.steps.filter(x=>x.endsWith('U')),[]);
  assert.equal(recovered.steps.at(-1),'VTTC8434R');
});

test('an unreachable broker after a lost cancellation acknowledgement can only be queried on restart',async t=>{
  const s=await fixture(t),r=await s.run('lost-cancel');
  assert.equal(r.status,2);assert.equal(r.report.state,'unresolved');
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U','VTTC0013U']);
  const resumed=await s.resume('partial');
  assert.equal(resumed.status,0);assert.equal(resumed.report.state,'cancelled');
  assert.equal(resumed.report.filledShares,1);assert.equal(resumed.report.cancelledShares,3);
  assert.deepEqual(resumed.steps.filter(x=>x.endsWith('U')),[]);
  assert.deepEqual(resumed.steps.slice(-2),['VTTC0081R','VTTC8434R']);
});

test('a stop after acknowledgement permits reconciliation and one cancellation but never a second order',async t=>{
  const s=await fixture(t),r=await s.run('stop-after-submit');
  assert.equal(r.status,0);assert.equal(r.report.state,'cancelled');
  assert.equal(r.report.filledShares,1);assert.equal(r.report.cancelledShares,3);
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U','VTTC0013U']);
  assert.deepEqual((await s.run()).steps,[]);
});

test('an order rejected in the daily inquiry is neither a fill nor an automatic retry',async t=>{
  const s=await fixture(t),r=await s.run('rejected');
  assert.equal(r.status,2);assert.equal(r.report.state,'rejected');
  assert.equal(r.report.rejectedShares,4);assert.equal(r.report.filledShares,0);
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0012U']);
});

test('a late execution wins over a failed cancel request when order detail and holdings both confirm the fill',async t=>{
  const s=await fixture(t,'sell'),r=await s.run('filled-during-cancel');
  assert.deepEqual(r.steps.filter(x=>x.endsWith('U')),['VTTC0011U','VTTC0013U']);
  assert.deepEqual(r.steps.slice(-2),['VTTC0081R','VTTC8434R']);
  assert.equal(r.status,0);assert.equal(r.report.state,'filled');
  assert.equal(r.report.filledShares,4);assert.equal(r.report.cancelledShares,0);
});
