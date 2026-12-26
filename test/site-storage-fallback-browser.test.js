import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoInput,storageKey} from '../public/site-data.js';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('actual detail page uses new tab result on blocked device replacement and refuses silent reset failure',{skip:!driver,timeout:45_000},async t=>{
 const {chromium}=await import(driver);
 const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const now=Date.parse('2026-12-24T03:00:00Z'),old=demoInput(now,3),newer=structuredClone(old);delete old.demo;delete newer.demo;old.rows[0].name='기기 예전 기록';newer.rows[0].name='새 탭 결과';
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 try{
  await p.route('**/*',async route=>{
    const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();
    const name=u.pathname.slice(1);if(!/^(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp|png)$/.test(name))return route.fulfill({status:404,body:''});
    const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
    return body?route.fulfill({body,contentType:{html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp',png:'image/png'}[name.split('.').at(-1)]}):route.fulfill({status:404,body:''});
  });
  await p.clock.setFixedTime(new Date(now));
  await p.addInitScript(({old,key})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(old));
    const set=Storage.prototype.setItem,drop=Storage.prototype.removeItem;
    Storage.prototype.setItem=function(k,v){if(this===localStorage&&k===key)throw new DOMException('blocked','QuotaExceededError');return set.call(this,k,v);};
    Storage.prototype.removeItem=function(k){if(this===localStorage&&k===key)throw new DOMException('blocked','SecurityError');return drop.call(this,k);};
  },{old,key:storageKey});
  await p.goto('https://desk.test/detail.html?code='+old.rows[0].symbol);
  await p.waitForFunction(()=>document.getElementById('d-name')?.textContent.includes('기기 예전'));
  await p.setInputFiles('#site-file',{name:'synthetic-new.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(newer))});
  await p.waitForFunction(()=>document.getElementById('d-name')?.textContent.includes('새 탭 결과'));
  assert.match(await p.locator('#site-note').innerText(),/이전 보관 기록.*브라우저 설정/);
  await p.reload();await p.waitForFunction(()=>document.getElementById('d-name')?.textContent.includes('새 탭 결과'));
  await p.locator('#site-reset').click();await p.waitForFunction(()=>document.getElementById('site-chip').dataset.source==='demo');
  assert.match(await p.locator('#site-note').innerText(),/지우지 못/);
  assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).rows[0].name,storageKey),'기기 예전 기록');
  await p.reload();await p.waitForFunction(()=>document.getElementById('site-chip').dataset.source==='demo');
  assert.match(await p.locator('#site-note').innerText(),/이전 보관 기록/);
 }finally{await p.close();}
});
