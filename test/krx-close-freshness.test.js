import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readSiteFile,recordAge} from '../public/site-data.js';
import {desktopState} from '../public/desktop.js';
import {krxCircuit} from '../public/krx-circuit.js';
import {portfolioXray} from '../public/krx-xray.js';
import {engineGates} from '../public/upgrade.js';
const A='900001',before=Date.parse('2026-12-24T06:29:00Z'),after=Date.parse('2026-12-24T06:31:00Z'),weekend=Date.parse('2026-12-27T03:00:00Z');
function fixture(complete=false){
 const at=complete?'2026-12-24T06:30:00Z':'2026-12-24T00:30:00Z';
 const frames=['2026-12-23T06:00:00Z','2026-12-24T00:00:00Z',...(complete?['2026-12-24T06:00:00Z']:[])].map(at=>({at,quotes:{[A]:{open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false}}}));
 return {version:1,market:'KRX',state:'complete',checkedAt:at,rows:[{symbol:A,route:'skip',sector:'가상 업종',currentBps:1000,quoteAt:at}],comparison:{symbols:[A],initialWeights:{[A]:1000},initialKrw:1_000_000,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0},participationBps:100,frames}};
}
function results(raw,now){
 const v=readSiteFile(raw,{now}),st=desktopState(raw),account=st.comparison.strategies.ai,c=krxCircuit(account.history,undefined,{initialCapital:v.capital}),x=portfolioXray(account,{capital:v.capital,now,circuit:c,routing:st.snapshot.publication.routing});
 return {age:recordAge(v,now),x,engine:engineGates({history:v.history,initialCapital:v.capital,now}).list[0]};
}
test('a completed-session missing close cannot be an all-clear on one dashboard while engine is unknown',()=>{
 const raw=fixture(),early=results(raw,before);assert.equal(early.age.stale,false);assert.equal(early.x.worst,'ok');assert.equal(early.engine.state,'ok');
 for(const now of [Date.parse('2026-12-24T06:30:00Z'),after,weekend]){
  const r=results(raw,now);assert.equal(r.age.stale,true);assert.equal(r.age.missingClose,true);
  assert.equal(r.engine.state,'unknown');assert.equal(r.x.worst,'unknown');
  assert.equal(r.x.flags.find(f=>f.key==='circuit').status,'unknown');assert.notEqual(r.x.flags.find(f=>f.key==='marks').status,'ok');
 }
 const completed=results(fixture(true),weekend);assert.equal(completed.age.stale,false);assert.equal(completed.x.worst,'ok');assert.equal(completed.engine.state,'ok');
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual home revisits freshness after close and X-ray does not display all-clear',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
  let f=u.pathname;if(f==='/')f=u.searchParams.has('view')?'/index.html':'/home.html';
  if(f==='/api/market')return r.fulfill({status:200,json:{state:'off',reason:'keys'}});
  if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();
  const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'},body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
  return body?r.fulfill({body,contentType:types[f.split('.').at(-1)]}):r.fulfill({status:404,body:'missing'});
 });
 const file=(complete=false)=>({name:'synthetic-close.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture(complete)))});
 await p.clock.install({time:new Date(before)});await p.goto('https://desk.test/');await p.waitForSelector('#h-risk');
 await p.locator('#site-file').setInputFiles(file());await p.waitForFunction(()=>document.querySelector('#site-chip')?.dataset.source==='file');
 assert.equal(await p.locator('#h-risk-alert').isHidden(),true);assert.doesNotMatch(await p.locator('#site-note').innerText(),/마감 평가 미확인/);
 await p.clock.fastForward(121000);
 await p.waitForFunction(()=>document.querySelector('#site-note').textContent.includes('마감 평가 미확인'));
 assert.match(await p.locator('#h-risk-alert').innerText(),/최근 평가 미확인/);
 await p.goto('https://desk.test/?view=portfolio');await p.waitForFunction(()=>!!document.getElementById('mode')?.dataset.mode);
 await p.locator('#desktop-file').setInputFiles(file());await p.waitForFunction(()=>document.querySelector('#xray-flags').textContent.includes('최근 평가 미확인'));
 assert.equal(await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).getAttribute('data-state'),'unknown');
 assert.doesNotMatch(await p.locator('#xray-actions').innerText(),/지금은 유지로 충분/);
 await p.locator('#desktop-file').setInputFiles(file(true));await p.waitForFunction(()=>document.querySelector('#xray-flags').textContent.includes('모든 보유 시세 확인'));
 assert.equal(await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).getAttribute('data-state'),'ok');
 assert.deepEqual(errors,[]);await ctx.close();
});

test('legacy portfolio recalculates missing close across session boundary without re-import',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(u.pathname==='/api/status')return r.fulfill({json:{mode:'setup',market:'KRX'}});const f=u.pathname==='/'?'/index.html':u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'},body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:types[f.split('.').at(-1)]}):r.fulfill({status:404,body:''});});
 const raw=fixture();raw.checkedAt='2026-12-23T06:30:00Z';raw.rows[0].quoteAt=raw.checkedAt;const frame=raw.comparison.frames[0];raw.comparison.frames=[{...frame,at:'2026-12-22T06:00:00Z'},frame];
 await p.clock.install({time:new Date(before)});await p.goto('https://desk.test/?view=portfolio');await p.locator('#desktop-file').setInputFiles({name:'prior-close.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await p.locator('#xray-flags').filter({hasText:'모든 보유 시세 확인'}).waitFor();assert.equal(await p.locator('#circuit-state').innerText(),'정상');
 await p.clock.fastForward(121000);await p.locator('#xray-flags').filter({hasText:'최근 마감 평가 또는 시세 갱신 미확인'}).waitFor();assert.equal(await p.locator('#circuit-state').innerText(),'최근 평가 미확인');assert.match(await p.locator('#equity').innerText(),/1,000,000/);
 await p.clock.setSystemTime(new Date(before));await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await p.locator('#xray-flags').filter({hasText:'모든 보유 시세 확인'}).waitFor();assert.equal(await p.locator('#circuit-state').innerText(),'정상');assert.deepEqual(errors,[]);
});

test('actual mobile home, engine and X-ray cannot call a leading missing close normal',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.clock.setFixedTime(new Date('2026-12-24T06:32:00Z'));
 await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();let f=u.pathname;if(f==='/')f=u.searchParams.has('view')?'/index.html':'/home.html';
  if(f==='/api/market')return r.fulfill({json:{state:'off'}});
  if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();
  const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'},body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
  return body?r.fulfill({body,contentType:types[f.split('.').at(-1)]}):r.fulfill({status:404,body:'missing'});
 });
 const file=first=>{const raw=fixture(true);raw.rows[0].currentBps=800;raw.comparison.initialWeights[A]=800;raw.comparison.frames=[first,9500,9400,9300].map((close,i)=>({at:'2026-12-'+(21+i)+'T06:00:00Z',quotes:{[A]:{open:10000,close,openVolume:100000,halted:false,corporateAction:false}}}));return {name:'leading-synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))};};
 await p.goto('https://desk.test/');await p.locator('#site-file').setInputFiles(file(null));
 await p.locator('#h-risk-alert').filter({hasText:'초기 거래일 마감 평가 누락'}).waitFor();
 await p.goto('https://desk.test/upgrade.html');await p.waitForFunction(()=>document.querySelector('#up-gates')?.textContent.includes('초기 거래일 마감 평가 누락'));
 const gate=p.locator('#up-gates .up-gate').filter({hasText:'낙폭 차단기'});assert.equal(await gate.getAttribute('data-state'),'unknown');
 await p.goto('https://desk.test/?view=portfolio');await p.locator('#desktop-file').setInputFiles(file(null));
 await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).filter({hasText:'기록 부족'}).waitFor();
 assert.equal(await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).getAttribute('data-state'),'unknown');
 assert.doesNotMatch(await p.locator('#xray-actions').innerText(),/지금은 유지로 충분/);
 await p.locator('#desktop-file').setInputFiles(file(9600));
 await p.locator('#xray-flags li').filter({hasText:'낙폭 차단기'}).filter({hasText:'쉬어 가기'}).waitFor();
 assert.match(await p.locator('#xray-actions').innerText(),/확대는 다음 거래일 이후로/);
 assert.deepEqual(errors,[]);await ctx.close();
});
