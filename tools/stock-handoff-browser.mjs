// A temporary synthetic profile, a real loopback server and an isolated browser.
// No credentials or real account access. Transport and model formatting are injected.
import {createRequire} from 'node:module';
import {mkdtemp,writeFile,mkdir,readFile,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createDeskServer,setup} from '../scripts/stock-desk.mjs';
import {handoff} from '../lib/stock-handoff.js';
import {origin} from '../lib/stock-desk-auth.js';
import {projectReview} from '../lib/astra-review-card.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]||'playwright-core');
const root=await mkdtemp(join(tmpdir(),'stock-handoff-test-')),dir=join(root,'paper-sync');
const write=(path,value)=>writeFile(join(root,path),typeof value==='string'?value:JSON.stringify(value));
const now=new Date('2026-12-28T00:42:02.000Z'),clock=()=>new Date(now);
const orders=[],symbol='900001',price=70000,shares=2,name='가상주식';
let server,browser;
try{
  await mkdir(dir);await mkdir(join(root,'kis-vts'));
  const raw='KIS_ACCOUNT_NO=00000000\nKIS_ACCOUNT_PRODUCT=01\nKIS_APP_KEY=test\nKIS_APP_SECRET=test\n';
  await write('kis-vts/account.env',raw);
  await write('readonly.binding',createHash('sha256').update(raw).digest('hex'));
  await write('stock-risk-plan.json',{version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
    capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
    stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}});
  async function prepare(side){
    const at=now.toISOString();
    const view=projectReview({kind:'astra-simulation',model:'gpt-6.3-astra',at,
      rows:[{symbol,name,side,shares,price,phase:'candidate'}]});
    await write('paper-sync/desk-candidates.json',{view,eligible:{[symbol]:{market:'KOSPI',sector:'test'}}});
    await write('paper-sync/astra-status.json',{at,state:'simulated',submission:false});
    await write('paper-sync/summary.json',{at});
    await write('paper-sync/astra-view.json',view);
    await write('desk-quotes.json',{at,rows:[{symbol,name,market:'KOSPI',price,rate:1,day:'20261228',
      bars:Array.from({length:20},(_,i)=>68100+100*i)}]});
    assert.equal(await handoff({dir,folder:root,clock,format:async rows=>{
      assert.deepEqual(rows,[{i:0,side,shares}]);
      return {drafts:[{i:0,shares,tr:side==='buy'?'TTTC0012U':'TTTC0011U',type:'00',venue:'KRX'}]};
    }}),'ready');
  }
  const broker={account:{cano:'00000000',product:'01'},freshQuote:async()=>({price,sector:'test'}),
    request:async({method,tr,params})=>{
      if(method==='POST'){
        orders.push(tr);
        return {rt_cd:'0',output:{ODNO:String(100+orders.length)}};
      }
      if(tr==='TTTC0081R'){
        const totals={tot_ccld_qty:'2',tot_ccld_amt:'140000'};
        return {rt_cd:'0',output1:[{ord_dt:'20261228',odno:params.ODNO,orgn_odno:'0000000000',pdno:symbol,
          sll_buy_dvsn_cd:orders.length===1?'02':'01',ord_dvsn_cd:'00',ord_qty:'2',ord_unpr:'70000',excg_id_dvsn_cd:'KRX',
          ...totals,rmn_qty:'0',cnc_cfrm_qty:'0',rjct_qty:'0',cncl_yn:'N'}],output2:{tot_ord_qty:'2',...totals}};
      }
      return {rt_cd:'0',output:{pdno:symbol,nrcvb_buy_amt:'200000',nrcvb_buy_qty:'2',cblc_qty:'2',ord_psbl_qty:'2'}};
    }};
  const handle=await setup({root,folder:root,clock,connect:()=>broker,balance:async()=>({})});
  await prepare('buy');
  const nonce=randomUUID();
  server=await createDeskServer(handle,nonce,root);
  server.listen(31847,'127.0.0.1');
  await once(server,'listening');
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page.setDefaultTimeout(6000);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
    hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await page.clock.setFixedTime(now);
  await page.goto(origin+'/#'+nonce);
  await page.locator('#register').click();
  await page.locator('#list button').click();
  await page.locator('#go').waitFor();
  assert.match(await page.locator('#terms').textContent(),/140,000/);
  await page.locator('#cancel').click();
  await page.locator('#list button').waitFor();
  assert.equal(orders.length,0);
  for(const side of ['buy','sell']){
    if(side==='sell'){
      now.setTime(+now+1800000);
      await page.clock.setFixedTime(now);
      await prepare('sell');
      await page.reload();
    }
    await page.locator('#list button').click();
    await page.locator('#go').waitFor();
    assert.equal(orders.length,side==='buy'?0:1);
    await page.locator('#go').click();
    await page.locator('#receipt').filter({hasText:side==='buy'?'0000000101':'0000000102'}).waitFor();
    if(await page.locator('#sync').isVisible())await page.locator('#sync').click();
    await page.locator('#receipt').filter({hasText:'체결 2주'}).waitFor();
  }
  assert.deepEqual(orders,['TTTC0012U','TTTC0011U']);
  const state=JSON.parse(await readFile(join(root,'desktop-live.json'),'utf8'));
  assert.equal(state.orders.filter(o=>o.fill?.filled===2).length,2);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
  console.log('PASS simulated handoff, local server, virtual passkey enrollment/cancel/approval, one buy, one sell, both fills, mobile');
}finally{
  await browser?.close();
  if(server?.listening)server.close();
  await rm(root,{recursive:true,force:true});
}
