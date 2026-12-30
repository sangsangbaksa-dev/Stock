import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoInput,readSiteFile} from '../public/site-data.js';
import {riskBoard,limitSummary} from '../public/site-risk.js';
const now=Date.parse('2026-12-24T07:00:00Z');
function input(sectors){
 const raw=demoInput(now,1);raw.rows=raw.rows.slice(0,2).map((r,i)=>({...r,...sectors[i],currentBps:1500}));
 const symbols=raw.rows.map(r=>r.symbol);raw.comparison.symbols=symbols;
 raw.comparison.initialWeights=Object.fromEntries(symbols.map(s=>[s,1500]));
 raw.comparison.sellTaxBps=Object.fromEntries(symbols.map(s=>[s,20]));
 // Fill a compliant 30% combined allocation, then create real marked
 // price drift; the execution guard itself must no longer manufacture a breach.
 const [first,second]=raw.comparison.frames;
 raw.comparison.frames=[{at:first.at,quotes:Object.fromEntries(symbols.map(s=>{const q=first.quotes[s];return [s,{...q,close:q.open}];}))},
   {at:second.at,quotes:Object.fromEntries(symbols.map(s=>{const q=first.quotes[s];return [s,{...q,close:Math.round(q.open*1.5)}];}))}];
 return raw;
}
test('canonical label aliases form one industry in dashboard risk, rather than false all-clear',()=>{
 const view=readSiteFile(input([{sector:'ABC'},{sector:'ＡBC'}]),{now});
 const r=riskBoard(view),sector=r.limits.find(l=>l.key==='sector'),sum=view.holdings.reduce((a,h)=>a+h.weight,0);
 assert.ok(sum>.3);assert.equal(sector.state,'over');assert.equal(sector.value,sum);assert.equal(limitSummary(r.limits).state,'over');
 const coded=readSiteFile(input([{sector:'산업 A',sectorSource:'KRX KIND',sectorCode:'foo'},{sector:'산업 B',sectorSource:'KRX KIND',sectorCode:'ＦＯＯ'}]),{now});
 assert.equal(riskBoard(coded).limits.find(l=>l.key==='sector').state,'over');
 const missing=readSiteFile(input([{sector:'-'},{sector:'금융'}]),{now});assert.equal(riskBoard(missing).limits.find(l=>l.key==='sector').state,'unknown');
});
test('a supported wrapper never upgrades synthetic demo input into actual user evidence',()=>{
 const raw=demoInput(now,1),plain=readSiteFile(raw,{now}),wrapped=readSiteFile({recordedAt:raw.checkedAt,result:raw},{now});
 assert.equal(plain.demo,true);assert.equal(wrapped.demo,true);assert.equal(wrapped.equity,plain.equity);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual mobile risk summary detects alias concentration and wrapped demo stays labelled',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver);const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',r=>r.abort());await ctx.route('https://desk.test/**',async r=>{
  let f=new URL(r.request().url()).pathname;if(f==='/')f='/home.html';if(f==='/api/market')return r.fulfill({status:200,json:{state:'off',reason:'keys'}});
  if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)],body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
  return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:'missing'});
 });
 await p.clock.setFixedTime(new Date(now));await p.goto('https://desk.test/');await p.waitForSelector('#h-risk');
 const raw=input([{sector:'ABC'},{sector:'ＡBC'}]);await p.locator('#site-file').setInputFiles({name:'demo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({recordedAt:raw.checkedAt,result:raw}))});
 await p.waitForFunction(()=>document.getElementById('h-rows').querySelectorAll('tr[data-symbol]').length===2);
 assert.match(await p.locator('#h-limit').textContent(),/한도 밖.*업종/);assert.doesNotMatch(await p.locator('#h-limit').textContent(),/모두 지키고/);
 assert.match(await p.locator('#site-chip').textContent(),/예시/);
 await p.locator('#h-rows a.h-name').first().click();await p.waitForURL(/detail\.html/);assert.match(await p.locator('#site-chip').textContent(),/예시/);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await ctx.close();
});
