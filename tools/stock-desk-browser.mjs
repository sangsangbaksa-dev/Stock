// Synthetic isolated browser exercise. No user profile, KIS, filesystem account or live endpoint.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {approvals,origin} from '../lib/stock-desk-auth.js';
import {sendOnce} from '../lib/stock-live-desk.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]||'playwright-core');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
    hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  const auth=approvals(),state={orders:[]};
  let key,posts=0;
  const row={id:'synthetic-only',symbol:'005930',name:'가상주식',side:'buy',shares:2,price:70000,phase:'candidate'};
  const broker={account:{cano:'12345678',product:'01'},request:async req=>{
    if(req.method==='GET')return {rt_cd:'0',output:{nrcvb_buy_amt:'200000',nrcvb_buy_qty:'2'}};
    posts++;return {rt_cd:'0',output:{ODNO:'123'}};
  }};
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/desk'){
      const {action,id,response}=req.postDataJSON();
      let json={ok:true};
      if(action==='view')json={mask:'TEST',enrolled:!!key,data:{at:new Date().toISOString(),rows:[{...row,enabled:!!key&&!posts}]}};
      else if(action==='options')json=await auth.options(key,id,'mock');
      else if(action==='verify')key=await auth.verify(key,id,'mock',response);
      else if(action==='cancel')auth.revoke();
      else if(action==='go'){
        auth.consume(id,'mock');
        json=await sendOnce({state,row,broker,guard:async()=>{},save:async()=>{}});
      }else throw Error('unexpected route');
      return route.fulfill({json});
    }
    const js=url.pathname==='/app.js';
    return route.fulfill({body:await readFile(js?'desk/app.js':'desk/index.html'),contentType:js?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
  });
  await page.goto(origin+'/#mock');
  await page.locator('#register').click();
  await page.locator('#list button').click();
  await page.locator('#go').waitFor();
  assert.match(await page.locator('#terms').textContent(),/140,000/);
  assert.equal(posts,0);
  await page.locator('#cancel').click();
  assert.equal(posts,0);
  await page.locator('#list button').click();
  await page.locator('#go').click();
  await page.getByText(/실전 주문 접수 0000000123/).waitFor();
  assert.equal(posts,1);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
  console.log('PASS isolated Edge: virtual registration, verification, cancel, re-auth, one mocked submission, mobile viewport');
}finally{await browser.close();}
