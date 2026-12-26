import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {runComparison} from '../public/comparison.js';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';
const A='900001',B='900002',at=t=>'2026-12-07T'+t+':00+09:00';
const quote=open=>({open,close:open,openVolume:100000,halted:false,corporateAction:false});
function input(initial,desired){
 const frames=['09:00','09:30','10:00','10:30'].map((t,i)=>({at:at(t),quotes:{[A]:quote(800),[B]:quote(i===3?800:801)},...(i===0?{decidedAt:at('09:31'),ai:desired,noDebate:null,isolated:true}:{})}));
 return {market:'KRX',source:'synthetic unaffordable positive second leg',symbols:[A,B],initialKrw:10000,initialWeights:initial,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0,[B]:0},participationBps:100,frames};
}
const holdings=weights=>Object.entries(weights).filter(([,paperBps])=>paperBps>0).map(([symbol,paperBps])=>({symbol,paperBps,sector:'synthetic '+symbol}));
function both(initial,desired){
 const data=input(initial,desired),web=runComparison(data,[A,B],true),cli=replayKrxBasket({...data,snapshots:[{observedAt:at('09:00'),universeAsOf:at('09:00'),holdings:holdings(initial)},{observedAt:at('09:31'),universeAsOf:at('09:30'),holdings:holdings(desired)}],frames:data.frames.map(f=>({...f,quotes:Object.fromEntries(Object.entries(f.quotes).filter(([s])=>initial[s]>0||desired[s]>0)),closeAt:new Date(Date.parse(f.at)+1800000).toISOString()}))});
 return {web,cli};
}
test('liquidation during rotation with an unaffordable positive leg is partial, never fully filled',()=>{
 const {web,cli}=both({[A]:800},{[A]:0,[B]:800});
 assert.equal(web.appliedRounds,1);assert.equal(web.partialRounds,1);assert.equal(web.strategies.ai.cash,10000);assert.deepEqual(web.strategies.ai.positions,{});assert.equal(web.strategies.ai.fills.filter(f=>f.side==='sell').length,1);
 assert.equal(cli.strategy.partialRounds,1);assert.equal(cli.strategy.cashKrw,10000);assert.equal(cli.strategy.reconciled,true);
});
test('only explicitly zero weights can fully liquidate; a mixed affordable and unaffordable positive entry is partial',()=>{
 const cash=both({[A]:800},{[A]:0,[B]:0});assert.equal(cash.web.partialRounds,0);assert.equal(cash.web.appliedRounds,1);assert.deepEqual(cash.web.strategies.ai.positions,{});assert.equal(cash.cli.strategy.partialRounds,0);
 const mixed=both({}, {[A]:800,[B]:800});assert.equal(mixed.web.partialRounds,1);assert.equal(mixed.web.strategies.ai.positions[A].units,1);assert.equal(mixed.web.strategies.ai.positions[B],undefined);assert.equal(mixed.cli.strategy.partialRounds,1);
});

test('a 30 percent discretionary rotation with one unaffordable leg is not a filled cash allocation',()=>{
 const d=input({[A]:1000},{[A]:0,[B]:3000});for(let i=0;i<d.frames.length;i++){d.frames[i].quotes[A]=quote(1000);d.frames[i].quotes[B]=quote(i===3?3000:4000);}
 const out=runComparison(d,[A,B],true);assert.equal(out.partialRounds,1);assert.equal(out.strategies.ai.cash,10000);assert.deepEqual(out.strategies.ai.positions,{});
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('mobile portfolio explicitly labels the partial sale instead of presenting a completed stock rotation',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
 t.after(()=>browser.close());const p=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'});
 await p.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname==='/'?'index.html':u.pathname.slice(1);if(u.origin!=='https://paper.test'||!/^[a-z0-9-]+\.(html|css|js)$/.test(n))return r.abort();const body=await readFile(new URL('../public/'+n,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[n.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 await p.clock.setFixedTime(new Date(at('11:01')));await p.goto('https://paper.test/?view=portfolio');
 const d=input({[A]:800},{[A]:0,[B]:800}),rows=[A,B].map(symbol=>({symbol,route:'skip',currentBps:0,quoteAt:new Date(at('11:00')).toISOString()}));
 await p.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,market:'KRX',state:'complete',checkedAt:new Date(at('11:00')).toISOString(),rows,comparison:d}))});
 await p.locator('#holdings').getByText(/일부 체결 1회/).waitFor();assert.match(await p.locator('#holdings').innerText(),/요청한 목표 비중을 모두 체결하지 못했습니다/);assert.equal(await p.locator('#ai-applied').textContent(),'1회');assert.match(await p.locator('#comparison-note').textContent(),/일부 체결 1회/);
 assert.match(await p.locator('#equity').textContent(),/10,000/);
});
