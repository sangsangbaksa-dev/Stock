import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runComparison} from '../public/comparison.js';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';
import {performanceAttribution} from '../public/performance-attribution.js';
const s='910001',at=t=>'2026-12-07T'+t+':00+09:00',iso=t=>new Date(at(t)).toISOString();
const bar=(t,open,close=open)=>({at:at(t),quotes:{[s]:{open,close,openVolume:100000,halted:false,corporateAction:false}}});
const plan=(t,when,weight)=>({...bar(t,801),decidedAt:at(when),ai:{[s]:weight},noDebate:null,isolated:true});
const holding=weight=>weight?[{symbol:s,sector:'가상 업종',paperBps:weight}]:[];
const source=frames=>({market:'KRX',source:'synthetic 1-won discretionary whole-share boundary',symbols:[s],initialKrw:10000,initialWeights:{},feeBps:0,slippageBps:0,sellTaxBps:{[s]:0},participationBps:100,frames});
function both(frames,weight=800){
 const input=source(frames),web=runComparison(input,[s],true),cli=replayKrxBasket({...input,
  snapshots:[{observedAt:at('09:10'),universeAsOf:at('09:05'),holdings:[]},{observedAt:at('09:31'),universeAsOf:at('09:30'),holdings:holding(weight)}],
  frames:frames.map(x=>({...x,quotes:weight?x.quotes:{},closeAt:new Date(Date.parse(x.at)+1800000).toISOString()}))});
 return {web,cli};
}
test('unaffordable first discretionary positive intent from confirmed cash retries same-session open',()=>{
 const {web,cli}=both([plan('09:00','09:31',800),bar('09:30',801),bar('10:00',801),bar('10:30',800,1000)]);
 assert.equal(web.initialStatus,'cash');assert.equal(web.appliedRounds,1);assert.equal(web.appliedDecisions[0].appliedAt,iso('10:30'));
 assert.equal(web.appliedDecisions[0].fills,1);assert.equal(web.strategies.ai.fills[0].units,1);
 assert.equal(web.strategies.ai.equity,10200);assert.equal(performanceAttribution(web,web.strategies.ai).aiDeltaPnl,200);
 assert.equal(cli.activation.status,'confirmed-cash');assert.equal(cli.strategy.fills,1);assert.equal(cli.strategy.fillRecords[0].at,iso('10:30'));
 assert.equal(cli.strategy.waitRounds,1);assert.equal(cli.latestAligned.strategyKrw,10200);assert.equal(cli.latestAligned.differenceKrw,200);
});
test('unaffordable positive intent expires instead of pretending it was applied; explicit cash still valid',()=>{
 const frames=[plan('09:00','09:31',800),bar('09:30',801),bar('10:00',801),bar('15:00',801)];
 const {web,cli}=both(frames);assert.equal(web.initialStatus,'cash');assert.equal(web.appliedRounds,0);assert.equal(web.expiredRounds,1);
 assert.equal(web.strategies.ai.equity,10000);assert.equal(cli.strategy.fills,0);assert.equal(cli.strategy.expiredRounds,1);assert.equal(cli.strategy.waitRounds,2);
 const cash=both([plan('09:00','09:31',0),bar('09:30',801),bar('10:00',801)],0);
 assert.equal(cash.web.appliedRounds,1);assert.equal(cash.web.appliedDecisions[0].fills,0);assert.equal(cash.cli.strategy.waitRounds,0);assert.equal(cash.cli.latestAligned.strategyKrw,10000);
});
test('already-held whole share and genuine no-change target remain valid even with no fills',()=>{
 const f=source([plan('09:00','09:31',800),bar('09:30',800),bar('10:00',800),
 {...bar('10:30',800),decidedAt:at('11:01'),ai:{[s]:800},noDebate:null,isolated:true},bar('11:00',800),bar('11:30',800)]);
 const r=runComparison(f,[s],true);
 assert.equal(r.appliedRounds,2);assert.deepEqual(r.appliedDecisions.map(x=>x.fills),[1,0]);assert.equal(r.strategies.ai.equity,10000);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('mobile dashboard changes from unfilled cash decision to real synthetic fill at cheaper open',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await p.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname==='/'?'index.html':u.pathname.slice(1);if(u.origin!=='https://paper.test'||!/^[a-z0-9-]+\.(html|css|js)$/.test(n))return r.abort();const body=await readFile(new URL('../public/'+n,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[n.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 await p.clock.setFixedTime(new Date(at('11:01')));await p.goto('https://paper.test/?view=portfolio');
 const frames=[plan('09:00','09:31',800),bar('09:30',801),bar('10:00',801)];
 const load=()=>p.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,market:'KRX',state:'complete',checkedAt:iso('11:00'),rows:[{symbol:s,route:'skip',currentBps:800,quoteAt:iso('11:00')}],comparison:source(frames)}))});
 await load();await p.waitForFunction(()=>document.querySelector('#equity')?.textContent?.includes('10,000'));
 assert.equal(await p.locator('#ai-applied').textContent(),'0회');assert.doesNotMatch(await p.locator('#fills').innerText(),/800원/);
 frames.push(bar('10:30',800,1000));await load();await p.waitForFunction(()=>document.querySelector('#equity')?.textContent?.includes('10,200'));
 assert.equal(await p.locator('#ai-applied').textContent(),'1회');assert.match(await p.locator('#fills').innerText(),/800/);assert.match(await p.locator('#ai-delta-amount').textContent(),/200/);
});
